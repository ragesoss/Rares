import { useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { RoundCard } from '../../shared/types.ts';
import { Icons } from '../art/Marks.tsx';
import { playWidth } from './Card.tsx';
import { isClosed, useOpenDialog } from './Dialog.tsx';
import { Toast } from './Toast.tsx';

const isThere = (strip: HTMLElement, index: number) => Math.abs(strip.scrollLeft / strip.clientWidth - index) < 0.02;

/** A closer look at each of them, one swipe apart. This is also where you keep one. */
export function Viewer({ cards, start, onKeep, onReport, onClose }: {
  cards: readonly RoundCard[];
  start: number;
  onKeep: (card: RoundCard) => void;
  onReport: (card: RoundCard) => void;
  onClose: () => void;
}) {
  const calm = useReducedMotion();
  const dialog = useRef<HTMLDialogElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  /** The one they're looking at, or on their way to: keeping it doesn't wait for the strip to get there. */
  const [at, setAt] = useState(start);
  /** Moving by itself, after a key or a button. Otherwise it's a finger that moves it, and then `at` follows. */
  const moving = useRef(false);
  const last = cards.length - 1;
  const within = (index: number) => Math.min(last, Math.max(0, index));

  const go = (index: number, smooth = true) => {
    const [node, to] = [strip.current!, within(index)];
    setAt(to);
    moving.current = !isThere(node, to);
    node.scrollTo({ left: to * node.clientWidth, behavior: smooth && !calm ? 'smooth' : 'instant' });
  };
  const follow = (node: HTMLElement) => {
    if (!moving.current) setAt(within(Math.round(node.scrollLeft / node.clientWidth)));
    else if (isThere(node, at)) moving.current = false;
  };
  const letGo = () => void (moving.current = false);

  useOpenDialog(dialog);
  useLayoutEffect(() => {
    // Left to itself, the browser would pick the first button, and that one reports the picture.
    keep.current?.focus();
    go(start, false);
  }, []);
  // Turning the phone changes how wide each of them is.
  useEffect(() => {
    const stay = () => go(at, false);
    addEventListener('resize', stay);
    return () => removeEventListener('resize', stay);
  }, [at]);

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={`Picture ${at + 1} of ${cards.length}`}
      onClose={() => isClosed(dialog.current) && onClose()}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const number = Number(event.key);
        if (event.key === 'ArrowRight') go(at + 1);
        else if (event.key === 'ArrowLeft') go(at - 1);
        else if (number >= 1 && number <= cards.length) go(number - 1);
        else return;
        event.preventDefault();
      }}
    >
      <header>
        <b className="number" aria-hidden="true">{at + 1}</b>
        <span className="sr-only" role="status">{`Picture ${at + 1}${cards[at]!.alt && `: ${cards[at]!.alt}`}`}</span>
        <button type="button" className="icon-button" onClick={() => onReport(cards[at]!)} aria-label="Report this picture"><Icons.Flag /></button>
        <button type="button" className="icon-button" onClick={() => dialog.current?.close()} aria-label="Back to all five"><Icons.Close /></button>
      </header>
      <div
        ref={strip} className="viewer-strip" role="group" aria-label="All five, side by side" tabIndex={0}
        onScroll={(event) => follow(event.currentTarget)} onPointerDown={letGo} onWheel={letGo}
      >
        {cards.map((card, index) => (
          <figure key={card.id} aria-hidden={index !== at}>
            {/* The small one is here already, so there's something to see while the large one is on its way. */}
            <img src={imageUrl(card, playWidth())} alt={card.alt || `Picture ${index + 1}`} style={{ aspectRatio: `${card.width} / ${card.height}` }} draggable={false} />
          </figure>
        ))}
      </div>
      <footer>
        {/* Not `disabled`: that would take the focus away, and the arrow keys with it. */}
        <button type="button" className="icon-button" onClick={() => go(at - 1)} aria-disabled={at === 0} aria-label="Previous picture"><Icons.Back /></button>
        <button type="button" className="button button-big" ref={keep} onClick={() => onKeep(cards[at]!)}>Keep this one</button>
        <button type="button" className="icon-button" onClick={() => go(at + 1)} aria-disabled={at === last} aria-label="Next picture"><Icons.Arrow /></button>
      </footer>
      <Toast />
    </dialog>
  );
}
