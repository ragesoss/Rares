import { motion, useReducedMotion } from 'motion/react';
import { type CSSProperties, useMemo, useRef } from 'react';
import { type Place, TILTS, arrange, breakRows, tableRatio } from '../../shared/arrange.ts';
import type { RoundCard } from '../../shared/types.ts';
import { useSize } from '../hooks.ts';
import { Icons } from '../art/Marks.tsx';
import { Picture } from './Card.tsx';
import { Disc, type Someone } from './Faces.tsx';

/** Somebody's face, lying on a picture. */
export interface Token {
  who: Someone;
  letters?: string;
  /** The card it lies on. */
  on: number;
  mark?: 'right' | 'wrong' | 'waiting';
  /** It can still be taken up again. */
  onLift?: () => void;
}

/** Room for the numbers and faces that hang over the edges. */
const RIM = { left: 14, top: 14, right: 10, bottom: 18 };
const SCATTER = [-0.55, 0.9, -1, 0.7, -0.2];
const clamp = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** Five pictures on the table, each as large as the others, and whoever kept which. */
export function Board({ cards, label, about, onTap, tokens = [], onBroken }: {
  cards: readonly RoundCard[];
  /** What a tap does, for people who hear the page. */
  label: (card: RoundCard, number: number) => string;
  /** Whom a tap is about. Two friends can have the same name. */
  about?: string;
  onTap: (card: RoundCard, index: number) => void;
  tokens?: readonly Token[];
  onBroken?: (card: RoundCard) => void;
}) {
  const table = useRef<HTMLDivElement>(null);
  const size = useSize(table);
  const calm = useReducedMotion();
  const breaks = useRef<number>(undefined);
  const places = useMemo(() => {
    if (!size) return [];
    const gap = clamp(16, size.width * 0.042, 34);
    // While a window changes shape there can be no room at all for a moment. That's no reason to clear the table.
    const [width, height] = [Math.max(200, size.width - RIM.left - RIM.right), Math.max(150, size.height - RIM.top - RIM.bottom)];
    const ratios = cards.map(tableRatio);
    breaks.current = breakRows(ratios, width, height, gap, breaks.current);
    const laid = arrange(ratios, width, height, gap, breaks.current);
    // A single row with room to spare is thrown down a little less tidily.
    const spare = Math.min(...laid.map((place) => Math.min(place.y, height - place.y - place.height)));
    const loose = laid.every((place, index) => index === 0 || place.x > laid[index - 1]!.x) ? Math.min(56, spare * 0.8) : 0;
    return laid.map((place, index) => ({ ...place, x: place.x + RIM.left, y: place.y + RIM.top + loose * SCATTER[index % SCATTER.length]! }));
  }, [cards, size]);
  const side = places[0] ? Math.sqrt(places[0].width * places[0].height) : 0;
  const face = clamp(34, side * 0.27, 60);

  return (
    <div ref={table} className="table" style={{ '--number': `${clamp(28, side * 0.21, 54)}px`, '--disc': `${face}px`, '--frame': `${clamp(5, side * 0.03, 11)}px` } as CSSProperties}>
      <ol>
        {places.map((place, index) => {
          const card = cards[index]!;
          const tilt = TILTS[index % TILTS.length]!;
          return (
            <motion.li
              key={card.id}
              style={{ left: place.x, top: place.y, width: place.width, height: place.height }}
              initial={calm ? false : { opacity: 0, y: 70, rotate: tilt * 5 }}
              animate={{ opacity: 1, y: 0, rotate: tilt }}
              transition={{ type: 'spring', stiffness: 300, damping: 26, delay: 0.05 + index * 0.07 }}
            >
              <button type="button" className="tile" aria-label={label(card, index + 1)} data-about={about} onClick={() => onTap(card, index)}>
                <Picture card={card} want={Math.round(place.width * Math.min(devicePixelRatio, 2))} alt="" onBroken={() => onBroken?.(card)} />
              </button>
              <b className="number" aria-hidden="true">{index + 1}</b>
            </motion.li>
          );
        })}
      </ol>
      {size && tokens.map((token) => {
        const index = cards.findIndex((card) => card.id === token.on);
        const place = places[index];
        if (!place) return null;
        const here = tokens.filter((other) => other.on === token.on);
        const spot = spotFor(place, here.indexOf(token), here.length, face);
        const disc = <Disc who={token.who} letters={token.letters} />;
        return (
          <motion.span
            key={token.who.id}
            className="token"
            data-mark={token.mark}
            initial={calm ? { ...spot, opacity: 0 } : { x: size.width / 2 - face / 2, y: -face * 1.7, scale: 1.5, opacity: 0 }}
            animate={{ ...spot, scale: 1, opacity: 1 }}
            transition={calm ? { duration: 0 } : { type: 'spring', stiffness: 330, damping: 25 }}
          >
            {token.onLift ? <button type="button" onClick={token.onLift} data-about={token.who.id} aria-label={`${nameOf(token.who)}, on picture ${index + 1}. Take it back.`}>{disc}</button> : disc}
            {token.mark && <i aria-hidden="true">{token.mark === 'right' ? <Icons.Right size={13} /> : token.mark === 'wrong' ? <Icons.Close size={12} /> : '…'}</i>}
          </motion.span>
        );
      })}
    </div>
  );
}

export const nameOf = ({ kind, name }: Someone): string => name || (kind === 'crowd' ? 'Most people' : 'The host');

/** Side by side along the bottom edge, closer together when there are many. */
function spotFor(place: Place, index: number, count: number, face: number): { x: number; y: number } {
  const step = count > 1 ? Math.min(face * 1.06, (place.width - face * 0.4) / (count - 1)) : 0;
  return { x: place.x + place.width / 2 - face / 2 + (index - (count - 1) / 2) * step, y: place.y + place.height - face * 0.68 };
}
