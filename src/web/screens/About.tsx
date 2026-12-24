import { REACTIONS, TIERS } from '../../shared/rules.ts';
import type { Config } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Suit, TierBadge } from '../art/Marks.tsx';
import { Link } from '../components/Bits.tsx';
import { count } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';

export function About({ config }: { config: Config }) {
  useTitle('About');
  const { data: stats } = useLoad(() => api.stats(), []);
  return (
    <main className="page about">
      <h1>Somebody took this picture. Has anybody looked at it?</h1>
      <p className="lead">Wikimedia Commons holds more than 150 million free files. About one in 7,000 has ever been voted a Featured Picture. Rares is a game for finding the good ones among the rest.</p>
      {config.demo && <p className="demo-note">This is a demo. The other players are simulated, and nothing here is counted as real curation data.</p>}
      {stats && (
        <dl className="numbers">
          <div><dt>Pictures looked at</dt><dd>{count(stats.looked)}</dd></div>
          <div><dt>Duels</dt><dd>{count(stats.duels)}</dd></div>
          <div><dt>Packs</dt><dd>{count(stats.packs)}</dd></div>
          <div><dt>Hidden gems</dt><dd>{count(stats.gems)}</dd></div>
        </dl>
      )}

      <section>
        <h2>How it works</h2>
        <p>A pack holds five pictures from Commons. You see two at a time and keep the one you’d rather have. The one left at the end goes in your binder, and the other four are out.</p>
        <p>You choose blind. Titles, authors and awards stay hidden until you’ve decided, so nothing but the picture can sway you.</p>
        <p>A card you keep goes into a new pack for somebody who has never seen it. If they keep it as well, it climbs a tier. Everyone who kept it earlier scores.</p>
      </section>

      <section>
        <h2>What rare means here</h2>
        <p>Rarity isn’t rolled by a computer. It’s a count of how many people in a row have picked a card out of five.</p>
        <table className="tier-table">
          <thead><tr><th>Tier</th><th>Picked by</th><th>Survives</th><th>Worth</th></tr></thead>
          <tbody>
            {TIERS.filter((tier) => tier.id > 0).map((tier) => (
              <tr key={tier.id}>
                <td><TierBadge tier={tier.id} /></td>
                <td>{tier.id === 5 ? 'a whole Daily Five' : `${tier.id} ${tier.id === 1 ? 'person' : 'people'}`}</td>
                <td>1 in {count(tier.odds)}</td>
                <td>{count(tier.worth)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Now and then a pack hides a picture that’s already Featured on Commons. It keeps us honest: if players can’t tell those from the rest, the ladder means nothing.</p>
      </section>

      <section>
        <h2>The five suits</h2>
        <p>Your last tap says why a picture was worth keeping, which is something Commons doesn’t record. A search for funny pictures or moving ones has to start somewhere.</p>
        <ul className="votes">{REACTIONS.map((reaction) => <li key={reaction.id} data-suit={reaction.id}><Suit id={reaction.id} size={16} /> {reaction.name}</li>)}</ul>
      </section>

      <section id="data">
        <h2>The data</h2>
        <p>{config.demo ? 'In the real game, every choice is' : 'Every choice made here is'} open data, dedicated to the public domain under <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a>. Files are identified by their Commons M-number, so the data joins up with structured data on Commons and Wikidata.</p>
        <p>The files name nobody, and don’t show that two packs were opened by the same person. But a card does credit the people who kept it, so anyone can match it to the pack it came from and see what it beat. That’s why names here are made up{config.wikimediaLogin ? ', unless you ask to go by your own' : ''}.</p>
        {config.shareUrl && !config.demo && (
          <ul className="downloads">
            <li><a href="/data/cards.csv">cards.csv</a><span>Every picture that has been played: tier, suit, wins, losses, awards and use</span></li>
            <li><a href="/data/duels.csv">duels.csv</a><span>Every head-to-head: both pictures, the winner, how long it took to decide, and whether the pack was worth keeping at all</span></li>
            <li><a href="/data/reactions.csv">reactions.csv</a><span>Every time someone called a picture beautiful, strange, funny, moving or fascinating</span></li>
          </ul>
        )}
        {config.shareUrl && !config.demo && <p>Each day is added when it’s over, at midnight UTC.</p>}
        <p>If you curate on Commons, start with the <Link to="/gallery">hidden gems</Link>: pictures people keep choosing that have no award and appear in no article.{config.shareUrl && <> There’s also <a href="/daily.xml">a feed of each day’s winner</a>.</>}</p>
      </section>

      <section>
        <h2>What we keep about you</h2>
        {config.shareUrl ? (
          <>
            <p>One cookie, a made-up name and your choices. No email, no tracking, no ads, and your network address is never saved. {config.wikimediaLogin && ' If you sign in with Wikimedia we keep your username too, and show it to others only if you say so.'} You can delete everything about you at the bottom of <Link to="/binder">your binder</Link>.</p>
            <p>Pictures load straight from Wikimedia’s servers, under <a href="https://foundation.wikimedia.org/wiki/Policy:Privacy_policy">their privacy policy</a>.</p>
          </>
        ) : (
          <p>Nothing. This preview runs entirely in your browser. Your binder is saved there and sent nowhere, and you can delete it at the bottom of <Link to="/binder">the binder page</Link>.</p>
        )}
      </section>

      <section>
        <h2>What stays out</h2>
        <p>Nudity, gore, hate and atrocity are filtered out before they reach a pack, as are scanned pages of text and recent portraits of private people. Filters miss things. If you see something that shouldn’t be here, use the flag: it leaves play at once.</p>
      </section>

      <footer>
        <p>Every picture belongs to its author and carries its own free license, shown on the back of its card. Rares is not run by the Wikimedia Foundation.</p>
        <p><a href="https://github.com/ragesoss/Rares">Source code</a></p>
      </footer>
    </main>
  );
}
