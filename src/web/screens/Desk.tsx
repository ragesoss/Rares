import { type CSSProperties, type FormEvent, useId, useState } from 'react';
import { HOST_LIMITS, imageUrl } from '../../shared/rules.ts';
import type { Booking, Config, Numbers } from '../../shared/types.ts';
import { type ReviewItem, api } from '../api.ts';
import { ago, copyText, count, longDay, percent, plural, shortDay } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { messageOf, toast } from '../store.ts';

interface Everything {
  numbers: Numbers;
  bookings: Booking[];
  reports: ReviewItem[];
}

/** For whoever runs this copy of the game: is it working, who hosts next, and what has been reported. */
export function Desk({ config }: { config: Config }) {
  useTitle('The desk');
  const [admin, setAdmin] = useState('');
  const [all, setAll] = useState<Everything | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const open = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const [numbers, bookings, reports] = await Promise.all([api.numbers(admin), api.bookings(admin), api.reviewQueue(admin)]);
      setAll({ numbers, bookings, reports });
      setProblem(null);
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  /** Do something, and put what comes back on the desk. */
  const act = async (work: () => Promise<Partial<Everything>>) => {
    try {
      const next = await work();
      setAll((before) => before && { ...before, ...next });
      setProblem(null);
      return true;
    } catch (error) {
      setProblem(messageOf(error));
      return false;
    }
  };
  if (!all) {
    return (
      <main className="page desk">
        <h1>The desk</h1>
        {problem && <p role="alert">{problem}</p>}
        <form className="form desk-door" onSubmit={open}>
          <div className="field field-row">
            <label htmlFor={id}>Admin token</label>
            <input id={id} type="password" value={admin} onChange={(event) => setAdmin(event.target.value)} autoComplete="current-password" required />
            <button type="submit" className="button">Open</button>
          </div>
        </form>
      </main>
    );
  }
  return (
    <main className="page desk">
      <header><h1>No. {count(all.numbers.number)} is out</h1></header>
      {problem && <p role="alert" className="demo-note">{problem}</p>}
      <Working numbers={all.numbers} />
      <Hosts
        bookings={all.bookings} house={all.numbers.house} shareUrl={config.shareUrl}
        onBook={(day, name) => act(async () => ({ bookings: await api.book(admin, day, name) }))}
        onUnbook={(day) => void act(async () => ({ bookings: await api.unbook(admin, day) }))}
      />
      <Reports items={all.reports} onVerdict={(card, verdict) => void act(async () => ({ reports: await api.review(admin, card, verdict) }))} />
    </main>
  );
}

// ── Is it working? ──────────────────────────────────────────────────────────

function Working({ numbers }: { numbers: Numbers }) {
  const { days, regulars, groups } = numbers;
  const most = Math.max(1, ...days.map((day) => day.plays));
  return (
    <>
      <section>
        <h2>Do people come back?</h2>
        <dl className="desk-figures">
          <Figure name="Groups still playing in their second week" value={groups.secondWeek.of > 0 ? percent(groups.secondWeek.still / groups.secondWeek.of) : '–'}>
            {groups.secondWeek.of > 0
              ? `${count(groups.secondWeek.still)} of ${plural(groups.secondWeek.of, 'group')} that are two weeks old. It counts when two or more people play on the same day, on at least two days of that week.`
              : 'No group is two weeks old yet.'}
          </Figure>
          <Figure name="Groups that grew out of another" value={count(groups.grown)}>
            {`Out of ${plural(groups.list.length, 'group')}: started by somebody who first came to play in someone else’s.`}
          </Figure>
          <Figure name="Players still here after a week" value={regulars.of > 0 ? percent(regulars.still / regulars.of) : '–'}>
            {regulars.of > 0 ? `${count(regulars.still)} of ${count(regulars.of)} who started a week ago or longer have played in the last seven days.` : 'Nobody started a week ago yet.'}
          </Figure>
        </dl>
      </section>

      <section>
        <h2>The last two weeks</h2>
        <p className="key"><span data-part="back">played the day before, too</span><span data-part="other">didn’t</span></p>
        <table className="desk-days">
          <thead><tr><th scope="col">Day</th><th scope="col">Players</th><th scope="col" className="sr-only">How many</th><th scope="col">Guesses</th></tr></thead>
          <tbody>
            {days.toReversed().map(({ day, plays, back, guesses }) => (
              <tr key={day} title={`${longDay(day)}: ${plural(plays, 'player')}, ${count(back)} of them there the day before`}>
                <th scope="row">{shortDay(day)}</th>
                <td>
                  <span className="desk-bar" aria-hidden="true" style={{ '--back': back / most, '--other': (plays - back) / most } as CSSProperties}>
                    {back > 0 && <i data-part="back" />}{plays > back && <i data-part="other" />}
                  </span>
                </td>
                <td>{count(plays)}<span className="sr-only">, {count(back)} of them there the day before</span></td>
                <td>{count(guesses)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Groups</h2>
        {groups.list.length === 0 ? <p>Nobody has started one yet.</p> : (
          <>
            <p>How many people played on each of a group’s first fourteen days. The stronger the color, the more of the group. Groups have numbers here, because their names are their own business.</p>
            <div className="desk-scroll" tabIndex={0} role="group" aria-label="Groups, day by day">
              <table className="desk-groups">
                <thead><tr><th scope="col">Group</th><th scope="col">Since</th><th scope="col">People</th>{Array.from({ length: 14 }, (_, day) => <th key={day} scope="col">{day + 1}</th>)}</tr></thead>
                <tbody>
                  {groups.list.map((group) => (
                    <tr key={group.id}>
                      <th scope="row">{count(group.id)}{group.grewFrom !== null && <small> from {count(group.grewFrom)}</small>}</th>
                      <td>{shortDay(group.made)}</td>
                      <td>{count(group.people)}</td>
                      {Array.from({ length: 14 }, (_, day) => {
                        const played = group.days[day];
                        // Somebody may have left since, so more can have played than there are people now.
                        const step = !played ? 0 : Math.min(4, Math.ceil((played / Math.max(group.people, played)) * 4));
                        return <td key={day} data-step={played === undefined ? undefined : step} title={played === undefined ? undefined : `Day ${day + 1}: ${count(played)} played`}>{played === undefined ? '' : count(played)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}

const Figure = ({ name, value, children }: { name: string; value: string; children: string }) => (
  <div><dt>{name}</dt><dd><strong>{value}</strong>{children}</dd></div>
);

// ── Who hosts next? ─────────────────────────────────────────────────────────

const PLANS: Record<Booking['plan'], string> = { guest: 'Guest', house: 'House five', crowd: 'What players dug up' };

function Hosts({ bookings, house, shareUrl, onBook, onUnbook }: {
  bookings: Booking[];
  house: number;
  shareUrl: string | null;
  onBook: (day: string, name: string) => Promise<boolean>;
  onUnbook: (day: string) => void;
}) {
  const free = bookings.filter((booking) => !booking.guest);
  const [day, setDay] = useState(free[0]?.day ?? '');
  const [name, setName] = useState('');
  const [taking, setTaking] = useState<string | null>(null);
  const id = useId();
  const book = async (event: FormEvent) => {
    event.preventDefault();
    if (!(await onBook(day, name))) return;
    setName('');
    setDay(free.find((booking) => booking.day > day)?.day ?? free[0]?.day ?? '');
  };
  const copy = async (token: string) => toast((await copyText(`${shareUrl}/host/${token}`)) ? 'Copied. Whoever has this link can change that day.' : 'Your browser wouldn’t let us copy that.');
  return (
    <section>
      <h2>Hosts</h2>
      <p>Give somebody a day, and send them the link you get. {house > 0 ? `Days without a guest get one of the ${plural(house, 'house five')} in reserve.` : 'There’s no house five left, so days without a guest are made from what players dug up.'}</p>
      <form className="form desk-book" onSubmit={book}>
        <div className="field"><label htmlFor={`${id}d`}>Day</label>
          <span className="select"><select id={`${id}d`} value={day} onChange={(event) => setDay(event.target.value)}>{free.map((booking) => <option key={booking.day} value={booking.day}>{longDay(booking.day)}</option>)}</select></span>
        </div>
        <div className="field"><label htmlFor={`${id}n`}>Name</label><input id={`${id}n`} value={name} onChange={(event) => setName(event.target.value)} maxLength={HOST_LIMITS.name} required autoComplete="off" /></div>
        <button type="submit" className="button" disabled={!day}>Give them the day</button>
      </form>
      <table className="desk-calendar">
        <thead><tr><th scope="col">Day</th><th scope="col">Who</th><th scope="col">How far</th><td /></tr></thead>
        <tbody>
          {bookings.map(({ day: on, guest, plan }) => (
            <tr key={on} data-plan={plan}>
              <th scope="row">{shortDay(on)}</th>
              <td>{guest ? guest.name || 'No name yet' : PLANS[plan]}</td>
              <td>{guest && (guest.ready ? `Ready, ${count(guest.stories)} of 5 stories` : `${count(guest.pictures)} of 5 pictures`)}</td>
              <td>
                {guest && (
                  <div className="buttons">
                    <button type="button" className="quiet" onClick={() => void copy(guest.token)}>Copy their link</button>
                    {taking === on
                      ? <button type="button" className="button button-danger" onClick={() => { setTaking(null); onUnbook(on); }}>Yes, take it back</button>
                      : <button type="button" className="quiet" onClick={() => setTaking(on)}>Take it back</button>}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// ── What has been reported? ─────────────────────────────────────────────────

const REASONS: Record<string, string> = { sensitive: 'upsetting', person: 'privacy', scan: 'a document' };

function Reports({ items, onVerdict }: { items: ReviewItem[]; onVerdict: (card: number, verdict: 'restore' | 'remove') => void }) {
  return (
    <section>
      <h2>Reported pictures</h2>
      {items.length === 0 ? <p>Nothing waiting.</p> : (
        <ul className="desk-reports">
          {items.map(({ card, reasons, at }) => (
            <li key={card.id}>
              <img src={imageUrl(card, 500)} alt={card.name} loading="lazy" />
              <div>
                <h3>{card.name}</h3>
                <p>Reported as {reasons.map((reason) => REASONS[reason] ?? reason).join(', ')}, {ago(at)}. <a href={card.page} target="_blank" rel="noreferrer">See it on Commons</a></p>
                <div className="buttons">
                  <button type="button" className="button" onClick={() => onVerdict(card.id, 'restore')}>Put it back</button>
                  <button type="button" className="button button-danger" onClick={() => onVerdict(card.id, 'remove')}>Keep it out</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
