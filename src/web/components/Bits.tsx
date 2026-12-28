import type { AnchorHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { REACTIONS, type Reaction, rankFor } from '../../shared/rules.ts';
import type { PlayerRef } from '../../shared/types.ts';
import { Suit } from '../art/Marks.tsx';
import { count } from '../format.ts';
import { hrefFor, navigate } from '../router.ts';

export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <a
      {...rest}
      href={hrefFor(to)}
      onClick={(event) => {
        rest.onClick?.(event);
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

export const Player = ({ player }: { player: PlayerRef }) => <Link to={`/p/${player.id}`}>{player.name}</Link>;

export function RankMeter({ points }: { points: number }) {
  const rank = rankFor(points);
  const share = rank.next ? (points - rank.at) / (rank.next.at - rank.at) : 1;
  return (
    <div className="rank">
      <strong>{rank.name}</strong>
      <span>{rank.next ? `${count(rank.next.at - points)} more to ${rank.next.name}` : `${count(points)} points`}</span>
      <i style={{ '--share': share } as CSSProperties} />
    </div>
  );
}

export function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{message}</p>
      {onRetry && <button type="button" className="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export const Waiting = ({ label = 'Loading' }: { label?: string }) => (
  <div className="waiting" role="status" aria-label={label}><i /><i /><i /></div>
);

export function Chips<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { id: T; name: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={option.id === value} onClick={() => onChange(option.id)}>{option.name}</button>
      ))}
    </div>
  );
}

/** Colored discs that double as a legend; the names join in where there is room. */
export function SuitChips({ value, onChange }: { value: Reaction | null; onChange: (suit: Reaction | null) => void }) {
  return (
    <div className="suit-chips" role="group" aria-label="Suit" data-chosen={value ? true : undefined}>
      {REACTIONS.map((suit) => (
        <button key={suit.id} type="button" data-suit={suit.id} aria-pressed={value === suit.id} aria-label={suit.name} onClick={() => onChange(value === suit.id ? null : suit.id)}>
          <Suit id={suit.id} size={20} /><span>{suit.name}</span>
        </button>
      ))}
    </div>
  );
}
