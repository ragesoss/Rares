import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { type Guess, type Guesses, draftOf, setDraft } from '../drafts.ts';
import { count, longDay, plural } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { isHolding, onSamePage, pickUp } from '../router.ts';
import { send } from '../share.ts';
import { sound } from '../sound.ts';
import { complain, loadHello, messageOf, startAgain, toast } from '../store.ts';
import { explanation, headline, inside, invitation, lastTime, list, missingIn, note, object, outcome, question, record, scoreOf, standing, verdictOn } from '../words.ts';
import { Answers } from './Answers.tsx';
import { NewsButton } from './News.tsx';

/** What was on the screen last, so that coming back doesn't start with an empty table. */
const remembered = new Map<string, Round>();
const isOver = (round: Round) => round.closesAt === null || Date.now() >= round.closesAt;

const LOOK_AGAIN = 20_000;

/** Five pictures: today's, an older day's, or a pack that somebody passed on. */
export function RoundScreen({ id, me, config }: { id: string; me: Me; config: Config }) {
  const front = id === 'today';
  const place = `${me.id} ${id}`;
  const [round, setRound] = useState<Round | null>(() => {
    const known = remembered.get(place);
    return known && !(front && isOver(known)) ? known : null;
  });
  const [problem, setProblem] = useState<string | null>(null);
  const loadedAt = useRef(0);
  const turn = useRef(0);

  const take = useCallback((next: Round) => {
    // Answers can overtake each other, and an older one would bring back what has changed since.
    turn.current++;
    loadedAt.current = Date.now();
    remembered.set(place, next);
    setProblem(null);
    setRound(next);
  }, [place]);
  const load = useCallback(async (which = id) => {
    const mine = ++turn.current;
    try {
      const next = await api.round(which);
      if (mine === turn.current) take(next);
    } catch (error) {
      if (mine !== turn.current) return;
      setProblem(messageOf(error));
      if (error instanceof ApiError && error.status === 401) await startAgain();
    }
  }, [id, take]);
  useEffect(() => void load(), [load]);

  // Friends turn up while somebody is looking, and so does the end of the day. That interrupts nobody: whoever has
  // kept one gets to finish, and read, and moves on to the next five when they feel like it.
  const loadSame = (round: Round) => load(front && round.mine !== null && isOver(round) ? round.id : id);
  const waiting = round?.answers ? scoreOf(round.minds).waiting.length > 0 : false;
  useEffect(() => {
    if (!round) return;
    const canChange = round.mine === null || round.answers !== null;
    const isSeen = () => document.visibilityState === 'visible' && !document.querySelector('dialog[open]');
    const look = () => {
      const since = Date.now() - loadedAt.current;
      const ended = round.closesAt !== null && isOver(round);
      const isWaiting = waiting && !isOver(round);
      if (isSeen() && ((ended && canChange && since > 5_000) || (isWaiting && since > LOOK_AGAIN - 1_000))) void loadSame(round);
    };
    const back = () => {
      if (!isSeen() || Date.now() - loadedAt.current < 10_000) return;
      if (front && isOver(round) && canChange) void load();
      else if (round.mine !== null) void loadSame(round);
    };
    const timer = setInterval(look, 5_000);
    document.addEventListener('visibilitychange', back);
    // Everything that leads to today's five leads here, and here we are already.
    const stop = onSamePage(() => front && isOver(round) && void load());
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
      stop();
    };
  }, [round, load, waiting]);

  useTitle(round && round.number !== null && !front ? `No. ${count(round.number)}` : round?.from ? `${round.from.name} kept one` : 'Rare Commons');

  if (!round) return <main className="page">{problem ? <Problem message={problem} onRetry={() => void load()} /> : <Waiting label="Dealing" />}</main>;
  // A new day is a new round, with nothing left over from the one before.
  return <Playing key={round.id} at={front ? round.id : id} round={round} me={me} config={config} onChange={take} onStale={() => loadSame(round)} />;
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
  /** The one held close. Every time it's a new object, so that no closer look is mistaken for the one before. */
  const [viewing, setViewing] = useState<{ index: number; turn: number } | null>(null);
  const [reporting, setReporting] = useState<RoundCard | null>(null);
  const [keeping, setKeeping] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const since = useRef(performance.now());
  const mine = round.mine ?? keeping;
  const lead = useRef<HTMLElement>(null);

  // ── Guessing ──
  const draft = `${me.id} ${round.id}`;
  const [placed, setPlaced] = useState<Guesses>(() => draftOf(draft));
  const [asking, setAsking] = useState<string | null>(null);
  /** Somebody who came later is only asked about when the player feels like it. */
  const [more, setMore] = useState(false);
  /** A picture can have been pulled from play since, and then the question is open again. */
  const said = (mind: Mind): Guess | undefined => {
    const guess = placed.get(mind.id);
    return guess === 'pass' || cards.some((card) => card.id === guess) ? guess : undefined;
  };
  const open = minds.filter((mind) => mind.guess === null);
  const unsaid = open.filter((mind) => said(mind) === undefined);
  const passed = open.filter((mind) => said(mind) === 'pass');
  const guessing = round.mine !== null && open.length > 0 && (answers === null || more);
  const current = guessing ? (open.find((mind) => mind.id === asking) ?? unsaid[0] ?? null) : null;
  const letters = useMemo(() => lettersFor(minds.filter((mind) => mind.kind === 'friend')), [minds]);
  const write = (next: Guesses) => {
    setDraft(draft, next);
    setPlaced(next);
  };
  const place = (guess: Guess) => {
    if (!current || busy) return;
    if (guess !== 'pass') sound.drop();
    write(new Map(placed).set(current.id, guess));
    setAsking(null);
  };

  // ── Finding out ──
  /** Answers come out one at a time, and these are the ones that have. */
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [latest, setLatest] = useState<string | null>(null);
  const fresh = answers ? minds.filter((mind) => mind.news) : [];
  const isHidden = (mind: Mind) => mind.news && !out.has(mind.id);
  const next = fresh.find(isHidden);
  const speaking = minds.find((mind) => mind.id === latest);
  /** Once everything is on the table it stays there, also while somebody who came later has their moment. */
  const [opened, setOpened] = useState(answers !== null && fresh.length === 0);
  /** What the player knows. Whoever is about to be heard hasn't said a thing yet. */
  const shown: Round = next ? { ...round, minds: minds.map((mind) => (isHidden(mind) ? { ...mind, kept: null, chosen: false } : mind)) } : round;
  const pace = Math.min(1_500, Math.max(420, 6_000 / Math.max(1, fresh.length)));
  useEffect(() => {
    if (!answers || guessing || (opened && fresh.length === 0 && latest === null)) return;
    const timer = setTimeout(() => {
      if (next) {
        setOut((before) => new Set(before).add(next.id));
        setLatest(next.id);
        const verdict = verdictOn(next);
        if (verdict === 'right') sound.right();
        else if (verdict === 'wrong') sound.wrong();
        else sound.drop();
        // Somebody deep in the stories wouldn't notice what happens at the top.
        if (lead.current!.getBoundingClientRect().bottom < 0) toast(outcome(round, next));
        return;
      }
      setLatest(null);
      setOpened(true);
      if (fresh.length === 0) return;
      void api.told(fresh.map((mind) => [round.id, mind.id])).catch(() => {});
      onChange({ ...round, minds: minds.map((mind) => ({ ...mind, news: false })) });
    }, next ? (latest === null ? Math.min(pace, 750) : pace) : latest === null ? 0 : pace * 1.2);
    return () => clearTimeout(timer);
  }, [round, guessing, next?.id, latest, opened]);

  // ── A closer look ──
  // The back button puts a picture down again. When it's put down in some other way we go back ourselves, which takes
  // the browser a moment. Somebody quick has picked up the next one by then, and that one stays.
  const looks = useRef(0);
  const inHand = useRef(false);
  const goingBack = useRef(false);
  const look = (index: number) => {
    if (!goingBack.current) pickUp('picture');
    inHand.current = true;
    setViewing({ index, turn: ++looks.current });
  };
  const letGo = () => {
    inHand.current = false;
    setViewing(null);
  };
  const putDown = () => {
    letGo();
    if (goingBack.current || !isHolding('picture')) return;
    goingBack.current = true;
    history.back();
  };
  useEffect(() => {
    const onPop = () => {
      if (!goingBack.current) return letGo();
      goingBack.current = false;
      if (inHand.current) pickUp('picture');
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  // ── The two moves ──
  const keep = async (card: RoundCard) => {
    if (busy || round.mine !== null) return;
    setBusy(true);
    putDown();
    setKeeping(card.id);
    sound.stamp();
    try {
      const body = { card: card.id, ms: Math.round(performance.now() - since.current), cards: cards.map((entry) => entry.id) };
      const [after] = await Promise.all([api.keep(at, body), pause(calm ? 0 : 900)]);
      if (after.closesAt === null && round.closesAt !== null) toast('That day ended while you were looking, so this one is just for fun.');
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
      const after = await api.guess(at, open.flatMap((mind): [string, number | null][] => {
        const guess = said(mind);
        return guess === undefined ? [] : [[mind.id, guess === 'pass' ? null : guess]];
      }));
      write(new Map());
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
    if (mine === null) look(index);
    else if (current) place(card.id);
    else if (opened) document.getElementById(`story-${index + 1}`)?.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'start' });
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

  // The button somebody just pressed may be gone, and then Tab carries on from the words at the top.
  const phase = mine === null ? 'choosing' : guessing ? 'guessing' : answers ? 'done' : 'waiting';
  useEffect(() => {
    if (phase !== 'choosing' && (document.activeElement === document.body || document.activeElement === null)) lead.current?.focus({ preventScroll: true });
  }, [phase, current?.id, latest, opened]);

  // ── Who lies where ──
  const you: Token[] = mine === null ? [] : [{ who: { id: 'me', name: 'You', colour: 0, kind: 'you' }, on: mine }];
  const tokens: Token[] = [...you, ...minds.flatMap((mind): Token[] => {
    const face = { who: mind, letters: letters.get(mind.id) };
    if (mind.guess === null) {
      const guess = guessing ? said(mind) : undefined;
      return guess === undefined || guess === 'pass' || mind.id === current?.id ? [] : [{ ...face, on: guess, onLift: () => setAsking(mind.id) }];
    }
    const verdict = verdictOn(mind);
    const hidden = isHidden(mind);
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
        <header ref={lead} tabIndex={-1} className="round-lead" aria-live="polite">
          {round.news.length > 0 && !guessing && (
            <NewsButton news={round.news} onSeen={() => {
              onChange({ ...round, news: [] });
              lead.current?.focus({ preventScroll: true });
            }} />
          )}
          {phase === 'choosing' && (
            <>
              <h1>{invitation(host, from)}</h1>
              <p>
                {over ? `This was No. ${count(round.number!)}, on ${longDay(round.day!)}. ` : round.number !== null ? `No. ${count(round.number)}. ` : ''}
                First, keep the one you like best.
              </p>
              {round.ready.length > 0 ? (
                <p className="ready"><Crew people={round.ready} size={26} most={5} /> {list(round.ready.map((face) => face.name))} kept theirs.</p>
              ) : round.lastTime ? (
                <p className="ready"><Link to={`/day/${round.lastTime.day}`}>{lastTime(round.lastTime)}</Link></p>
              ) : host?.kind === 'guest' && !from && host.about && <p className="ready">{host.name}: {host.about}</p>}
            </>
          )}
          {phase === 'waiting' && <h1>Good pick.</h1>}
          {phase === 'guessing' && (current ? (
            <Question key={current.id} mind={current} letters={letters.get(current.id)} hint={host?.hint ?? ''} over={over} />
          ) : (
            <>
              <h1>That’s everybody. Sure?</h1>
              {passed.length < open.length && <p>Tap a face to move it.</p>}
              {passed.length > 0 && (
                <div className="passed">
                  {passed.slice(0, 6).map((mind) => (
                    <button key={mind.id} type="button" onClick={() => setAsking(mind.id)} data-about={mind.id} aria-label={`Have a guess about ${object(mind)} after all`}><Disc who={mind} letters={letters.get(mind.id)} size={34} /></button>
                  ))}
                  <p>No idea{passed.length > 6 && ` about ${count(passed.length)}`}. Tap to guess after all.</p>
                </div>
              )}
            </>
          ))}
          {phase === 'done' && (speaking ? (
            <div className="speaking">
              <Disc who={speaking} letters={letters.get(speaking.id)} size={54} />
              <h1>{outcome(round, speaking)}</h1>
            </div>
          ) : opened ? (
            <div>
              <h1>{headline(shown)}</h1>
              <p>{explanation(shown)}</p>
            </div>
          ) : <h1>Let’s see…</h1>)}
        </header>

        <Board
          cards={cards}
          label={label}
          about={current?.id}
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
              {current ? <button type="button" className="button button-soft" onClick={() => place('pass')} aria-disabled={busy} data-about={current.id}>No idea</button> : <span />}
              {current && open.length > 1 && unsaid.length > 0 && <span className="count">{plural(unsaid.length, 'more', 'more')} to go</span>}
              {!current ? (
                <button type="button" className="button button-big" onClick={() => void showMe()} aria-disabled={busy} autoFocus>Show me</button>
              ) : placed.size > 0 && open.length > 5 && (
                <button type="button" className="quiet" onClick={() => void showMe()} aria-disabled={busy}>That’s enough, show me</button>
              )}
            </>
          )}
          {/* It takes longer the more friends there are, and some would rather not wait. */}
          {phase === 'done' && !opened && fresh.length > 2 && (
            <button type="button" className="quiet" onClick={() => { setOut(new Set(fresh.map((mind) => mind.id))); setLatest(null); }}>All at once</button>
          )}
          {phase === 'done' && opened && <Pass round={shown} me={me} config={config} late={open.filter((mind) => mind.kind === 'friend' && mind.chosen)} onAsk={askAgain} />}
        </footer>
      </section>

      {answers && opened && (
        <Answers round={shown} answers={answers} letters={letters} me={me} config={config} asking={guessing} onAsk={askAgain} onReport={setReporting} />
      )}

      {viewing !== null && (
        <Viewer key={viewing.turn} cards={cards} start={viewing.index} onKeep={(card) => void keep(card)} onReport={(card) => { putDown(); setReporting(card); }} onClose={putDown} />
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
function Question({ mind, letters, hint, over }: { mind: Mind; letters?: string; hint: string; over: boolean }) {
  const known = record(mind);
  return (
    <div className="question-bar">
      <Disc who={mind} letters={letters} size={58} />
      <div>
        <h1>{question(mind, over)}</h1>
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
  const missing = (group: GroupSummary) => missingIn(group, me.id).length;
  return (
    <Dialog title="Tell which group?" onClose={onClose}>
      <ul className="chats">
        {groups.toSorted((a, b) => missing(b) - missing(a)).map((group) => (
          <li key={group.code}>
            <button type="button" onClick={() => onTell(group)}>
              <strong>{group.name}</strong>
              <span>{standing(group, me.id)}</span>
              <Crew people={group.people} size={26} faded={(who) => !group.people.find((person) => person.id === who.id)?.chosen} />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
