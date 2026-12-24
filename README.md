# Rares

![Rares: open a pack, keep one picture](public/og.png)

Wikimedia Commons holds more than 150 million free files, and hardly anyone has looked at most of them. Rares is a game about finding the good ones.

You open a pack of five pictures, compare them two at a time, and keep the one you'd rather have. You choose blind: no titles, no authors, no awards until you've decided. The card you keep goes into a new pack for a stranger who has never seen it. If they keep it too, it climbs a tier.

| Tier | Picked by | Survives |
| --- | --- | --- |
| Uncommon | 1 person | 1 in 5 |
| Rare | 2 people | 1 in 25 |
| Epic | 3 people | 1 in 125 |
| Legendary | 4 people | 1 in 625 |
| Mythic | a whole Daily Five | one a day |

So rarity isn't a dice roll. It's a count of people who picked the same picture out of five without knowing anything about it, and every step up is a new pair of eyes. Whoever keeps a card first is credited as its finder, and everyone who kept it early scores as it climbs.

The last tap of a pack says what the picture is good for: beautiful, strange, funny, moving or fascinating. Commons doesn't record that anywhere.

## Run it

You need Node 22.20 or newer. There is no database to install.

```sh
npm install
npm run build
npm start          # http://localhost:8787
```

A new checkout comes with about 2,200 cards to play with, and fetches more from Commons as it runs. Pictures always load from Wikimedia's servers; only their descriptions are stored.

To see it with other people around, run `npm run demo` after building. The other players are simulated, every page says so, and nothing is saved.

## Put it online

Rares is one small Node process and one SQLite file, so any machine with a real disk will do.

```sh
docker build -t rares .
docker run -p 8787:8787 -v rares:/data \
  -e PUBLIC_URL=https://rares.example \
  -e WIKIMEDIA_USER_AGENT="Rares/1.0 (https://rares.example; you@rares.example)" \
  -e ADMIN_TOKEN=something-long-and-random \
  rares
```

Put a web server with HTTPS in front of it. Run one copy only, because SQLite wants a single writer on a local disk. That also rules out Toolforge's shared storage; a Cloud VPS instance is a better home on Wikimedia's side.

| Variable | What it does |
| --- | --- |
| `PUBLIC_URL` | The address people use. Needed for links, cookies and sign-in behind a proxy. |
| `WIKIMEDIA_USER_AGENT` | How the server introduces itself to Commons. Wikimedia asks for contact details here and may block clients that leave them out. |
| `ADMIN_TOKEN` | Opens the review page for reported pictures at `/review`. |
| `TRUST_PROXY` | Set to `1` behind a proxy, so sign-ups are limited per visitor and not for everyone at once. |
| `WIKIMEDIA_CLIENT_ID`, `WIKIMEDIA_CLIENT_SECRET` | Turn on signing in with a Wikimedia account. |
| `DATABASE_PATH` | Where the data lives. `data/rares.db` unless you say otherwise. |
| `STOCK_LEVEL` | Unseen cards to keep ready per theme. 400 by default. |
| `RESTOCK` | Set to `off` to stop fetching new cards. |
| `PORT`, `HOST` | 8787 on every interface by default. |

**Signing in with Wikimedia** is optional. Register an OAuth 2.0 client at [Special:OAuthConsumerRegistration](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration/propose/oauth2) on Meta, with `https://your.site/auth/wikimedia/callback` as the callback and "User identity verification only" as the grant.

**Back it up** with `sqlite3 rares.db ".backup copy.db"`, which is safe while the game is running. The picks people make can't be recreated.

**Check the review page** now and then. A single report takes a picture out of play until someone with the token puts it back or removes it for good.

## The data

Every pick is published under [CC0](https://creativecommons.org/publicdomain/zero/1.0/) as CSV. Each day is added once it is over, at midnight UTC.

- `/data/cards.csv`: every picture that has been played, with its tier, suit, wins and losses
- `/data/duels.csv`: every head-to-head, with the winner and how long it took
- `/data/reactions.csv`: every time somebody called a picture beautiful, strange, funny, moving or fascinating
- `/daily.xml`: a feed of each day's winner

`mid` is the file's M-number on Commons, so it joins up with structured data and the query services. Some things to know before you use the numbers:

- **`kept` is 0 when the player threw the whole pack back.** Its last winner beat the other four, and still wasn't worth keeping.
- **Leave out rows where `counted` is 0.** Those are packs finished in under three seconds, faster than anyone can look at five pictures. The Daily Five isn't timed that way, so go by `ms` there.
- **`shared` is 1 when a friend sent the pack.** The player still chose blind, but the five weren't dealt at random.
- **About one pack in seven hides a Featured Picture.** They never climb. They are there as a benchmark: if players didn't keep them well above one time in five, the ladder wouldn't mean much.
- **Nobody is named, but some packs can be matched to a player.** Packs are numbered afresh in every file and shuffled within each day, so nothing says that two of them were opened by the same person. The site does credit people on the cards they kept, though. Look up the pack that ended with such a card and you see the four pictures it beat, and what the player called it. That is why players get made-up names, and why somebody who signs in with Wikimedia has to ask before their username is shown.

The descriptions of files come from Commons, where they are CC BY-SA. The pictures themselves belong to their authors under the license on the back of each card.

## What gets in

Each theme draws from Commons categories picked for it, listed in [`veins.ts`](src/server/veins.ts). Wild packs are a random draw from every large JPEG on Commons. Before a file becomes a card, [`commons.ts`](src/server/commons.ts) drops scanned text, maps by the sheet, nudity, gore, hate, recent portraits of private people and event snapshots. These filters are blunt on purpose. They throw out good pictures too, but there are 95 million to choose from.

## Work on it

```sh
npm run dev         # server and front end, both reloading as you edit
npm run check       # types, unit tests, build
npm run e2e         # the whole game in real browsers, phone and desktop
npm run simulate    # does the ladder find good pictures? ask a simulated crowd
npm run stock       # fetch cards ahead of time, or make a new starter set
npm run preview:build   # a copy that runs in a browser tab, with no server
```

| Folder | What's there |
| --- | --- |
| `src/shared` | The rules, as pure functions used by everything else |
| `src/server` | Dealing, scoring, the Daily Five, Commons, the API |
| `src/web` | The game itself, in React |
| `src/preview` | The same server running inside the browser |
| `scripts` | The commands above |

If you change how cards climb, run `npm run simulate` before and after. It gives every card a hidden "true" appeal and reports how good the cards in each tier really are.

## License

The code is [MIT](LICENSE).
