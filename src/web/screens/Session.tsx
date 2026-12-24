import { AnimatePresence, motion, useAnimate, useReducedMotion } from 'motion/react';
import { type CSSProperties, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Choice, PACK_SIZE, REACTIONS, type Reaction, imageUrl } from '../../shared/rules.ts';
import type { ThemeId } from '../../shared/themes.ts';
import type { BlindCard, SealedPack, Table } from '../../shared/types.ts';
import type { PlayBody } from '../api.ts';
import { Icons, Suit } from '../art/Marks.tsx';
import { Wrapper } from '../art/Wrapper.tsx';
import { Picture, playWidth } from '../components/Card.tsx';
import { Report } from '../components/Report.tsx';
import { Room } from '../components/Room.tsx';
import { getPrefs, setPrefs } from '../prefs.ts';
import { sound } from '../sound.ts';

const ROUNDS = PACK_SIZE - 1;
/** Ignore taps for a beat after each pick, so a double-tap can't judge a picture nobody saw. */
const SETTLE_MS = 280;

export function preload(cards: readonly BlindCard[]): void {
  for (const card of cards) new Image().src = imageUrl(card, playWidth());
}

/** Work out what is on the table from the choices so far. Undo is just one fewer choice. */
function deal(choices: readonly Choice[]): { slots: [number, number]; champion: number } {
  let slots: [number, number] = [0, 1];
  let champion = 0;
  choices.forEach((choice, round) => {
    const winner = choice === 0 ? champion : round + 1;
    slots = slots[0] === winner ? [winner, round + 2] : [round + 2, winner];
    champion = winner;
  });
  return { slots, champion };
}

export interface Finish extends PlayBody {
  kept: BlindCard;
  /** Where the final tap landed, so the color can spread from under the finger. */
  from: { x: number; y: number };
}

type Phase = 'sealed' | 'duel' | 'verdict';

/** One pack, from tearing the wrapper to saying why the last card was worth keeping. */
export function Session({ pack, cover, note, canToss, onFinish, onQuit, onBroken, onReported }: {
  pack: SealedPack;
  cover: ThemeId | 'daily';
  note?: string;
  canToss: boolean;
  onFinish: (finish: Finish) => void;
  onQuit: () => void;
  onBroken: (card: BlindCard) => void;
  onReported?: (table: Table) => void;
}) {
  const [phase, setPhase] = useState<Phase>('sealed');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [zoomed, setZoomed] = useState<BlindCard | null>(null);
  const [reporting, setReporting] = useState(false);
  const times = useRef<number[]>([]);
  const shownAt = useRef(0);
  const { slots, champion } = useMemo(() => deal(choices), [choices]);
  const round = choices.length;
  const teaching = getPrefs().opened < 3;

  useEffect(() => preload(pack.cards), [pack]);

  const pick = useCallback((slot: 0 | 1) => {
    const now = performance.now();
    if (phase !== 'duel' || now - shownAt.current < SETTLE_MS) return;
    times.current[round] = Math.round(now - shownAt.current);
    shownAt.current = now;
    sound.pick(round);
    const next: Choice[] = [...choices, slots[slot] === champion ? 0 : 1];
    setChoices(next);
    if (next.length === ROUNDS) setPhase('verdict');
    else setTimeout(sound.deal, 110);
  }, [phase, round, choices, slots, champion]);

  const undo = useCallback(() => {
    if (choices.length === 0) return;
    sound.undo();
    setChoices(choices.slice(0, -1));
    setPhase('duel');
    shownAt.current = performance.now();
  }, [choices]);

  const finish = useCallback((reaction: Reaction | null, from: Finish['from']) => {
    if (phase !== 'verdict') return;
    if (reaction) sound.stamp();
    else sound.toss();
    setPrefs({ opened: getPrefs().opened + 1 });
    onFinish({ choices, ms: times.current.slice(0, ROUNDS), reaction, kept: pack.cards[champion]!, from });
  }, [phase, choices, champion, pack, onFinish]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (reporting || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') return zoomed ? setZoomed(null) : onQuit();
      if (zoomed) return;
      if (event.key === 'u' || event.key === 'Backspace') return undo();
      if (phase === 'duel') {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') pick(0);
        else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') pick(1);
        else return;
        event.preventDefault();
      } else if (phase === 'verdict') {
        const reaction = REACTIONS[Number(event.key) - 1];
        const center = { x: innerWidth / 2, y: innerHeight / 2 };
        if (reaction) finish(reaction.id, center);
        else if (event.key === '0' && canToss) finish(null, center);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [phase, pick, undo, finish, zoomed, reporting, canToss, onQuit]);

  return (
    <Room className="session" label="A pack of five pictures" data-phase={phase}>
      <div className="session-bar">
        <button type="button" className="icon-button" onClick={onQuit} aria-label="Put the pack down"><Icons.Close /></button>
        <div className="pips" role="img" aria-label={phase === 'duel' ? `Choice ${round + 1} of ${ROUNDS}` : 'All chosen'}>
          {Array.from({ length: ROUNDS }, (_, index) => <i key={index} data-state={index < round ? 'done' : index === round ? 'now' : undefined} />)}
        </div>
        <div className="session-tools">
          <button type="button" className="icon-button" onClick={undo} disabled={round === 0 || phase === 'sealed'} aria-label="Undo"><Icons.Undo /></button>
          {onReported && (
            <button type="button" className="icon-button" onClick={() => setReporting(true)} disabled={phase === 'sealed'} aria-label="Report a picture"><Icons.Flag /></button>
          )}
        </div>
      </div>

      {phase === 'sealed' && (
        <Opening
          cover={cover} note={note}
          onOpen={() => {
            setPhase('duel');
            shownAt.current = performance.now() + 250;
            sound.deal();
          }}
        />
      )}

      {phase === 'duel' && (
        <>
          <h1 className="question">Which one do you keep?</h1>
          <div className="duel">
            {([0, 1] as const).map((slot) => (
              <div className="slot" key={slot} data-slot={slot}>
                <AnimatePresence initial={false} mode="popLayout">
                  <Contender
                    key={pack.cards[slots[slot]]!.id}
                    card={pack.cards[slots[slot]]!}
                    slot={slot}
                    number={slots[slot] + 1}
                    first={round === 0}
                    champion={round > 0 && slots[slot] === champion}
                    round={round}
                    onPick={() => pick(slot)}
                    onZoom={setZoomed}
                    onBroken={() => onBroken(pack.cards[slots[slot]]!)}
                  />
                </AnimatePresence>
              </div>
            ))}
          </div>
          <p className="hint">
            {teaching && round === 0 ? 'Tap the picture you’d rather have. Hold one to look closer.'
              : teaching && round === 1 ? 'Your pick stays. Would you swap it for this one?'
              : teaching && round === 3 ? 'Last one.'
              : <span className="keys">Pick with <kbd>←</kbd> <kbd>→</kbd></span>}
          </p>
        </>
      )}

      {phase === 'verdict' && (
        <Verdict card={pack.cards[champion]!} canToss={canToss} onZoom={setZoomed} onChoose={finish} />
      )}

      {zoomed && <Zoom card={zoomed} onClose={() => setZoomed(null)} />}
      {reporting && onReported && (
        <Report
          cards={phase === 'verdict' ? [pack.cards[champion]!] : slots.map((index) => pack.cards[index]!)}
          pack={pack.id}
          onClose={() => setReporting(false)}
          onDone={onReported}
        />
      )}
    </Room>
  );
}

/** The wrapper shakes, tears along the crimp and drops away. */
function Opening({ cover, note, onOpen }: { cover: ThemeId | 'daily'; note?: string; onOpen: () => void }) {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const calm = useReducedMotion();
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    let live = true;
    const run = async () => {
      if (calm) {
        await animate(scope.current, { opacity: [1, 0] }, { duration: 0.35, delay: 0.25 });
      } else {
        sound.crinkle();
        await animate(scope.current, { scale: [0.72, 1.04, 1], rotate: [0, -3, 2.5, -1.5, 0] }, { duration: 0.42, ease: 'easeOut' });
        if (!live) return;
        sound.tear();
        void animate('.tear-strip', { x: ['0%', '34%', '120%'], y: ['0%', '-10%', '-46%'], rotate: [0, 9, 38], opacity: [1, 1, 0] }, { duration: 0.46, ease: 'easeIn' });
        await animate('.tear-body', { y: ['0%', '-3%', '110%'], rotate: [0, -1, -7], opacity: [1, 1, 0.2] }, { duration: 0.5, delay: 0.16, ease: 'easeIn' });
      }
      if (live) open.current();
    };
    void run();
    return () => void (live = false);
  }, []);
  return (
    <button type="button" className="opening" onClick={() => open.current()} aria-label="Open the pack">
      <div ref={scope} className="opening-pack">
        <Wrapper theme={cover} note={note} piece="body" className="tear-body" />
        <Wrapper theme={cover} note={note} piece="strip" className="tear-strip" />
      </div>
    </button>
  );
}

const HOLD_MS = 300;

function Contender({ card, slot, number, first, champion, round, onPick, onZoom, onBroken }: {
  card: BlindCard;
  slot: 0 | 1;
  number: number;
  first: boolean;
  champion: boolean;
  round: number;
  onPick: () => void;
  onZoom: (card: BlindCard | null) => void;
  onBroken: () => void;
}) {
  const calm = useReducedMotion();
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const side = slot === 0 ? -1 : 1;
  const release = () => {
    clearTimeout(hold.current);
    if (held.current) onZoom(null);
  };
  return (
    <motion.div
      className="contender"
      initial={calm ? { opacity: 0 } : { opacity: 0, y: first ? '60vh' : '40vh', rotate: side * 7, scale: 0.8 }}
      animate={{ opacity: 1, y: 0, x: 0, rotate: 0, scale: 1 }}
      exit={calm ? { opacity: 0 } : { opacity: 0, x: side * 160, y: 30, rotate: side * 14, scale: 0.86, transition: { duration: 0.24, ease: 'easeIn' } }}
      transition={{ type: 'spring', stiffness: 420, damping: 34, delay: first ? slot * 0.07 : 0.04 }}
    >
      <button
        type="button"
        className="print"
        style={{ '--r': (card.width / card.height).toFixed(4) } as CSSProperties}
        aria-label={`Keep picture ${number}${champion ? ', your pick so far' : ''}`}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          held.current = false;
          if (event.button !== 0) return;
          clearTimeout(hold.current);
          hold.current = setTimeout(() => {
            held.current = true;
            onZoom(card);
          }, HOLD_MS);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={(event) => event.pointerType === 'mouse' && clearTimeout(hold.current)}
        onClick={() => {
          clearTimeout(hold.current);
          if (!held.current) onPick();
          held.current = false;
        }}
      >
        <Picture card={card} want={playWidth()} alt="" onBroken={onBroken} />
        {champion && <span key={round} className="kept-flash" aria-hidden="true" />}
      </button>
      <button type="button" className="zoom-button" onClick={() => onZoom(card)} aria-label={`Look closer at picture ${number}`}><Icons.Zoom size={18} /></button>
    </motion.div>
  );
}

/**
 * Closes on a click, or when a mouse that was held down lets go. A finger sends its click only after it lifts,
 * and by then that click would land on whatever is underneath.
 */
function Zoom({ card, onClose }: { card: BlindCard; onClose: () => void }) {
  const view = useRef<HTMLButtonElement>(null);
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    view.current?.focus();
    return () => before?.focus({ preventScroll: true });
  }, []);
  return (
    <button ref={view} type="button" className="zoom" onClick={onClose} onPointerUp={(event) => event.pointerType === 'mouse' && onClose()} aria-label="Close the larger view">
      <img src={imageUrl(card, 1_920)} alt="" style={{ backgroundImage: `url("${imageUrl(card, playWidth())}")` }} draggable={false} />
    </button>
  );
}

function Verdict({ card, canToss, onZoom, onChoose }: {
  card: BlindCard;
  canToss: boolean;
  onZoom: (card: BlindCard) => void;
  onChoose: (reaction: Reaction | null, from: Finish['from']) => void;
}) {
  const calm = useReducedMotion();
  // These buttons come up where the last pick was tapped, so they let the second half of a double tap go by.
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAwake(true), 450);
    return () => clearTimeout(timer);
  }, []);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  const middle = (event: MouseEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  return (
    <div className="stage">
      <div className="stage-card">
        <motion.div
          className="contender"
          initial={calm ? { opacity: 0 } : { scale: 0.86, y: 24, opacity: 0.4 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 380, damping: 26 }}
        >
          <button type="button" className="print" style={{ '--r': (card.width / card.height).toFixed(4) } as CSSProperties} onClick={() => onZoom(card)} aria-label="Look closer">
            <Picture card={card} want={playWidth()} alt="The picture you kept" />
          </button>
        </motion.div>
      </div>
      <div ref={panel} tabIndex={-1} className="stage-panel verdict" style={{ pointerEvents: awake ? undefined : 'none' }}>
        <h1>You kept this one. It’s…</h1>
        <div className="suits">
          {REACTIONS.map((reaction, index) => (
            <motion.button
              key={reaction.id}
              type="button"
              data-suit={reaction.id}
              onClick={(event) => onChoose(reaction.id, middle(event))}
              initial={calm ? false : { scale: 0, rotate: -30 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 24, delay: 0.05 + index * 0.035 }}
            >
              <span className="suit-disc"><Suit id={reaction.id} size={30} /></span>
              {reaction.name}
            </motion.button>
          ))}
        </div>
        {canToss && (
          <button type="button" className="quiet" onClick={(event) => onChoose(null, middle(event))}>
            Honestly? None of these were worth keeping
          </button>
        )}
      </div>
    </div>
  );
}

