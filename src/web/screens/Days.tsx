import { useEffect, useRef, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { PastDay } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Link, Problem, Waiting } from '../components/Bits.tsx';
import { count, longDay } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { messageOf } from '../store.ts';

/** Every five there has been. The ones you missed can still be played. */
export function Days() {
  useTitle('Earlier days');
  const [days, setDays] = useState<PastDay[] | null>(null);
  const [end, setEnd] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const load = async (before?: string) => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    try {
      const more = await api.pastDays(before);
      setDays((known) => [...(before ? (known ?? []) : []), ...more]);
      setEnd(more.length < 14);
    } catch (error) {
      setProblem(messageOf(error));
    }
    busy.current = false;
  };
  useEffect(() => void load(), []);
  return (
    <main className="page days">
      <header>
        <h1>Earlier days</h1>
        <p>Missed one? You can still keep a picture and have your guesses. It won’t count for your streak or for the votes.</p>
      </header>
      {days && (days.length === 0 ? <p>There aren’t any yet. This is where today’s five will be tomorrow.</p> : (
        <ol>
          {days.map((day) => (
            <li key={day.day}>
              <Link to={`/day/${day.day}`}>
                <span className="day-name"><strong>No. {count(day.number)}</strong><span>{longDay(day.day)}{day.host.kind === 'guest' && `, with ${day.host.name}`}</span></span>
                <span className="day-five">
                  {day.cards.map((card) => <img key={card.id} src={imageUrl(card, 250)} alt="" loading="lazy" data-mine={card.id === day.mine || undefined} draggable={false} />)}
                </span>
                <span className="day-state">{day.mine === null ? 'Play it' : 'You kept one'}</span>
              </Link>
            </li>
          ))}
        </ol>
      ))}
      {problem ? <Problem message={problem} onRetry={() => void load(days?.at(-1)?.day)} /> : !days ? <Waiting /> : !end && (
        <button type="button" className="button" onClick={() => void load(days.at(-1)?.day)}>Show more</button>
      )}
    </main>
  );
}
