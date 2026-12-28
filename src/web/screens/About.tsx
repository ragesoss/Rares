import { useEffect } from 'react';
import { REACTIONS, TIERS, dayOf, dayStart } from '../../shared/rules.ts';
import type { Config } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Suit, TierBadge } from '../art/Marks.tsx';
import { Link } from '../components/Bits.tsx';
import { count } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';

const ISSUES = 'https://github.com/ragesoss/Rares/issues';

export function About({ config }: { config: Config }) {
  useTitle('About');
  const { data: stats } = useLoad(() => api.stats(), []);
  // Whoever follows a link to one part of this from outside gets here before that part does.
  useEffect(() => document.getElementById(location.hash.slice(1))?.scrollIntoView(), []);
  const turns = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(dayStart(dayOf(Date.now())));
  return (
    <main className="page about">
      <h1>Which one would your friends keep?</h1>
      <p className="lead">Every day there are five new pictures, the same for everybody. You keep one. Then you guess which ones your friends kept, and they guess yours.</p>
      {config.demo && <p className="demo-note">This is a demo. The friends and the other players are simulated, and nothing here is counted as real curation data.</p>}

      <section>
        <h2>How a day goes</h2>
        <p>There’s always a beautiful one, a strange one, a funny one, a moving one and a fascinating one. That’s so you’ll disagree.</p>
        <ul className="votes">{REACTIONS.map((reaction) => <li key={reaction.id} data-suit={reaction.id}><Suit id={reaction.id} size={16} /> {reaction.name}</li>)}</ul>
        <p>You choose blind: no titles, no authors, no likes, and no peeking at what anybody else kept. Once you’ve kept one, it stays kept. After your guesses you find out who kept what, and what you were all looking at.</p>
        <p>New pictures come out at {turns} your time.</p>
      </section>

      <section id="hosts">
        <h2>Who picks the five?</h2>
        <p>Some days have a host. They choose five pictures, keep one themselves, and tell the stories behind them.{config.contact && <> Would you like a day? <a href={config.contact}>Write to us</a>.</>}</p>
        <p>Some days it’s us. Those pictures were chosen, and their stories written, by the AI that helped build this game. Below each story there’s a link, so that you can read more and check it. It can still be wrong. If you spot a mistake, <a href={ISSUES} target="_blank" rel="noreferrer">please say so</a>.</p>
        <p>On all other days, players have dug up the pictures themselves, in <Link to="/packs">packs</Link>, and what you guess is which one most people will keep.</p>
      </section>

      <section>
        <h2>Groups</h2>
        <p><Link to="/friends">Start a group</Link>, send its link to a chat, and whoever opens it can join, up to twenty people. There’s nothing to sign up for. What you’re called and what you kept is only seen by people in your groups, and by people who follow a link you sent them.</p>
      </section>

      <section id="rare">
        <h2>Packs, and what rare means here</h2>
        <p>Wikimedia Commons holds more than 150 million free files. About one in 7,000 has ever been voted a Featured Picture. Packs are for finding the good ones among the rest: five pictures, two at a time, and you keep the last one standing.</p>
        <p>A card you keep goes into a new pack, for somebody who has never seen it. If they keep it as well, it climbs a tier, and everyone who kept it earlier scores. Rarity isn’t rolled by a computer. It’s a count of how many people in a row have picked a card out of five.</p>
        <table className="tier-table">
          <thead><tr><th>Tier</th><th>Picked by</th><th>Survives</th><th>Worth</th></tr></thead>
          <tbody>
            {TIERS.filter((tier) => tier.id > 0).map((tier) => (
              <tr key={tier.id}>
                <td><TierBadge tier={tier.id} /></td>
                <td>{tier.id === 5 ? 'everybody, on its day' : `${tier.id} ${tier.id === 1 ? 'person' : 'people'}`}</td>
                <td>1 in {count(tier.odds)}</td>
                <td>{count(tier.worth)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Your last tap in a pack says why a picture was worth keeping, which is something Commons doesn’t record. Now and then a pack hides a picture that’s already Featured. It keeps us honest: if players can’t tell those from the rest, the ladder means nothing.</p>
        {stats && stats.packs > 0 && (
          <dl className="numbers">
            <div><dt>Pictures looked at</dt><dd>{count(stats.looked)}</dd></div>
            <div><dt>Duels</dt><dd>{count(stats.duels)}</dd></div>
            <div><dt>Packs</dt><dd>{count(stats.packs)}</dd></div>
            <div><dt>Hidden gems</dt><dd>{count(stats.gems)}</dd></div>
          </dl>
        )}
      </section>

      <section id="data">
        <h2>The data</h2>
        <p>{config.demo ? 'In the real game, every choice is' : 'Every choice made here is'} open data, dedicated to the public domain under <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a>. Files are identified by their Commons M-number, so the data joins up with structured data on Commons and Wikidata.</p>
        <p>The files name nobody. For Today’s five they hold totals only. For packs they don’t show that two were opened by the same person, but a card does credit the people who kept it, so anyone can match it to the pack it came from and see what it beat. That’s why names there are made up{config.wikimediaLogin ? ', unless you ask to go by your own' : ''}. Nicknames, groups and guesses are never in there.</p>
        {config.shareUrl && !config.demo && (
          <>
            <ul className="downloads">
              <li><a href="/data/days.csv">days.csv</a><span>Every Today’s five: what kind each picture was, how many people kept it, and which one the host kept</span></li>
              <li><a href="/data/cards.csv">cards.csv</a><span>Every picture that has been in a pack: tier, suit, wins, losses, awards and use</span></li>
              <li><a href="/data/duels.csv">duels.csv</a><span>Every head-to-head: both pictures, the winner, how long it took to decide, and whether the pack was worth keeping at all</span></li>
              <li><a href="/data/reactions.csv">reactions.csv</a><span>Every time someone called a picture beautiful, strange, funny, moving or fascinating</span></li>
            </ul>
            <p>Each day is added when it’s over, at 08:00 UTC.</p>
          </>
        )}
        <p>If you curate on Commons, start with the <Link to="/gallery">hidden gems</Link>: pictures people keep choosing that have no award and appear in no article.{config.shareUrl && <> There’s also <a href="/daily.xml">a feed of each day’s favorite</a>.</>}</p>
      </section>

      <section>
        <h2>What we keep about you</h2>
        {config.shareUrl ? (
          <>
            <p>One cookie, what you’re called, your groups, your picks and your guesses. No email, no tracking, no ads, and your network address is never saved.{config.wikimediaLogin && ' If you sign in with Wikimedia we keep your username too, and show it to others only if you say so.'} You can delete everything about you at the bottom of <Link to="/binder">your binder</Link>.</p>
            <p>Pictures load straight from Wikimedia’s servers, under <a href="https://foundation.wikimedia.org/wiki/Policy:Privacy_policy">their privacy policy</a>.</p>
          </>
        ) : (
          <p>Nothing. This preview runs entirely in your browser. What you do is saved there and sent nowhere, and you can delete it at the bottom of <Link to="/binder">the binder page</Link>.</p>
        )}
      </section>

      <section>
        <h2>What stays out</h2>
        <p>Nudity, gore, hate and atrocity are filtered out before they reach a pack, as are scanned pages of text and recent portraits of private people. Filters miss things. If you see something that shouldn’t be here, use the flag. It leaves the game right away, or after a few reports if somebody picked it for Today’s five.</p>
      </section>

      <footer>
        <p>Every picture belongs to its author and carries its own free license, shown with its story and on the back of its card. Rare Commons is not run by the Wikimedia Foundation.</p>
        <p><a href="https://github.com/ragesoss/Rares">Source code</a></p>
      </footer>
    </main>
  );
}
