import type { ReactNode } from 'react';
import type { Reaction } from '../../shared/rules.ts';
import { REACTIONS, tierName } from '../../shared/rules.ts';

/** The five suits. Drawn like playing-card pips: one bold shape each, readable at 14 pixels. */
const SUITS: Record<Reaction, ReactNode> = {
  beautiful: (
    <path
      fillRule="evenodd"
      d="M12 1.6a4 4 0 0 1 3.9 4.9 4 4 0 1 1 3.3 7.2 4 4 0 1 1-6 5.2h-2.4a4 4 0 1 1-6-5.2 4 4 0 1 1 3.3-7.2A4 4 0 0 1 12 1.6Zm0 7.7a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8Z"
    />
  ),
  strange: (
    <path
      fillRule="evenodd"
      d="M12 4.6c5 0 8.9 3 11 7.4-2.1 4.4-6 7.4-11 7.4S3.1 16.4 1 12c2.1-4.4 6-7.4 11-7.4Zm0 2.2a5.2 5.2 0 1 0 0 10.4 5.2 5.2 0 0 0 0-10.4Zm0 2.5a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4Z"
    />
  ),
  funny: (
    <path
      fillRule="evenodd"
      d="M12 1.5a10.5 10.5 0 1 1 0 21 10.5 10.5 0 0 1 0-21ZM5.3 12.5c0 4 2.9 7.2 6.7 7.2s6.7-3.2 6.7-7.2H5.3Zm3-6.6a1.9 2.3 0 1 0 0 4.6 1.9 2.3 0 0 0 0-4.6Zm7.4 0a1.9 2.3 0 1 0 0 4.6 1.9 2.3 0 0 0 0-4.6Z"
    />
  ),
  moving: (
    <path d="M12 22.2C5.2 17.2 1.2 13.4 1.2 8.7 1.2 5.2 3.9 2.5 7.2 2.5c2 0 3.7.9 4.8 2.5 1.1-1.6 2.8-2.5 4.8-2.5 3.3 0 6 2.7 6 6.2 0 4.7-4 8.5-10.8 13.5Z" />
  ),
  fascinating: (
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="2.7"
      strokeLinecap="round"
      d="M12.3 12.3c-.9.5-1.9-.3-1.9-1.4 0-1.6 1.5-2.7 3-2.5 2.4.3 3.8 2.7 3.3 5-.7 3-3.8 4.7-6.7 3.9-3.7-1-5.7-5-4.6-8.5C6.7 4.5 11.3 2.3 15.6 3.7c3 1 5.2 3.6 5.9 6.7"
    />
  ),
};

export function Suit({ id, size = 24, title }: { id: Reaction; size?: number; title?: string }) {
  return (
    <svg className="suit" data-suit={id} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {SUITS[id]}
    </svg>
  );
}

export const suitName = (id: Reaction): string => REACTIONS.find((reaction) => reaction.id === id)!.name;

const STAR = 'M12 1.5l3.1 6.7 7.4.9-5.5 5 1.5 7.3L12 17.7l-6.5 3.7L7 14.1l-5.5-5 7.4-.9L12 1.5Z';

/** Printed the way the hobby has always marked rarity: circle, diamond, star, more stars. */
export function TierMark({ tier, size = 12 }: { tier: number; size?: number }) {
  const stars = tier >= 5 ? 5 : tier - 1;
  const shape =
    tier === 0 ? <circle cx="12" cy="12" r="7" /> : tier === 1 ? <path d="M12 2l9 10-9 10-9-10 9-10Z" /> : <path d={STAR} />;
  return (
    <span className="tier-mark" role="img" aria-label={tierName(tier)}>
      {Array.from({ length: Math.max(1, stars) }, (_, index) => (
        <svg key={index} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {shape}
        </svg>
      ))}
    </span>
  );
}

export function TierBadge({ tier, big = false }: { tier: number; big?: boolean }) {
  return (
    <span className="tier-badge" data-tier={tier} data-big={big || undefined}>
      <TierMark tier={tier} size={big ? 18 : 11} />
      <span>{tierName(tier)}</span>
    </span>
  );
}

const icon = (path: ReactNode, viewBox = '0 0 24 24') =>
  function Icon({ size = 22 }: { size?: number }) {
    return (
      <svg width={size} height={size} viewBox={viewBox} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {path}
      </svg>
    );
  };

export const Icons = {
  Close: icon(<path d="M5 5l14 14M19 5L5 19" />),
  Undo: icon(<path d="M4 9h10a6 6 0 0 1 0 12H9M4 9l5-5M4 9l5 5" />),
  Flag: icon(<path d="M5 22V3.5c4-2 8 2 14 0v10c-6 2-10-2-14 0" />),
  Zoom: icon(<><circle cx="10.5" cy="10.5" r="7" /><path d="M16 16l5.5 5.5M7.5 10.5h6M10.5 7.5v6" /></>),
  SoundOn: icon(<path d="M3 9.5v5h4l5 4.5V5L7 9.5H3ZM16 8.5a5 5 0 0 1 0 7M18.7 5.5a9.3 9.3 0 0 1 0 13" />),
  SoundOff: icon(<path d="M3 9.5v5h4l5 4.5V5L7 9.5H3ZM16.5 9.5l5 5M21.5 9.5l-5 5" />),
  Flip: icon(<path d="M20 11A8 8 0 0 0 5.5 7M4 3v4.5h4.5M4 13a8 8 0 0 0 14.5 4M20 21v-4.5h-4.5" />),
  Arrow: icon(<path d="M4 12h15M13 6l6 6-6 6" />),
  Up: icon(<path d="M12 20V5M6 11l6-6 6 6" />),
  Down: icon(<path d="M12 4v15M6 13l6 6 6-6" />),
  Out: icon(<path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9" />),
  Send: icon(<path d="M20.5 3.5L3.5 10l7 3.5 3.5 7 6.5-17ZM10.5 13.5l4-4" />),
  Copy: icon(<path d="M8 8h12v12H8zM16 8V4H4v12h4" />),
  Pack: icon(<path d="M5 3l1.7 1.5L8.3 3 10 4.5 12 3l2 1.5L15.7 3l1.6 1.5L19 3v18l-1.7-1.5L15.7 21 14 19.5 12 21l-2-1.5L8.3 21l-1.6-1.5L5 21V3ZM9 12h6" />),
  Five: icon(<path d="M16 5H9l-1 6.5c5-2.5 9 .3 8.5 4C16 19.5 10 20.5 7.5 17" />),
  Binder: icon(<path d="M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16" />),
  Gallery: icon(<path d="M3 5h11v14H3zM17.5 6.5L21 7.5l-3 11.5M3 15l4-4 3.5 3.5 1.5-1.5 2 2" />),
  Friends: icon(<path d="M8.5 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM1.8 20.5c0-3.6 2.8-5.7 6.7-5.7s6.7 2.1 6.7 5.7M16 4.4a4 4 0 0 1 0 7.2M18.4 15.2c2.3.8 3.8 2.6 3.8 5.3" />),
  Picture: icon(<path d="M4 4h16v16H4zM4 16l4.5-4.5 4 4L15 13l5 4.5M15.2 9.1a.6.6 0 1 0 0-1.2.6.6 0 0 0 0 1.2Z" />),
  Save: icon(<path d="M12 3.5v12M6.5 10.5L12 16l5.5-5.5M4 20.5h16" />),
  Plus: icon(<path d="M12 4.5v15M4.5 12h15" />),
  Back: icon(<path d="M20 12H5M11 5.5L4.5 12l6.5 6.5" />),
  Right: icon(<path d="M4.5 12.8l5 5.2L19.5 7" />),
  Trophy: icon(<path d="M7 3h10v6a5 5 0 0 1-10 0V3ZM7 5H3.5c0 3 1.5 5 4 5M17 5h3.5c0 3-1.5 5-4 5M12 14v4M8 21h8M9 18h6" />),
};
