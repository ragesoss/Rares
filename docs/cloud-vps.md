# Rare Commons on Wikimedia Cloud VPS

Use [deploy/setup.sh](../deploy/setup.sh) as the **Customization Script** when launching the VM. The file is under 16 KB and contains no passwords. It fetches the reviewed game revision from GitHub. The VM needs outbound access to Debian, GitHub, Docker Hub, npm and Wikimedia.

## Launch in Horizon

1. Select [impactvisualizer](https://openstack-browser.toolforge.org/project/impactvisualizer) in [Horizon](https://horizon.wikimedia.org/). Launch a fresh [Debian 13 instance](https://wikitech.wikimedia.org/wiki/Help:Cloud_VPS_instances) named `rarecommons`. Start with `g4.cores1.ram2.disk20` (1 vCPU, 2 GB RAM, 20 GB disk). Boot from the image with **Create New Volume** set to **No** if offered. Leave partitioning on **Automatic** and the configuration drive at its default.
2. Keep normal project SSH access. Docker publishes the game's container port `8787` on VM port `80`. Use a dedicated VM with port 80 free.
3. Under **Configuration**, load [setup.sh](../deploy/setup.sh) from the file picker. If pasting, check that the field starts with `#!/bin/bash` and includes the final health check and `exit 1` line. Launch the instance. No separate checkout or disk preparation is needed.

On first boot the script installs Docker and SQLite tools, builds the pinned release, generates an admin token on the VM and starts a single container under systemd. It checks the game's health and runs the first backup. The first successful app start opens day one. The date changes at 08:00 UTC even if the proxy is still closed.

## Check the VM

Connect through the [Wikimedia bastion](https://wikitech.wikimedia.org/wiki/Help:Accessing_Cloud_VPS_instances). Replace `USERNAME` with your developer account's shell name.

```sh
ssh -J USERNAME@bastion.wmcloud.org USERNAME@rarecommons.impactvisualizer.eqiad1.wikimedia.cloud
```

Run these commands on the VM after the first boot finishes.

```sh
sudo cloud-init status --wait
sudo systemctl status rarecommons.service rarecommons-backup.timer
curl --fail http://127.0.0.1/healthz
sudo ls -lh /var/backups/rarecommons
```

Expect `"ok":true` and a positive card count. For setup failures inspect `/var/log/cloud-init-output.log`. For runtime issues use `sudo journalctl -u rarecommons.service -n 100`. After fixing an installation problem, run `sudo bash setup.sh` with the same file on the VM. A rerun preserves the database and existing configuration, backs up an existing game and restarts the service.

The root-only file `/etc/rarecommons.env` contains the admin token for `/desk`. Read it privately with `sudo less /etc/rarecommons.env`. Keep it out of tickets, instance metadata and chat. The default public contact is the GitHub issue tracker. To change it, update `CONTACT` and the contact in `WIKIMEDIA_USER_AGENT` using `sudoedit /etc/rarecommons.env`, then run `sudo systemctl restart rarecommons.service`.

## Connect the public address

The script has no Horizon credentials. These two settings belong to the project.

1. Attach the project's `web` security group if it allows inbound TCP 80 from the IPv4 and IPv6 ranges in the [Cloud VPS proxy guide](https://wikitech.wikimedia.org/wiki/Help:Using_a_web_proxy_to_reach_Cloud_VPS_servers_from_the_internet#Security_groups). Otherwise create a dedicated group with those rules. Check that no other attached group opens that port more widely.
2. Under **Network → Web Proxies**, create host `rarecommons`, domain `wmcloud.org`, backend protocol `http://`, backend instance `rarecommons`, backend port `80`. The proxy provides public HTTPS. Check `https://rarecommons.wmcloud.org/healthz` and verify that `/five/today.jpg` returns the daily JPEG. A redirect to `/og.jpg` means the fallback was used.

If the local health check works but the public one times out, compare the proxy's backend port with the VM port shown by `sudo docker port rarecommons 8787/tcp`. Both should indicate port 80. Port 8787 stays inside Docker.

## Backups and updates

SQLite lives in `/srv/rarecommons/data/rares.db` on the instance's own disk. It survives container replacement and VM reboots. **Deleting or rebuilding the instance can erase both the game and all its local backups.** Keep a protected copy elsewhere before replacing the VM and regularly during play. [Cloud VPS backups](https://wikitech.wikimedia.org/wiki/Portal:Cloud_VPS/Admin/Instance_backups) are best effort.

The timer runs at 08:30 UTC and keeps about seven days of verified copies in `/var/backups/rarecommons`. Run `sudo systemctl start rarecommons-backup.service` for an extra backup. Transfer only a completed `.db` file. Check available space with `df -h /srv/rarecommons`, since Docker images share this disk.

To update, set `revision` in the script to the full reviewed Git commit and rerun the script. Keep the prior revision for rollback. Check database compatibility before reverting code. Restore a backup only with the service stopped and the old data directory preserved separately, including WAL files. A restore loses any choices made since the backup.

## Before inviting players

- **Rate limits and moderation.** The [proxy hides client addresses](https://wikitech.wikimedia.org/wiki/Help:Using_a_web_proxy_to_reach_Cloud_VPS_servers_from_the_internet). With one shared address, the current game refused the 101st new player in five minutes and counted three reports of one picture as one in a local simulation. Setting `TRUST_PROXY=1` without a forwarded address skips the sign-up limit and shares several other limits under `unknown`. Test independent browsers and adapt limits and reporting for an anonymizing proxy before a broad launch.
- **Privacy.** Publish a clearly linked home-page statement covering sessions, names, groups, guest hosts, public credits, exported data, deletion, backup retention, access and safeguards. Include the administrator and US processing notices from [WMCS terms §7.3](https://wikitech.wikimedia.org/wiki/Cloud_Services_Terms_of_use). Wikimedia sign-in is off by default.
- **Content.** Check that the first round opens with a community vote. Ask guest hosts to use their own writing and review their contributions. Test a group invitation and confirm someone can review reports at `/desk`.
