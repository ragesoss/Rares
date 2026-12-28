import type { CSSProperties } from 'react';

/** A spray of paper stars for the moments that deserve one. Bigger tiers get more. */
export function Burst({ tier }: { tier: number }) {
  const count = [0, 0, 14, 26, 44, 60][tier] ?? 0;
  return (
    <div className="burst" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        // Golden-angle spacing scatters evenly without looking arranged.
        const angle = i * 137.5;
        const reach = 30 + ((i * 37) % 60);
        return (
          <i
            key={i}
            style={{
              '--angle': `${angle}deg`,
              '--reach': `${reach}vmin`,
              '--spin': `${((i * 83) % 540) - 270}deg`,
              '--delay': `${(i % 7) * 18}ms`,
              '--size': `${9 + ((i * 13) % 15)}px`,
              '--color': ['#ffc71f', '#fff', '#ff9ec4', '#f0452c', '#2d7ff9'][i % 5],
            } as CSSProperties}
          />
        );
      })}
    </div>
  );
}
