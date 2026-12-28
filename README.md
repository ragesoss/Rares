# Rare Commons

![Five numbered pictures on a pink table with the words “Five pictures. Guess which.” and the Rare Commons name.](public/og.jpg)

Every day there are five new pictures, the same for everybody. You keep one. Then you guess which ones your friends kept, and they guess yours.

You choose without seeing titles, likes or what anybody else kept. Afterwards you find out who kept what, and what you were all looking at.

The pictures come from Wikimedia Commons, which holds more than 150 million free files. Hardly anyone has looked at most of them. Every choice becomes open data, so playing helps to find the good ones.

## How it works

**Every day has somebody to guess.** Most days you guess which picture the most people will keep. The game gives priority to pictures that players have kept in packs and fills any gaps from Commons. When a guest hosts, you guess which picture they kept.

**Groups don't need accounts.** You start one, send its link to a chat, and whoever opens it can join, up to twenty people. After your guesses the game writes a note for the chat that says who is still missing and gives nothing away. After three days without a sign of somebody, nobody waits for them until they're back. It also keeps track of who reads whom best.

**Anybody can be asked to guess yours.** Every player gets a link with their own pick behind it, and the five pictures show up in the chat along with it. Whoever follows it keeps one first, and guesses then.

**Packs are where the pictures come from.** You open a pack of five, compare them two at a time, and keep the last one standing. That card goes into a new pack for a stranger who has never seen it. If they keep it too, it climbs a tier.

| Tier | Picked by | Survives |
| --- | --- | --- |
| Uncommon | 1 person | 1 in 5 |
| Rare | 2 people | 1 in 25 |
| Epic | 3 people | 1 in 125 |
| Legendary | 4 people | 1 in 625 |
| Mythic | everybody, on its day | one a day |

So rarity isn't a dice roll. It's a count of people who picked the same picture out of five without knowing anything about it. The last tap of a pack says what the picture is: beautiful, strange, funny, moving or fascinating. Commons doesn't record that anywhere, and it's what Today's five needs.

## Run it

You need Node 22.20 or newer. There is no database to install.

```sh
npm install
npm run build
npm start          # http://localhost:8787
```

A new checkout comes with two weeks of days, about 2,200 cards for packs, and it fetches more from Commons as it runs. Players' browsers load the pictures from Wikimedia's servers. Only the descriptions are stored.

To see it with other people around, run `npm run demo` after building. Everybody else in it is simulated, every page says so, and nothing is saved.

## Put it online

Rare Commons is one small Node process and one SQLite file, so any machine with a real disk will do.

For Wikimedia Cloud VPS, load [setup.sh](deploy/setup.sh) into Horizon’s **Customization Script** field when launching a new Debian instance. The [Cloud VPS guide](docs/cloud-vps.md) covers instance storage, backups and the public web proxy.

```sh
docker build -t rare-commons .
docker run -p 8787:8787 -v rares:/data \
  -e PUBLIC_URL=https://rare-commons.example \
  -e WIKIMEDIA_USER_AGENT="RareCommons/1.0 (https://rare-commons.example; you@rare-commons.example)" \
  -e CONTACT=you@rare-commons.example \
  -e ADMIN_TOKEN=something-long-and-random \
  rare-commons
```

The Docker volume `rares` and database file `rares.db` keep their original names so existing installations can use the same data.

Put a web server with HTTPS in front of it. Run one copy only, because SQLite wants a single writer on a local disk. That also rules out Toolforge's shared storage. On Wikimedia's side, a Cloud VPS instance is a better home.

**Don't leave out `WIKIMEDIA_USER_AGENT`.** Wikimedia's picture server turns away programs that don't say who runs them and how to reach that person. People could still play, but links in chats would come with the same picture every day instead of the day's five.

| Variable | What it does |
| --- | --- |
| `PUBLIC_URL` | The address people use. Links, cookies and sign-in need it when there's a proxy in front. |
| `WIKIMEDIA_USER_AGENT` | How the server introduces itself to Commons. It has to include contact details. |
| `CONTACT` | An email or web address for people who would like to host a day. The About page shows it. |
| `ADMIN_TOKEN` | Opens the desk at `/desk`. |
| `TRUST_PROXY` | Set to `1` behind a proxy, so sign-ups are limited per visitor and not for everyone at once. |
| `WIKIMEDIA_CLIENT_ID`, `WIKIMEDIA_CLIENT_SECRET` | Turn on signing in with a Wikimedia account. |
| `DATABASE_PATH` | Where the data lives. `data/rares.db` unless you say otherwise. |
| `STOCK_LEVEL` | Unseen cards to keep ready per theme. 400 by default. |
| `RESTOCK` | Set to `off` and the server never talks to Commons: no new cards, and no pictures of the five for links. |
| `PORT`, `HOST` | 8787 on every interface by default. |

**Signing in with Wikimedia** is optional. Register an OAuth 2.0 client at [Special:OAuthConsumerRegistration](https://meta.wikimedia.org/wiki/Special:OAuthConsumerRegistration/propose/oauth2) on Meta, with `https://your.site/auth/wikimedia/callback` as the callback and "User identity verification only" as the grant.

**Back it up** with `sqlite3 rares.db ".backup copy.db"`, which is safe while the game is running. The picks people make can't be recreated.

## Run the days

Days turn at 08:00 UTC, when most of the Americas are asleep and Europe is having breakfast. The desk at `/desk` is for whoever runs the game.

**Do people come back?** The desk starts with the two numbers that say whether this works: how many groups still play in their second week, and how many groups were started by somebody who came from another one. A group counts as still playing when at least two of its people play on the same day, on at least two days of that week.

**Hosts.** Give somebody a day, and the desk makes a private link for them. Behind it they choose five pictures from a shelf, or bring their own from Commons, write a few lines about each, and keep one. If they don't finish in time, the day opens with a community vote.

**Reported pictures.** A report takes a picture out of play until you put it back or remove it for good. Pictures that somebody chose for Today's five stay until a few people have reported them. Otherwise one person could spoil the day for everybody.

### Where the words come from

The starter set and new cards use Wikimedia Commons file metadata. The game cleans up filenames, strips markup and shortens long descriptions. Each card links to the original file page. Guest hosts write their own hints, stories and accessibility descriptions. Ask hosts to leave out AI-generated text and review their contributions before publication.

No language model is involved in selecting pictures, writing descriptions, restocking, running rounds or scoring. A fresh install starts with a community vote. On upgrade, the game removes the original bundled rounds and their writing, keeps existing player choices and preserves the answers to guesses people already made.

## The data

Every choice is published under [CC0](https://creativecommons.org/publicdomain/zero/1.0/) as CSV. A day is added when it's over.

- `/data/days.csv`: every Today's five, with what kind each picture was, how many people kept it, and which one the host kept
- `/data/cards.csv`: every picture that has been in a pack, with its tier, suit, wins and losses
- `/data/duels.csv`: every head-to-head in a pack, with the winner and how long it took
- `/data/reactions.csv`: every time somebody called a picture beautiful, strange, funny, moving or fascinating
- `/daily.xml`: a feed of each day's favorite

`mid` is the file's M-number on Commons, so it joins up with structured data and the query services. Some things to know before you use the numbers:

- **In `days.csv`, look at `position`.** Everybody sees a day's five in the same order, and being first or in the middle of the table may help. Compare within a day, not between days: a good picture among four better ones gets few votes.
- **`plays` leaves some people out:** those who took less than a second and a half, those who came after the day was over, and whoever had found the picture they kept.
- **`kept` is 0 when the player threw the whole pack back.** Its last winner beat the other four, and still wasn't worth keeping.
- **Leave out rows where `counted` is 0.** Those are packs finished in under three seconds, faster than anyone can look at five pictures.
- **About one pack in seven hides a Featured Picture.** They never climb. They are there as a benchmark: if players didn't keep them well above one time in five, the ladder wouldn't mean much.
- **Nobody is named, and nicknames, groups and guesses aren't in there at all.** Today's five comes as totals, because in a small group friends could work out whose pick a single row was. Packs are numbered afresh in every file and shuffled within each day, so nothing says that two of them were opened by the same person. The site does credit people on the cards they kept in packs, though. Look up the pack that ended with such a card and you see the four pictures it beat, and what the player called it. That is why players get made-up names there, and why somebody who signs in with Wikimedia has to ask before their username is shown.

The descriptions of files come from Commons, where they are CC BY-SA. The pictures themselves belong to their authors, under the license shown with each of them.

## What gets in

Each theme draws from Commons categories picked for it, listed in [`veins.ts`](src/server/veins.ts). Wild packs are a random draw from every large JPEG on Commons. Before a file becomes a card, [`commons.ts`](src/server/commons.ts) drops scanned text, maps by the sheet, nudity, gore, hate, recent portraits of private people and event snapshots. These filters are blunt on purpose. They throw out good pictures too, but there are 95 million to choose from.

## Work on it

```sh
npm run dev         # server and front end, both reloading as you edit
npm run check       # types, unit tests, build
npm run e2e         # the whole game in real browsers, phone and desktop
npm run simulate    # does the ladder find good pictures? ask a simulated crowd
npm run stock       # fetch cards ahead of time, or make a new starter set
npm run art         # draw the pictures behind shared links again
npm run preview:build   # a copy that runs in a browser tab, with no server
```

| Folder | What's there |
| --- | --- |
| `src/shared` | The rules, as pure functions used by everything else |
| `src/server` | Days, guesses, groups, packs, scoring, Commons, the API |
| `src/web` | The game itself, in React |
| `src/preview` | The same server running inside the browser |
| `data` | Commons cards for a new game and the offline preview |
| `scripts` | The commands above |

If you change how cards climb, run `npm run simulate` before and after. It gives every card a hidden "true" appeal and reports how good the cards in each tier really are.

## License

The code is [MIT](LICENSE).
