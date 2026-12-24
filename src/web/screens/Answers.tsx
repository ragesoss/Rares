import { type CSSProperties, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { Answers as Result, BlindCard, Config, Host, Me, Mind, Round, RoundCard } from '../../shared/types.ts';
import { Icons, Suit } from '../art/Marks.tsx';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link } from '../components/Bits.tsx';
import { playWidth } from '../components/Card.tsx';
import { Disc, type Someone, lettersFor } from '../components/Faces.tsx';
import { StartGroup } from '../components/StartGroup.tsx';
import { count, countdown, percent, plural, siteOf } from '../format.ts';
import { useNow } from '../hooks.ts';
import { numberIn, readers, verdictOn } from '../words.ts';

const YOU: Someone = { id: 'me', name: 'You', colour: 0, kind: 'you' };

/** Everything there is to know once somebody has had their guesses: who kept what, and what it all was. */
export function Answers({ round, answers, letters, me, config, asking, onAsk, onReport }: {
  round: Round;
  answers: Result;
  letters: ReadonlyMap<string, string>;
  me: Me;
  config: Config;
  /** The player is at the board again, having a guess about somebody who came later. */
  asking: boolean;
  onAsk: () => void;
  onReport: (card: RoundCard) => void;
}) {
  const friends = round.minds.filter((mind) => mind.kind === 'friend');
  const alone = friends.length === 0 && answers.others.length === 0;
  const [starting, setStarting] = useState(false);
  return (
    <div className="answers">
      {!alone ? <People round={round} friends={friends} letters={letters} asking={asking} onAsk={onAsk} /> : answers.readers.of > 0 && (
        <section className="people">
          <h2>What they thought you’d keep</h2>
          <Readers round={round} />
        </section>
      )}
      {alone && me.groups === 0 && round.closesAt !== null && (
        <section className="invite">
          <h2>It’s better with people you know</h2>
          <p>Start a group and send the link to a chat. Every day you’ll guess what the others kept, and they’ll guess you.</p>
          <button type="button" className="button" onClick={() => setStarting(true)}>Start a group</button>
          {starting && <StartGroup me={me} onClose={() => setStarting(false)} />}
        </section>
      )}
      <section className="stories">
        <h2>What you were looking at</h2>
        {round.host && <Chooser host={round.host} />}
        <ol>{answers.cards.map((entry, index) => <Story key={entry.card.id} round={round} entry={entry} number={index + 1} letters={letters} onReport={onReport} />)}</ol>
      </section>
      <Next round={round} me={me} config={config} />
    </div>
  );
}

/** Whose choice these were. On a day nobody hosts it was everybody's, and there's nobody to thank. */
function Chooser({ host }: { host: Host }) {
  if (host.kind === 'crowd') return null;
  if (host.kind === 'house') return <p className="fine">Picked, and written about, by the AI that helped build this game. <Link to="/about#hosts">More on that</Link></p>;
  return (
    <p className="by-host">
      <Disc who={{ id: 'host', name: host.name, colour: 0, kind: 'host' }} size={46} />
      <span><strong>{host.name}</strong> picked these five. {host.about && `“${host.about}” `}{host.url && <a href={host.url} target="_blank" rel="noreferrer">{siteOf(host.url)}</a>}</span>
    </p>
  );
}

/** A picture small enough to be a word in a sentence. */
function Slip({ round, card, mark }: { round: Round; card: BlindCard; mark?: 'right' | 'wrong' }) {
  const number = numberIn(round, card.id);
  return (
    <span className="slip" data-mark={mark}>
      <img src={imageUrl(card, 250)} alt={`number ${number}`} draggable={false} />
      <b aria-hidden="true">{number}</b>
      {mark && <i role="img" aria-label={mark === 'right' ? 'Right' : 'Wrong'}>{mark === 'right' ? <Icons.Right size={11} /> : <Icons.Close size={10} />}</i>}
    </span>
  );
}

function People({ round, friends, letters, asking, onAsk }: { round: Round; friends: Mind[]; letters: ReadonlyMap<string, string>; asking: boolean; onAsk: () => void }) {
  const { answers, mine } = round;
  const find = (id: number | 'pass' | null) => round.cards.find((card) => card.id === id);
  const known = friends.filter((friend) => friend.ofYou !== null).length;
  const others = answers!.others;
  const otherLetters = lettersFor(others);
  return (
    <section className="people">
      <h2>Who kept what</h2>
      <table>
        <thead><tr><td /><th scope="col">Kept</th><th scope="col">Thought you’d keep</th></tr></thead>
        <tbody>
          {friends.map((friend) => {
            const verdict = verdictOn(friend);
            const [kept, guess, ofYou] = [find(friend.kept), find(friend.guess), find(friend.ofYou)];
            return (
              <tr key={friend.id}>
                <th scope="row"><Disc who={friend} letters={letters.get(friend.id)} size={42} faded={!friend.chosen} />{friend.name}</th>
                <td>
                  {friend.guess === null && friend.chosen ? (asking ? '?' : <button type="button" className="button" onClick={onAsk}>Guess</button>)
                    : kept ? <Slip round={round} card={kept} mark={verdict === 'right' || verdict === 'wrong' ? verdict : undefined} />
                    : friend.kept !== null ? <span className="not-yet">Pulled from play since</span>
                    : <span className="not-yet">Not yet{guess && <small>You said {numberIn(round, guess.id)}</small>}</span>}
                </td>
                <td>{ofYou ? <Slip round={round} card={ofYou} mark={ofYou.id === mine ? 'right' : 'wrong'} /> : ''}</td>
              </tr>
            );
          })}
          {others.map((other) => (
            <tr key={other.id}>
              <th scope="row"><Disc who={other} letters={otherLetters.get(other.id)} size={42} />{other.name}</th>
              <td>{find(other.kept) && <Slip round={round} card={find(other.kept)!} />}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      {answers!.readers.of > known && <Readers round={round} />}
    </section>
  );
}

/** Whoever followed a link has no name here. Together they still have an opinion. */
function Readers({ round }: { round: Round }) {
  const said = round.answers!.readers.said.flatMap(({ card: id, times }) => {
    const card = round.cards.find((entry) => entry.id === id);
    return card ? [{ card, times }] : [];
  });
  return (
    <>
      <p>{readers(round)}</p>
      <ul className="said">
        {said.map(({ card, times }) => <li key={card.id}><Slip round={round} card={card} mark={card.id === round.mine ? 'right' : undefined} /> {count(times)}×</li>)}
      </ul>
    </>
  );
}

function Story({ round, entry, number, letters, onReport }: { round: Round; entry: Result['cards'][number]; number: number; letters: ReadonlyMap<string, string>; onReport: (card: RoundCard) => void }) {
  const { card, kind, story, source, keeps, share } = entry;
  const { answers, host } = round;
  const seen = round.cards.find((other) => other.id === card.id);
  const keepers: { who: Someone; label: string }[] = [
    ...(round.mine === card.id ? [{ who: YOU, label: 'You' }] : []),
    ...round.minds.filter((mind) => mind.kept === card.id).map((mind) => ({ who: mind, label: mind.kind === 'crowd' ? 'Most people' : mind.name || 'We did' })),
    ...answers!.others.filter((other) => other.kept === card.id).map((other) => ({ who: other, label: other.name })),
  ];
  const { plays, closed, winner } = answers!;
  return (
    <li id={`story-${number}`} data-mine={round.mine === card.id || undefined}>
      <a className="story-picture" href={card.page} target="_blank" rel="noreferrer">
        <img src={imageUrl(card, playWidth())} alt={seen?.alt || card.name} width={card.width} height={card.height} loading="lazy" decoding="async" />
        <b className="number" aria-hidden="true">{number}</b>
      </a>
      <div className="story-words">
        <h3>{card.name}</h3>
        {keepers.length > 0 && (
          <ul className="keeps" aria-label="Kept by">
            {keepers.map(({ who, label }) => <li key={who.id}><Disc who={who} letters={letters.get(who.id)} size={28} />{label}</li>)}
          </ul>
        )}
        {(story || (card.description === card.name ? '' : card.description)).split('\n').map((paragraph, index) => paragraph && <p key={index}>{paragraph}</p>)}
        {source && siteOf(source) !== siteOf(card.page) && <a className="source" href={source} target="_blank" rel="noreferrer">Read more at {siteOf(source)}</a>}
        {plays > (round.day === null ? 1 : 0) && (
          <p className="share-line">
            {plays >= 10 ? `${percent(share)} kept this one${closed ? '' : ' so far'}` : `Kept by ${count(keeps)} of ${plural(plays, 'player')}${closed ? '' : ' so far'}`}
            {card.id === winner && <strong>, more than any other</strong>}.
            <i style={{ '--share': share } as CSSProperties} />
          </p>
        )}
        <p className="credit">
          {kind && <span className="kind" data-suit={kind}><Suit id={kind} size={15} /> The {kind} one</span>}
          <span>{[card.author, card.made].filter(Boolean).join(', ')}</span>
          {card.licenseUrl ? <a href={card.licenseUrl} target="_blank" rel="noreferrer">{card.license}</a> : <span>{card.license}</span>}
          <a href={card.page} target="_blank" rel="noreferrer">See it on Commons</a>
          {card.tier > 0 && round.closesAt === null && <Link to={`/card/${card.id}`}>Its card</Link>}
          {seen && host && <button type="button" onClick={() => onReport(seen)}>Report</button>}
        </p>
      </div>
    </li>
  );
}

function Next({ round, me, config }: { round: Round; me: Me; config: Config }) {
  const now = useNow();
  return (
    <section className="next">
      {round.closesAt !== null && (
        <p className="next-five">
          <strong>The next five in {countdown(round.closesAt - now)}</strong>
          {me.streak > 1 && <span>You’ve played {count(me.streak)} days in a row.</span>}
          <Link to="/days">Earlier days</Link>
        </p>
      )}
      {round.closesAt === null && <p className="next-five"><Link to="/" className="button">Today’s five</Link><Link to="/days">Earlier days</Link></p>}
      <Link to="/packs" className="teaser">
        <Wrapper theme="wild" />
        <span>
          <strong>Can’t get enough?</strong>
          <span>Open a pack of pictures hardly anyone has seen. The ones people keep turn up in Today’s five{config.demo ? ', in the real game' : ''}.</span>
        </span>
      </Link>
    </section>
  );
}
