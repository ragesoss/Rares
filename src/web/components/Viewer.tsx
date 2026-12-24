import { useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { RoundCard } from '../../shared/types.ts';
import { Icons } from '../art/Marks.tsx';
import { playWidth } from './Card.tsx';
import { Toast } from './Toast.tsx';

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
  const [at, setAt] = useState(start);
  const last = cards.length - 1;

  const go = (index: number, smooth = true) => {
    const node = strip.current;
    node?.scrollTo({ left: Math.min(last, Math.max(0, index)) * node.clientWidth, behavior: smooth && !calm ? 'smooth' : 'instant' });
  };
  useLayoutEffect(() => {
    dialog.current?.showModal();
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
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        // The key that opened this may still be down.
        if (event.repeat && event.key === 'Enter') return event.preventDefault();
        const number = Number(event.key);
        if (event.key === 'ArrowRight') go(at + 1);
        else if (event.key === 'ArrowLeft') go(at - 1);
        else if (number >= 1 && number <= cards.length) go(number - 1);
        else return;
        event.preventDefault();
      }}
    >
      <header>
        <b className="number">{at + 1}</b>
        <button type="button" className="icon-button" onClick={() => onReport(cards[at]!)} aria-label="Report this picture"><Icons.Flag /></button>
        <button type="button" className="icon-button" onClick={() => dialog.current?.close()} aria-label="Back to all five"><Icons.Close /></button>
      </header>
      <div ref={strip} className="viewer-strip" role="group" aria-label="All five, side by side" tabIndex={0} onScroll={({ currentTarget: node }) => setAt(Math.min(last, Math.max(0, Math.round(node.scrollLeft / node.clientWidth))))}>
        {cards.map((card, index) => (
          <figure key={card.id} aria-hidden={index !== at}>
            {/* The small one is here already, so there's something to see while the large one is on its way. */}
            <img src={imageUrl(card, playWidth())} alt={card.alt || `Picture ${index + 1}`} style={{ aspectRatio: `${card.width} / ${card.height}` }} draggable={false} />
          </figure>
        ))}
      </div>
      <footer>
        <button type="button" className="icon-button" onClick={() => go(at - 1)} disabled={at === 0} aria-label="Previous picture"><Icons.Back /></button>
        <button type="button" className="button button-big" ref={keep} onClick={() => onKeep(cards[at]!)}>Keep this one</button>
        <button type="button" className="icon-button" onClick={() => go(at + 1)} disabled={at === last} aria-label="Next picture"><Icons.Arrow /></button>
      </footer>
      <Toast />
    </dialog>
  );
}
