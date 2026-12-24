import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { HOST_LIMITS, PACK_SIZE, REACTIONS, type Reaction, imageUrl } from '../../shared/rules.ts';
import type { Card, Config, HostDesk } from '../../shared/types.ts';
import { type DeskDraft, api } from '../api.ts';
import { Icons, Suit } from '../art/Marks.tsx';
import { Link, Problem, Waiting } from '../components/Bits.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { PostDialog } from '../components/Post.tsx';
import { count, longDay, percent, plural } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { messageOf } from '../store.ts';
import { invitation, list } from '../words.ts';

/** Where somebody with a day of their own gets it ready. The link in their hands is all the account there is. */
export function HostPage({ token, config }: { token: string; config: Config }) {
  useTitle('Your day');
  const { data, problem, retry } = useLoad(() => api.hostDesk(token), [token]);
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  return data.state === 'open' ? <Preparing token={token} desk={data} config={config} /> : <Begun desk={data} config={config} />;
}

const KINDS = REACTIONS.map((kind) => kind.id);
/** One place on the table. Which kind it holds never changes, only where it lies. */
interface Slot {
  kind: Reaction;
  card: Card | null;
  story: string;
  alt: string;
}
interface Words {
  name: string;
  about: string;
  url: string;
  hint: string;
}

const slotsOf = (desk: HostDesk): Slot[] => {
  const filled = desk.picks.map(({ kind, card, story, alt }): Slot => ({ kind, card, story, alt }));
  const empty = KINDS.filter((kind) => !filled.some((slot) => slot.kind === kind)).map((kind): Slot => ({ kind, card: null, story: '', alt: '' }));
  return [...filled, ...empty];
};

/** The five on their way, saved whenever the host stops typing. */
function Preparing({ token, desk, config }: { token: string; desk: HostDesk; config: Config }) {
  const [words, setWords] = useState<Words>({ name: desk.name, about: desk.about, url: desk.url, hint: desk.hint });
  const [slots, setSlots] = useState(() => slotsOf(desk));
  const [kept, setKept] = useState(desk.kept);
  const [choosing, setChoosing] = useState<Reaction | null>(null);
  const [posting, setPosting] = useState(false);
  const saving = useSaving(token, {
    ...words, kept, picks: slots.flatMap(({ card, kind, story, alt }) => (card ? [{ id: card.id, kind, story, alt }] : [])),
  });

  const change = (kind: Reaction, next: Partial<Slot>) => setSlots((before) => before.map((slot) => (slot.kind === kind ? { ...slot, ...next } : slot)));
  const move = (index: number, by: number) => setSlots((before) => {
    const next = [...before];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    return next;
  });
  const filled = slots.filter((slot) => slot.card);
  const missing = [
    ...(words.name.trim() ? [] : ['your name']),
    ...slots.filter((slot) => !slot.card).map((slot) => `a ${slot.kind} picture`),
    ...(filled.some((slot) => slot.card!.id === kept) ? [] : ['the one you keep']),
  ];
  const untold = filled.filter((slot) => !slot.story.trim()).length;
  const link = config.shareUrl && `${config.shareUrl}/day/${desk.day}`;
  return (
    <main className="page host-desk">
      <header>
        <h1>{longDay(desk.day)} is your day</h1>
        <p>Everybody who plays that day gets five pictures from you. They keep one, guess which one you kept, and then read what you have to say about them.</p>
      </header>

      <p className="host-state" role="status" data-ready={missing.length === 0 || undefined}>
        {missing.length === 0 ? (untold > 0 ? `Ready to go. ${plural(untold, 'picture has', 'pictures have')} no story yet.` : 'Ready to go. You can change things until the day begins.') : `Still missing: ${list(missing, 8)}.`}
        <span>{saving.problem ?? (saving.busy ? 'Saving…' : 'Saved')}</span>
      </p>

      <section className="host-you">
        <h2>You</h2>
        <p className="host-headline">“{invitation({ kind: 'guest', name: words.name.trim() || 'Somebody', about: '', hint: '', url: null }, null)}”</p>
        <Text label="Your name" value={words.name} limit={HOST_LIMITS.name} onChange={(name) => setWords({ ...words, name })} />
        <Text label="One line about you" value={words.about} limit={HOST_LIMITS.about} onChange={(about) => setWords({ ...words, about })} />
        <Text label="A hint for people who’ve never met you" note="They see it while they’re guessing." value={words.hint} limit={HOST_LIMITS.hint} onChange={(hint) => setWords({ ...words, hint })} />
        <Text label="Your site, if you like" type="url" placeholder="https://" value={words.url} limit={HOST_LIMITS.url} onChange={(url) => setWords({ ...words, url })} />
      </section>

      <section>
        <h2>Your five</h2>
        <p>One of each kind, so that friends end up keeping different ones. Tell people something they couldn’t have known from looking.</p>
        <ol className="host-slots">
          {slots.map((slot, index) => (
            <li key={slot.kind}>
              <header>
                <b className="number">{index + 1}</b>
                <span className="kind" data-suit={slot.kind}><Suit id={slot.kind} size={16} /> The {slot.kind} one</span>
                <button type="button" className="icon-button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move the ${slot.kind} one up`}><Icons.Up /></button>
                <button type="button" className="icon-button" onClick={() => move(index, 1)} disabled={index === slots.length - 1} aria-label={`Move the ${slot.kind} one down`}><Icons.Down /></button>
              </header>
              {slot.card ? (
                <div className="host-slot">
                  <figure>
                    <img src={imageUrl(slot.card, 960)} alt="" loading="lazy" />
                    <figcaption><strong>{slot.card.name}</strong> {slot.card.author}, {slot.card.license}. <a href={slot.card.page} target="_blank" rel="noreferrer">See it on Commons</a></figcaption>
                  </figure>
                  <div className="host-words">
                    <Text long label="What’s the story?" value={slot.story} limit={HOST_LIMITS.story} onChange={(story) => change(slot.kind, { story })} />
                    <Text label="What’s in the picture?" note="For people who hear the page instead of seeing it. Don’t give the story away." value={slot.alt} limit={HOST_LIMITS.alt} onChange={(alt) => change(slot.kind, { alt })} />
                    <div className="buttons">
                      <label className="host-keep"><input type="radio" name="kept" checked={kept === slot.card.id} onChange={() => setKept(slot.card!.id)} /> I keep this one</label>
                      <button type="button" className="quiet" onClick={() => setChoosing(slot.kind)}>Different picture</button>
                    </div>
                  </div>
                </div>
              ) : <button type="button" className="host-empty" onClick={() => setChoosing(slot.kind)}><Icons.Plus size={26} /> Find a {slot.kind} picture</button>}
            </li>
          ))}
        </ol>
      </section>

      {filled.length === PACK_SIZE && (
        <section>
          <h2>Bring your own crowd</h2>
          <p>On the day, post the five with a link, and let people call out a number.{link && ` The link is ${link}`}</p>
          <div className="buttons"><button type="button" className="button" onClick={() => setPosting(true)}><Icons.Picture size={18} /> Get the picture to post</button></div>
        </section>
      )}

      {choosing && (
        <Choose
          token={token} kind={choosing} taken={filled.map((slot) => slot.card!.id)} onClose={() => setChoosing(null)}
          onChoose={(card) => {
            const before = slots.find((slot) => slot.kind === choosing)!.card;
            // What was written belongs to the picture it was written about.
            change(choosing, { card, story: '', alt: '' });
            if (before && kept === before.id) setKept(null);
            setChoosing(null);
          }}
        />
      )}
      {posting && <PostDialog drawing={{ cards: slots.map((slot) => slot.card!), who: words.name.trim() || 'I' }} link={link || null} onClose={() => setPosting(false)} />}
    </main>
  );
}

/** Sends the draft a moment after it stopped changing, one at a time, and warns whoever leaves too early. */
function useSaving(token: string, draft: DeskDraft): { busy: boolean; problem: string | null } {
  const text = JSON.stringify(draft);
  const [saved, setSaved] = useState(text);
  const [problem, setProblem] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const busy = text !== saved;
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(() => api.saveDesk(token, draft)).then(
        () => { setSaved(text); setProblem(null); },
        (error: unknown) => setProblem(messageOf(error)),
      );
    }, 700);
    return () => clearTimeout(timer);
  }, [text, busy]);
  useEffect(() => {
    if (!busy) return;
    const wait = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', wait);
    return () => removeEventListener('beforeunload', wait);
  }, [busy]);
  return { busy, problem };
}

function Text({ label, note, value, limit, onChange, long = false, type = 'text', placeholder }: {
  label: string;
  note?: string;
  value: string;
  limit: number;
  onChange: (value: string) => void;
  long?: boolean;
  type?: 'text' | 'url';
  placeholder?: string;
}) {
  const id = useId();
  const shared = { id, value, maxLength: limit, 'aria-describedby': note && `${id}n` };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {note && <p className="fine" id={`${id}n`}>{note}</p>}
      {long ? <textarea {...shared} rows={5} onChange={(event) => onChange(event.target.value)} /> : <input {...shared} type={type} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />}
      {value.length > limit * 0.8 && <p className="fine">{plural(limit - value.length, 'character')} left</p>}
    </div>
  );
}

/** Any free picture on Commons will do, or one that players have dug up. */
function Choose({ token, kind, taken, onChoose, onClose }: { token: string; kind: Reaction; taken: number[]; onChoose: (card: Card) => void; onClose: () => void }) {
  const [file, setFile] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { data: shelf } = useLoad(() => api.shelf(token, kind), [kind]);
  const id = useId();
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      onChoose(await api.bringIn(token, file));
    } catch (error) {
      setProblem(messageOf(error));
      setBusy(false);
    }
  };
  const found = (shelf ?? []).filter((card) => !taken.includes(card.id));
  return (
    <Dialog title={`A ${kind} picture`} onClose={onClose} wide>
      <form className="form" onSubmit={add}>
        <div className="field field-row">
          <label htmlFor={id}>Paste a link from Wikimedia Commons</label>
          <input id={id} value={file} onChange={(event) => setFile(event.target.value)} placeholder="https://commons.wikimedia.org/wiki/File:…" autoComplete="off" required />
          <button type="submit" className="button" disabled={busy}>{busy ? 'Looking…' : 'Use it'}</button>
        </div>
        {problem && <p role="alert">{problem}</p>}
        <p className="fine"><a href={`https://commons.wikimedia.org/wiki/Special:MediaSearch?type=image&search=${kind}`} target="_blank" rel="noreferrer">Search Commons</a> for photographs, paintings, posters, anything that’s a picture.</p>
      </form>
      {found.length > 0 && (
        <div className="field">
          <strong>Or take one that players have dug up</strong>
          <ul className="shelf">{found.map((card) => <li key={card.id}><button type="button" onClick={() => onChoose(card)} aria-label={`Use “${card.name}”`}><img src={imageUrl(card, 330)} alt="" loading="lazy" /></button></li>)}</ul>
        </div>
      )}
    </Dialog>
  );
}

/** Nothing left to change. Now it's about how it's going. */
function Begun({ desk, config }: { desk: HostDesk; config: Config }) {
  const [posting, setPosting] = useState(false);
  const { result, state, day } = desk;
  if (state === 'missed') {
    return (
      <main className="page host-desk">
        <header><h1>Your day went by</h1><p>The five for {longDay(day)} weren’t finished when it began, so people got another five. Ask whoever gave you the link for a new day.</p></header>
      </main>
    );
  }
  const link = config.shareUrl && `${config.shareUrl}/day/${day}`;
  return (
    <main className="page host-desk">
      <header>
        <h1>{state === 'today' ? 'Today is your day' : `That was ${longDay(day)}`}</h1>
        <p>{state === 'today' ? 'Your five are on every table. Now bring in the people who think they know you.' : 'Your five can still be played, and the link keeps working.'}</p>
      </header>
      {result && (
        <dl className="numbers">
          <div><dt>{state === 'today' ? 'Have kept one so far' : 'Kept one'}</dt><dd>{count(result.plays)}</dd></div>
          <div><dt>Guessed yours</dt><dd>{count(result.guessed)}</dd></div>
          <div><dt>Were right</dt><dd>{result.guessed > 0 ? percent(result.right / result.guessed) : '–'}</dd></div>
        </dl>
      )}
      <div className="buttons">
        <button type="button" className="button button-big" onClick={() => setPosting(true)}><Icons.Picture size={20} /> Post the five</button>
        <Link to={`/day/${day}`} className="button">See your five</Link>
      </div>
      {posting && <PostDialog drawing={{ cards: desk.picks.map((pick) => pick.card), who: desk.name }} link={link || null} onClose={() => setPosting(false)} />}
    </main>
  );
}
