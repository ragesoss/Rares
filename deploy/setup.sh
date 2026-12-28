#!/bin/bash
# Horizon > Launch Instance > Configuration > Customization Script.
# Run as root on a fresh Debian Cloud VPS instance. No secrets in user data.
set -euo pipefail
trap 'echo "Rare Commons setup failed at line $LINENO" >&2' ERR

revision=8993dc10eb813901b91310bb1ce55b4adfb999f1
repo=https://github.com/ragesoss/Rares
origin=https://rarecommons.wmcloud.org
app=/srv/rarecommons
image=rare-commons:$revision
config=/etc/rarecommons.env
units=/etc/systemd/system

if (( EUID != 0 )); then
    echo "Run this script as root on the game VM." >&2
    exit 1
fi

echo "Installing Rare Commons prerequisites"
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=5 -o DPkg::Lock::Timeout=300 update
packages=(ca-certificates curl git openssl sqlite3 docker.io)
# Debian 13 split the Docker client into its own package.
if apt-cache show docker-cli >/dev/null 2>&1; then
    packages+=(docker-cli)
fi
apt-get -o Acquire::Retries=5 -o DPkg::Lock::Timeout=300 install -y "${packages[@]}"
systemctl enable --now docker.service

echo "Building Rare Commons $revision"
install -d -m 0700 "$app" /var/backups/rarecommons
if ! docker image inspect "$image" >/dev/null 2>&1; then
    git init --quiet --bare "$app/source.git"
    git --git-dir="$app/source.git" fetch --no-tags --depth=1 "$repo.git" "$revision"
    git --git-dir="$app/source.git" archive "$revision" | docker build -t "$image" -
fi
uid=$(docker run --rm --pull=never "$image" id -u)
gid=$(docker run --rm --pull=never "$image" id -g)
install -d -m 0700 -o "$uid" -g "$gid" "$app/data"

# Preserve the operator's token and configuration across reruns.
if [[ ! -e "$config" ]]; then
    (
        umask 077
        token=$(openssl rand -hex 32)
        cat > "$config" <<ENV
PUBLIC_URL=$origin
WIKIMEDIA_USER_AGENT=RareCommons/1.0 ($repo/issues)
CONTACT=$repo/issues
ADMIN_TOKEN=$token
ENV
    )
fi

cat > "$units/rarecommons.service" <<'UNIT'
[Unit]
Description=Rare Commons
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target
PartOf=docker.service

[Service]
ExecStart=/usr/bin/docker run --rm --pull=never --name rarecommons \
    --env-file /etc/rarecommons.env \
    --mount type=bind,source=/srv/rarecommons/data,target=/data \
    --publish 80:8787 --health-interval 10s rare-commons:live
ExecStop=/usr/bin/docker stop --time 15 rarecommons
Restart=always
RestartSec=10
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
UNIT

cat > /usr/local/sbin/rarecommons-backup <<'BACKUP'
#!/bin/bash
set -euo pipefail
umask 077
cd /var/backups/rarecommons
backup="rarecommons-$(date -u +%Y%m%dT%H%M%SZ).db"
sqlite3 -readonly /srv/rarecommons/data/rares.db ".timeout 10000" ".backup $backup.tmp"
test "$(sqlite3 -readonly "$backup.tmp" 'PRAGMA integrity_check;')" = ok
mv "$backup.tmp" "$backup"
find . -maxdepth 1 -type f -name 'rarecommons-*.db' -mtime +6 -delete
BACKUP
chmod 0755 /usr/local/sbin/rarecommons-backup

cat > "$units/rarecommons-backup.service" <<'UNIT'
[Unit]
Description=Back up the Rare Commons database
ConditionPathExists=/srv/rarecommons/data/rares.db

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/rarecommons-backup
UNIT

cat > "$units/rarecommons-backup.timer" <<'UNIT'
[Unit]
Description=Daily Rare Commons backup

[Timer]
OnCalendar=*-*-* 08:30:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable rarecommons.service rarecommons-backup.timer
if [[ -s "$app/data/rares.db" ]]; then
    /usr/local/sbin/rarecommons-backup
fi
docker tag "$image" rare-commons:live
systemctl restart rarecommons.service
for _ in {1..45}; do
    if [[ $(docker inspect --format '{{.State.Health.Status}}' rarecommons 2>/dev/null) == healthy ]] &&
       curl --fail --silent --max-time 3 http://127.0.0.1:80/healthz; then
        echo
        systemctl restart rarecommons-backup.timer
        systemctl start rarecommons-backup.service
        echo "Rare Commons is healthy on port 80. Configure the Horizon proxy for $origin."
        exit 0
    fi
    sleep 2
done
echo "Rare Commons did not become healthy. Check journalctl -u rarecommons.service." >&2
exit 1
