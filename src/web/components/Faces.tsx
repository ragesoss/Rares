import type { CSSProperties } from 'react';
import type { Face, Mind } from '../../shared/types.ts';
import { list } from '../words.ts';

/** Anybody who can have kept a picture. Or "+12", for those there's no room for. */
export interface Someone extends Face {
  kind?: Mind['kind'] | 'you' | 'more';
}

/** One letter for each, or two where one isn't enough to tell them apart. */
export function lettersFor(people: readonly Someone[]): Map<string, string> {
  const first = (name: string, length: number) => {
    const letters = [...name].slice(0, length).join('');
    return letters.charAt(0).toUpperCase() + letters.slice(1);
  };
  return new Map(
    people.map((person) => {
      const same = people.filter((other) => other.id !== person.id && first(other.name, 1) === first(person.name, 1));
      return [person.id, first(person.name, same.length > 0 ? 2 : 1)];
    }),
  );
}

/** Somebody, as a colored disc with their initial on it. */
export function Disc({ who, letters, size, faded = false }: { who: Someone; letters?: string; size?: number; faded?: boolean }) {
  const { kind = 'friend', name, colour } = who;
  return (
    <span className="disc" data-kind={kind} data-colour={kind === 'friend' ? colour : undefined} data-faded={faded || undefined} style={size ? ({ '--disc': `${size}px` } as CSSProperties) : undefined} aria-hidden="true">
      {kind === 'you' ? 'You' : kind === 'more' ? name : kind === 'crowd' ? <Crowd /> : letters || [...name][0]?.toUpperCase() || 'R'}
    </span>
  );
}

const Crowd = () => (
  <svg viewBox="0 0 24 24" width="62%" fill="currentColor">
    <circle cx="6" cy="9.5" r="3" /><circle cx="18" cy="9.5" r="3" /><circle cx="12" cy="7" r="3.8" />
    <path d="M12 12.2c4 0 6.6 2.4 6.6 6.3H5.4c0-3.9 2.6-6.3 6.6-6.3ZM4.6 13.6c-2.5.3-3.9 2-3.9 4.9h3c0-2 .4-3.6 1.5-4.9h-.6ZM19.4 13.6c2.5.3 3.9 2 3.9 4.9h-3c0-2-.4-3.6-1.5-4.9h.6Z" />
  </svg>
);

/** Some people side by side, read out by name. With more than there's room for, the last disc counts the rest. */
export function Crew({ people, size = 34, most = 7, faded }: { people: readonly Someone[]; size?: number; most?: number; faded?: (who: Someone) => boolean }) {
  const letters = lettersFor(people);
  const shown = people.length > most ? people.slice(0, most - 1) : people;
  return (
    <span className="crew" role="img" aria-label={list(people.map((person) => person.name), people.length)}>
      {shown.map((person) => <Disc key={person.id} who={person} letters={letters.get(person.id)} size={size} faded={faded?.(person)} />)}
      {shown.length < people.length && <Disc who={{ id: 'more', name: `+${people.length - shown.length}`, colour: 0, kind: 'more' }} size={size} />}
    </span>
  );
}
