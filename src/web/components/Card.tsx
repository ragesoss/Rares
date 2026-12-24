import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { BlindCard, Card, CardStory } from '../../shared/types.ts';
import { hrefFor, navigate } from '../router.ts';
import { askAfter } from '../store.ts';
import { Suit, TierBadge, TierMark, suitName } from '../art/Marks.tsx';

/** One size for every picture in play, so preloading and showing always ask for the same file. */
export function playWidth(): number {
  const across = Math.min(innerWidth, innerWidth > innerHeight ? innerWidth / 2 : innerWidth) * Math.min(devicePixelRatio, 2);
  return across > 1_000 ? 1_280 : 960;
}

const ratioOf = (card: BlindCard) => ({ '--r': (card.width / card.height).toFixed(4) }) as CSSProperties;

export function Picture({ card, want, alt, onReady, onBroken }: {
  card: BlindCard;
  want: number;
  alt: string;
  onReady?: () => void;
  onBroken?: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [tries, setTries] = useState(1);
  const image = useRef<HTMLImageElement>(null);
  const done = () => {
    setReady(true);
    onReady?.();
  };
  // Connections hiccup. Only a second failure means something.
  const failed = () => {
    if (tries === 1) setTimeout(() => setTries(2), 1_000);
    else {
      setTries(3);
      onBroken?.();
    }
  };
  // Back online, everything that failed gets another go.
  useEffect(() => {
    if (tries < 3) return;
    const again = () => setTries(1);
    addEventListener('online', again);
    return () => removeEventListener('online', again);
  }, [tries]);
  // A preloaded picture may be complete before React attaches its handlers.
  useEffect(() => {
    if (image.current?.complete && image.current.naturalWidth > 0) done();
  }, []);
  return (
    <span className="picture" data-ready={ready || undefined} data-failed={tries === 3 || undefined} style={ratioOf(card)}>
      <img ref={image} src={`${imageUrl(card, want)}${tries > 1 ? '#again' : ''}`} alt={alt} draggable={false} decoding="async" onLoad={done} onError={failed} />
    </span>
  );
}

/** A card with its picture showing whole, in whatever finish its tier has earned. */
export function CardFront({ card, want, tier = card.tier, suit = card.suit, plain = false, children }: {
  card: Card;
  want: number;
  tier?: number;
  suit?: Card['suit'];
  /** Before the choice is made: no name, no marks. */
  plain?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="card" data-tier={plain ? 0 : tier} data-suit={plain ? undefined : (suit ?? undefined)} style={ratioOf(card)}>
      <Picture card={card} want={want} alt={plain ? 'The picture you kept' : card.name} onBroken={() => askAfter(card.id)} />
      {!plain && (
        <div className="card-strip">
          {suit && <span className="card-suit"><Suit id={suit} size={18} title={suitName(suit)} /></span>}
          <span className="card-name">{card.name}</span>
          <TierMark tier={tier} size={13} />
        </div>
      )}
      {children}
    </div>
  );
}

/** The gray cardboard side. */
export function CardBack({ card, story, shown }: { card: Card; story?: CardStory; shown: boolean }) {
  const record = story ? `${story.wins}–${story.losses}` : '';
  return (
    <div className="card-back" style={ratioOf(card)} aria-hidden={!shown}>
      <div className="card-back-body" tabIndex={shown ? 0 : undefined}>
        <header>
          <span className="card-number">No. {card.id}</span>
          <TierBadge tier={card.tier} />
        </header>
        <h3>{card.name}</h3>
        <dl>
          <dt>By</dt><dd>{card.author}</dd>
          {card.made && <><dt>Made</dt><dd>{card.made}</dd></>}
          <dt>On Commons</dt><dd>since {new Date(card.uploadedAt).getUTCFullYear()}</dd>
          <dt>License</dt><dd>{card.license}</dd>
          {story && <><dt>Duels</dt><dd>{record}</dd></>}
          {card.finder && <><dt>Found by</dt><dd>{card.finder.name}</dd></>}
        </dl>
        {card.description && card.description !== card.name && <p>{card.description}</p>}
      </div>
    </div>
  );
}

/** Both sides of one card. Tapping turns it over. Everything on the back is also in the text beside it, so this is for fun. */
export function Flipper({ card, want, tier, story, flipped, onFlip }: {
  card: Card;
  want: number;
  tier?: number;
  story?: CardStory;
  flipped: boolean;
  onFlip: () => void;
}) {
  return (
    <div className="flipper" data-flipped={flipped || undefined} onClick={onFlip}>
      <CardFront card={card} want={want} tier={tier} />
      <CardBack card={card} story={story} shown={flipped} />
    </div>
  );
}

/** A thumbnail that opens the card's page. `fit` keeps the picture's own shape; otherwise it fills a pocket. */
export function MiniCard({ card, fit = false, want = 330, onOpen, badge }: {
  card: Card;
  fit?: boolean;
  want?: number;
  onOpen?: () => void;
  badge?: ReactNode;
}) {
  const path = `/card/${card.id}`;
  return (
    <a
      className={fit ? 'mini mini-fit' : 'mini'}
      data-tier={card.tier}
      data-suit={card.suit ?? undefined}
      style={ratioOf(card)}
      href={hrefFor(path)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        if (onOpen) onOpen();
        else navigate(path);
      }}
    >
      <img src={imageUrl(card, want)} alt={card.name} loading="lazy" decoding="async" onError={() => askAfter(card.id)} />
      <span className="mini-strip">
        {card.suit && <span className="card-suit"><Suit id={card.suit} size={13} /></span>}
        <span className="card-name" aria-hidden="true">{card.name}</span>
        <TierMark tier={card.tier} size={10} />
      </span>
      {badge}
    </a>
  );
}

/** Lean a card toward the pointer, and let its foil catch the light as it goes. */
export function Tilt({ children, className, strength = 9 }: { children: ReactNode; className?: string; strength?: number }) {
  const element = useRef<HTMLDivElement>(null);
  const move = (x: number, y: number) => {
    const node = element.current;
    if (!node) return;
    node.style.setProperty('--mx', x.toFixed(3));
    node.style.setProperty('--my', y.toFixed(3));
    node.style.setProperty('--ry', `${((x - 0.5) * strength * 2).toFixed(2)}deg`);
    node.style.setProperty('--rx', `${((0.5 - y) * strength * 2).toFixed(2)}deg`);
  };
  return (
    <div
      ref={element}
      className={`tilt ${className ?? ''}`}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        move((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
      }}
      onPointerLeave={() => move(0.5, 0.5)}
    >
      {children}
    </div>
  );
}
