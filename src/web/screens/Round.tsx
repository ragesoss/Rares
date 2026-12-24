import { useReducedMotion } from 'motion/react';
import { type Ref, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { Config, GroupSummary, Me, Mind, Round, RoundCard } from '../../shared/types.ts';
import { ApiError, api } from '../api.ts';
import { Icons } from '../art/Marks.tsx';
import { Link, Problem, Waiting } from '../components/Bits.tsx';
import { Board, type Token } from '../components/Board.tsx';
import { playWidth } from '../components/Card.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Crew, Disc, lettersFor } from '../components/Faces.tsx';
import { PostDialog } from '../components/Post.tsx';
import { Report } from '../components/Report.tsx';
import { StartGroup } from '../components/StartGroup.tsx';
import { Viewer } from '../components/Viewer.tsx';
import { count, longDay, plural } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { send } from '../share.ts';
import { sound } from '../sound.ts';
import { complain, loadHello, messageOf, toast } from '../store.ts';
import { explanation, headline, inside, invitation, lastTime, list, note, outcome, question, record, scoreOf, verdictOn } from '../words.ts';
import { Answers } from './Answers.tsx';
import { NewsButton } from './News.tsx';

/** What was on the screen last, so that coming back doesn't start with an empty table. */
const remembered = new Map<string, Round>();
/** Guesses that haven't been handed in yet, by round and person. */
const drafts = new Map<string, ReadonlyMap<string, Guess>>();
type Guess = number | 'pass';

const LOOK_AGAIN = 20_000;

/** Five pictures: today's, an older day's, or a pack that somebody passed on. */
export function RoundScreen({ id, me, config }: { id: string; me: Me; config: Config }) {
  const [round, setRound] = useState<Round | null>(() => {
    const known = remembered.get(id);
    return known && (known.closesAt === null || known.closesAt > Date.now()) ? known : null;
  });
  const [problem, setProblem] = useState<string | null>(null);
  const loadedAt = useRef(0);

  const take = useCallback((next: Round) => {
    loadedAt.current = Date.now();
    remembered.set(id, next);
    setProblem(null);
    setRound(next);
  }, [id]);
  const load = useCallback(async () => {
    try {
      take(await api.round(id));
    } catch (error) {
      setProblem(messageOf(error));
      if (error instanceof ApiError && error.status === 401) await loadHello();
    }
  }, [id, take]);
  useEffect(() => void load(), [load, me.id]);

  // Friends turn up while somebody is looking, and so does the end of the day.
  const waiting = round?.answers ? scoreOf(round.minds).waiting.length > 0 : false;
  const closesAt = round?.closesAt ?? null;
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      const since = Date.now() - loadedAt.current;
      if ((closesAt !== null && Date.now() >= closesAt && since > 5_000) || (waiting && since > LOOK_AGAIN - 1_000)) void load();
    };
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > 10_000 && round?.mine) void load();
    };
    const timer = setInterval(look, 5_000);
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [load, waiting, closesAt, round?.mine]);

  useTitle(round && round.number !== null && id !== 'today' ? `No. ${count(round.number)}` : round?.from ? `${round.from.name} kept one` : 'Rares');

  if (!round) return <main className="page">{problem ? <Problem message={problem} onRetry={() => void load()} /> : <Waiting label="Dealing" />}</main>;
  // A new day is a new round, with nothing left over from the one before.
  return <Playing key={round.id} at={id} round={round} me={me} config={config} onChange={take} onStale={load} />;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function Playing({ at, round, me, config, onChange, onStale }: {
  /** What the address calls it. That can be a friend's link, and then the server remembers whose. */
  at: string;
  round: Round;
  me: Me;
  config: Config;
  onChange: (round: Round) => void;
  onStale: () => Promise<void>;
}) {
  const { cards, minds, answers, host, from } = round;
  const calm = useReducedMotion() ?? false;
  const over = round.day !== null && round.closesAt === null;
  const [viewing, setViewing] = useState<number | null>(null);
  const [reporting, setReporting] = useState<RoundCard | null>(null);
  const [keeping, setKeeping] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const since = useRef(performance.now());
  const mine = round.mine ?? keeping;

  // ── Guessing ──
  const [placed, setPlaced] = useState<ReadonlyMap<string, Guess>>(() => drafts.get(round.id) ?? new Map());
  const [asking, setAsking] = useState<string | null>(null);
  /** Somebody who came later is only asked about when the player feels like it. */
  const [more, setMore] = useState(false);
  const open = minds.filter((mind) => mind.guess === null);
  const guessing = round.mine !== null && open.length > 0 && (answers === null || more);
  const current = guessing ? (open.find((mind) => mind.id === asking) ?? open.find((mind) => !placed.has(mind.id)) ?? null) : null;
  const letters = useMemo(() => lettersFor(minds.filter((mind) => mind.kind === 'friend')), [minds]);
  const draft = (next: ReadonlyMap<string, Guess>) => {
    drafts.set(round.id, next);
    setPlaced(next);
  };
  const place = (guess: Guess) => {
    if (!current || busy) return;
    if (guess !== 'pass') sound.drop();
    draft(new Map(placed).set(current.id, guess));
    setAsking(null);
  };

  // ── Finding out ──
  /** Answers come out one at a time, and these are the ones that have. */
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [latest, setLatest] = useState<string | null>(null);
  const fresh = answers ? minds.filter((mind) => mind.news) : [];
  const next = fresh.find((mind) => !out.has(mind.id));
  const [settled, setSettled] = useState(answers !== null && fresh.length === 0);
  const pace = calm ? 0 : Math.min(1_500, Math.max(420, 6_000 / Math.max(1, fresh.length)));
  useEffect(() => {
    if (!answers || guessing) return;
    if (next) {
      const timer = setTimeout(() => {
        setOut((before) => new Set(before).add(next.id));
        setLatest(next.id);
        const verdict = verdictOn(next);
        if (verdict === 'right') sound.right();
        else if (verdict === 'wrong') sound.wrong();
        else sound.drop();
      }, latest === null ? Math.min(pace, 750) : pace);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => {
      setLatest(null);
      setSettled(true);
      if (fresh.length === 0) return;
      void api.told(fresh.map((mind) => [round.id, mind.id])).catch(() => {});
      onChange({ ...round, minds: minds.map((mind) => ({ ...mind, news: false })) });
    }, latest === null ? 0 : pace * 1.2);
    return () => clearTimeout(timer);
  }, [answers, guessing, next?.id, fresh.length]);
  const speaking = latest !== null ? minds.find((mind) => mind.id === latest) : undefined;

  // ── The two moves ──
  const keep = async (card: RoundCard) => {
    if (busy || round.mine !== null) return;
    setBusy(true);
    setViewing(null);
    setKeeping(card.id);
    sound.stamp();
    try {
      const body = { card: card.id, ms: Math.round(performance.now() - since.current), cards: cards.map((entry) => entry.id) };
      const [after] = await Promise.all([api.keep(at, body), pause(calm ? 0 : 900)]);
      onChange(after);
      void loadHello();
    } catch (error) {
      setKeeping(null);
      complain(error);
      if (error instanceof ApiError && error.status === 409) await onStale();
    }
    setBusy(false);
  };
  const askAgain = () => {
    setMore(true);
    scrollTo({ top: 0, behavior: calm ? 'instant' : 'smooth' });
  };
  const showMe = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const said = open.flatMap((mind): [string, number | null][] => {
        const guess = placed.get(mind.id);
        return guess === undefined ? [] : [[mind.id, guess === 'pass' ? null : guess]];
      });
      const after = await api.guess(at, said);
      drafts.delete(round.id);
      setPlaced(new Map());
      setMore(false);
      onChange(after);
    } catch (error) {
      complain(error);
    }
    setBusy(false);
  };

  // Large versions, once the small ones are here, so that a closer look doesn't start with a wait.
  useEffect(() => {
    if (round.mine !== null) return;
    const timer = setTimeout(() => cards.forEach((card) => void (new Image().src = imageUrl(card, playWidth()))), 1_200);
    return () => clearTimeout(timer);
  }, [cards]);

  const tap = (card: RoundCard, index: number) => {
    if (mine === null) setViewing(index);
    else if (current) place(card.id);
    else if (settled) document.getElementById(`story-${index + 1}`)?.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'start' });
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const card = cards[Number(event.key) - 1];
      if (!card || event.repeat || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) return;
      if (mine === null || current) tap(card, Number(event.key) - 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // The button somebody just pressed may be gone, and then Tab carries on from the question.
  const lead = useRef<HTMLHeadingElement>(null);
  const phase = mine === null ? 'choosing' : guessing ? 'guessing' : answers ? 'done' : 'waiting';
  useEffect(() => {
    if (phase !== 'choosing' && (document.activeElement === document.body || document.activeElement === null)) lead.current?.focus({ preventScroll: true });
  }, [phase, current?.id]);

  // ── Who lies where ──
  const you: Token[] = mine === null ? [] : [{ who: { id: 'me', name: 'You', colour: 0, kind: 'you' }, on: mine }];
  const tokens: Token[] = [...you, ...minds.flatMap((mind): Token[] => {
    const face = { who: mind, letters: letters.get(mind.id) };
    if (mind.guess === null) {
      const guess = guessing ? placed.get(mind.id) : undefined;
      return guess === undefined || guess === 'pass' || mind.id === current?.id ? [] : [{ ...face, on: guess, onLift: () => setAsking(mind.id) }];
    }
    const verdict = verdictOn(mind);
    const hidden = mind.news && !out.has(mind.id);
    if (verdict === 'waiting' || hidden) return mind.guess === 'pass' ? [] : [{ ...face, on: mind.guess, mark: hidden ? undefined : 'waiting' }];
    return [{ ...face, on: mind.kept!, mark: verdict === 'unsaid' ? undefined : verdict }];
  })];

  const label = (card: RoundCard, number: number) => {
    const about = `Picture ${number}${card.alt ? `: ${card.alt}` : ''}`;
    if (current) return `${inside(current)[0]!.toUpperCase()}${inside(current).slice(1)} kept this one. ${about}`;
    return mine === null ? `Look closer. ${about}` : about;
  };

  return (
    <main className="round" data-phase={phase}>
      <section className="round-stage" aria-label="Five pictures">
        <header className="round-lead" aria-live="polite">
          {round.news.length > 0 && !guessing && <NewsButton news={round.news} onSeen={() => onChange({ ...round, news: [] })} />}
          {phase === 'choosing' && (
            <>
              <h1>{invitation(host, from)}</h1>
              <p>
                {over ? `This was No. ${count(round.number!)}, on ${longDay(round.day!)}. ` : round.number !== null ? `No. ${count(round.number)}. ` : ''}
                First, keep the one you like best.
              </p>
              {round.ready.length > 0 ? (
                <p className="ready"><Crew people={round.ready} size={26} /> {list(round.ready.map((face) => face.name))} kept theirs.</p>
              ) : round.lastTime ? (
                <p className="ready"><Link to={`/day/${round.lastTime.day}`}>{lastTime(round.lastTime)}</Link></p>
              ) : host?.kind === 'guest' && !from && host.about && <p className="ready">{host.name}: {host.about}</p>}
            </>
          )}
          {phase === 'waiting' && <h1 ref={lead} tabIndex={-1}>Good pick.</h1>}
          {phase === 'guessing' && (current ? (
            <Question key={current.id} mind={current} letters={letters.get(current.id)} hint={host?.hint ?? ''} over={over} heading={lead} />
          ) : (
            <><h1 ref={lead} tabIndex={-1}>That’s everybody. Sure?</h1><p>Tap a face to move it.</p></>
          ))}
          {phase === 'done' && (speaking ? (
            <div className="speaking">
              <Disc who={speaking} letters={letters.get(speaking.id)} size={54} />
              <h1>{outcome(round, speaking)}</h1>
            </div>
          ) : settled ? (
            <div>
              <h1 ref={lead} tabIndex={-1}>{headline(round)}</h1>
              <p>{explanation(round)}</p>
            </div>
          ) : <h1 ref={lead} tabIndex={-1}>Let’s see…</h1>)}
        </header>

        <Board
          cards={cards}
          label={label}
          onTap={tap}
          tokens={tokens}
          onBroken={(card) => void api.broken(card.id).then(({ pulled }) => {
            if (!pulled) return;
            toast('One of those pictures no longer exists, so the five have changed.');
            void onStale();
          }, () => {})}
        />

        <footer className="round-foot">
          {phase === 'choosing' && <p>Tap one for a closer look.</p>}
          {phase === 'guessing' && (
            <>
              {current ? <button type="button" className="button button-soft" onClick={() => place('pass')} disabled={busy}>No idea</button> : <span />}
              {current && open.length > 1 && <span className="count">{plural(open.filter((mind) => !placed.has(mind.id)).length, 'more', 'more')} to go</span>}
              {!current ? (
                <button type="button" className="button button-big" onClick={() => void showMe()} disabled={busy} autoFocus>Show me</button>
              ) : placed.size > 0 && open.length > 5 && (
                <button type="button" className="quiet" onClick={() => void showMe()} disabled={busy}>That’s enough, show me</button>
              )}
            </>
          )}
          {phase === 'done' && settled && !speaking && <Pass round={round} me={me} config={config} late={open.filter((mind) => mind.kind === 'friend' && mind.chosen)} onAsk={askAgain} />}
        </footer>
      </section>

      {answers && settled && (
        <Answers round={round} answers={answers} letters={letters} me={me} config={config} asking={guessing} onAsk={askAgain} onReport={setReporting} />
      )}

      {viewing !== null && (
        <Viewer cards={cards} start={viewing} onKeep={(card) => void keep(card)} onReport={(card) => { setViewing(null); setReporting(card); }} onClose={() => setViewing(null)} />
      )}
      {reporting && (
        <Report cards={[reporting]} onClose={() => setReporting(null)} onDone={(pulled) => {
          setReporting(null);
          if (pulled) void onStale();
        }} />
      )}
    </main>
  );
}

/** Who it's about now, and everything there is to go on. */
function Question({ mind, letters, hint, over, heading }: { mind: Mind; letters?: string; hint: string; over: boolean; heading: Ref<HTMLHeadingElement> }) {
  const known = record(mind);
  return (
    <div className="question-bar">
      <Disc who={mind} letters={letters} size={58} />
      <div>
        <h1 ref={heading} tabIndex={-1}>{question(mind, over)}</h1>
        {mind.kind === 'host' && hint ? <p>“{hint}”</p>
          : !mind.chosen && mind.kind === 'friend' ? <p>They haven’t looked yet, so you’ll find out later.</p>
          : <p>{known || (mind.kind === 'friend' ? 'Tap a picture. You’ll get to know them.' : 'Tap a picture.')}</p>}
        {mind.lately.length > 0 && (
          <div className="lately">
            <span>{mind.kind === 'crowd' ? 'Past favorites' : 'Lately'}</span>
            <ul>
              {mind.lately.map(({ card, kind }) => (
                <li key={card.id} data-suit={kind ?? undefined}><img src={imageUrl(card, 250)} alt={kind ? `A ${kind} one` : 'A picture'} draggable={false} /></li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/** Done. Now for everybody else. */
function Pass({ round, me, config, late, onAsk }: {
  round: Round;
  me: Me;
  config: Config;
  /** Friends who turned up after the guessing. */
  late: Mind[];
  onAsk: () => void;
}) {
  const [groups, setGroups] = useState<GroupSummary[] | null>(me.groups > 0 ? null : []);
  const [open, setOpen] = useState<'post' | 'group' | 'chats' | null>(null);
  const waiting = scoreOf(round.minds).waiting.length;
  useEffect(() => {
    if (me.groups > 0) api.groups().then(setGroups, () => setGroups([]));
  }, [me.groups, waiting]);
  const { shareUrl } = config;
  const link = shareUrl && round.answers ? `${shareUrl}/guess/${round.answers.link}` : null;
  const tell = (group: GroupSummary) => send(note(round, group, me.id), shareUrl && `${shareUrl}/g/${group.code}`);
  // A group plays the day, so an old round or somebody's pack is nothing to report there.
  const chats = round.closesAt !== null ? (groups ?? []) : [];
  const first = late.length === 0 ? 'button button-big' : 'button button-soft';
  return (
    <>
      {late.length > 0 && <button type="button" className="button button-big" onClick={onAsk}>{late.length === 1 ? `Guess ${late[0]!.name}’s` : `Guess ${count(late.length)} more`}</button>}
      {groups === null ? <span /> : chats.length === 1 ? (
        <button type="button" className={first} onClick={() => void tell(chats[0]!)}><Icons.Send size={20} /> Tell the group</button>
      ) : chats.length > 1 ? (
        <button type="button" className={first} onClick={() => setOpen('chats')}><Icons.Send size={20} /> Tell a group</button>
      ) : late.length > 0 ? null : round.closesAt !== null ? (
        <button type="button" className="button button-big" onClick={() => setOpen('group')}><Icons.Friends size={20} /> Play with friends</button>
      ) : (
        <Link to="/" className="button button-big">Play today’s five</Link>
      )}
      {late.length === 0 && <button type="button" className="button button-soft" onClick={() => setOpen('post')}><Icons.Picture size={18} /> Post the five</button>}
      {open === 'post' && <PostDialog drawing={{ cards: round.answers?.cards.map(({ card }) => card) ?? round.cards, who: 'I' }} link={link} onClose={() => setOpen(null)} />}
      {open === 'group' && <StartGroup me={me} onClose={() => setOpen(null)} />}
      {open === 'chats' && <Chats groups={chats} me={me} onTell={(group) => void tell(group)} onClose={() => setOpen(null)} />}
    </>
  );
}

/** More than one chat to tell. Those with somebody missing need it most. */
function Chats({ groups, me, onTell, onClose }: { groups: GroupSummary[]; me: Me; onTell: (group: GroupSummary) => void; onClose: () => void }) {
  const missing = (group: GroupSummary) => group.people.filter((person) => !person.chosen && person.id !== me.id).length;
  return (
    <Dialog title="Tell which group?" onClose={onClose}>
      <ul className="chats">
        {groups.toSorted((a, b) => missing(b) - missing(a)).map((group) => (
          <li key={group.code}>
            <button type="button" onClick={() => onTell(group)}>
              <strong>{group.name}</strong>
              <span>{group.people.length === 1 ? 'Nobody here but you' : missing(group) === 0 ? 'Everybody has kept one' : `${plural(missing(group), 'person', 'people')} still missing`}</span>
              <Crew people={group.people} size={26} faded={(who) => !group.people.find((person) => person.id === who.id)?.chosen} />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
