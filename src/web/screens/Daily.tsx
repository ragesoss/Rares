import { useEffect, useState } from 'react';
import type { CrownedDay, DailyResult, DailyState } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link, Player, Problem, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { countdown, longDay, percent, plural, shortDay } from '../format.ts';
import { useLoad, useNow, useTitle } from '../hooks.ts';
import { share } from '../share.ts';

export function Daily({ shareUrl, onPlay }: { shareUrl: string | null; onPlay: (state: DailyState) => void }) {
  useTitle('The Daily Five');
  const { data, problem, retry } = useLoad(() => api.daily(), []);
  const past = useLoad(() => api.dailies(), []);
  const now = useNow();
  // The day can end while somebody is looking. Clocks differ a little, so keep asking until the server agrees.
  const over = data !== null && now >= data.closesAt;
  useEffect(() => {
    if (!over) return;
    retry();
    past.retry();
  }, [over, now]);
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  const left = countdown(data.closesAt - now);
  return (
    <main className="page daily">
      {data.pack ? (
        <section className="daily-invite">
          <button type="button" className="fan-pack" onClick={() => onPlay(data)} aria-label="Open today’s five">
            <Wrapper theme="daily" note={longDay(data.day)} />
          </button>
          <div>
            <h1>The Daily Five</h1>
            <p>One pack a day, the same five pictures for everyone. The one most people keep turns Mythic, and there are only 365 of those a year.</p>
            <button type="button" className="button button-big" onClick={() => onPlay(data)}>Open today’s five</button>
            <p className="fine">Closes in {left}.</p>
          </div>
        </section>
      ) : data.result ? (
        <Results result={data.result} closes={left} shareUrl={shareUrl} />
      ) : (
        <Problem message="Today’s five aren’t ready yet. Try again in a little while." onRetry={retry} />
      )}
      {data.yesterday && <Winner day={data.yesterday} />}
      {past.data && past.data.length > 1 && <Archive days={past.data.slice(1)} />}
    </main>
  );
}

function Winner({ day }: { day: CrownedDay }) {
  const { card } = day;
  return (
    <section className="winner">
      <MiniCard card={card} fit want={960} />
      <div>
        <h2>{longDay(day.day)}’s winner</h2>
        <p className="winner-name">{card.name}</p>
        <p>{[card.author, card.made].filter(Boolean).join(', ')}</p>
        <p>Kept by {percent(day.share)} of {plural(day.plays, 'player')}.{card.finder && <> Found by <Player player={card.finder} />.</>}</p>
      </div>
    </section>
  );
}

function Archive({ days }: { days: CrownedDay[] }) {
  return (
    <section className="archive">
      <h2>Earlier winners</h2>
      <ul className="pockets">
        {days.map((day) => (
          <li key={day.day}><MiniCard card={day.card} /><Link to={`/daily/${day.day}`} className="fine">{shortDay(day.day)}</Link></li>
        ))}
      </ul>
    </section>
  );
}

export function DailyOn({ day, shareUrl }: { day: string; shareUrl: string | null }) {
  const { data, problem, retry } = useLoad(() => api.dailyOn(day), [day]);
  useTitle(data ? `The Daily Five, ${longDay(data.day)}` : 'The Daily Five');
  return (
    <main className="page daily">
      {problem ? <Problem message={problem} onRetry={retry} /> : data ? <Results result={data} shareUrl={shareUrl} /> : <Waiting />}
      <p><Link to="/daily">Today’s five</Link></p>
    </main>
  );
}

/** 🟩 with the crowd, 🟧 against it, ⬜ first to say. */
export function shareText(result: DailyResult): string {
  const duels = result.mine?.duels ?? [];
  const known = duels.filter((duel) => duel.agree !== null);
  const squares = duels.map((duel) => (duel.agree === null ? '⬜' : duel.agree >= 0.5 ? '🟩' : '🟧')).join('');
  const agreed = known.filter((duel) => duel.agree! >= 0.5).length;
  const score = known.length > 0 ? ` ${agreed} of ${known.length} with the crowd` : '';
  return `Rares · Daily Five · ${shortDay(result.day)}\n${squares}${score}`;
}

function Results({ result, closes, shareUrl }: { result: DailyResult; closes?: string; shareUrl: string | null }) {
  const { mine } = result;
  const [shared, setShared] = useState(false);
  const known = mine?.duels.filter((duel) => duel.agree !== null) ?? [];
  const agreed = known.filter((duel) => duel.agree! >= 0.5).length;
  const send = async () => {
    if ((await share(shareText(result), shareUrl && `${shareUrl}/daily`)) !== 'copied') return;
    setShared(true);
    setTimeout(() => setShared(false), 2_500);
  };
  const ranked = result.cards.toSorted((a, b) => b.keeps - a.keeps || Number(b.card.id === mine?.kept) - Number(a.card.id === mine?.kept));
  return (
    <section className="results">
      <header>
        <h1>{result.closed ? longDay(result.day) : 'The Daily Five so far'}</h1>
        <p>
          {plural(result.plays, 'player')} {result.plays === 1 ? 'has' : 'have'} chosen{result.closed ? '' : ' so far'}.
          {closes && ` Results close in ${closes}.`}
        </p>
      </header>
      {mine && (
        <div className="scorecard">
          <div className="squares" aria-hidden="true">
            {mine.duels.map((duel, index) => <i key={index} data-agree={duel.agree === null ? 'none' : duel.agree >= 0.5 ? 'yes' : 'no'} />)}
          </div>
          <p>
            {known.length === 0
              ? 'You’re the first to play today. Come back later to see who agrees.'
              : agreed === known.length ? `You went with the crowd on every choice.`
              : agreed === 0 ? 'You went against the crowd every single time.'
              : `You went with the crowd on ${agreed} of ${known.length} choices.`}
            {result.streak > 1 && ` ${result.streak} days in a row.`}
          </p>
          <button type="button" className="button" onClick={send}>{shared ? 'Copied' : 'Share'}</button>
        </div>
      )}
      <ol className="standings">
        {ranked.map(({ card, share: part, keeps }) => (
          <li key={card.id} data-mine={card.id === mine?.kept || undefined} data-winner={card.id === result.winner || undefined}>
            <MiniCard card={card} />
            <div>
              <h3>{card.name}</h3>
              <p>{[card.author, card.made].filter(Boolean).join(', ')}</p>
              <div className="bar"><i style={{ width: percent(part) }} /><span>{percent(part)}</span></div>
              <p className="fine">
                {card.id === mine?.kept ? 'You kept this one' : plural(keeps, 'keep')}
                {card.id === result.winner && ', winner'}
                {!result.closed && card.id === mine?.kept && keeps === 0 && '. Votes for your own find don’t count'}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

