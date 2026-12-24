import type { CSSProperties, ReactNode } from 'react';
import { useId } from 'react';
import type { ThemeId } from '../../shared/themes.ts';
import { themeName } from '../../shared/themes.ts';

const W = 240;
const H = 340;
const INK = '#1d1a5e';
const TOMATO = '#f0452c';
const SUN = '#ffc71f';
const LEAF = '#12935a';
const SKY = '#2d7ff9';
const WHITE = '#fff8f4';

/** Pinked edges, like the crimped ends of a wax pack. */
const TEETH = 20;
const OUTLINE = (() => {
  const step = W / TEETH;
  const top = Array.from({ length: TEETH }, (_, i) => `L${(i + 0.5) * step} 0L${(i + 1) * step} 6`).join('');
  const bottom = Array.from({ length: TEETH }, (_, i) => `L${W - (i + 0.5) * step} ${H}L${W - (i + 1) * step} ${H - 6}`).join('');
  return `M0 6${top}L${W} ${H - 6}${bottom}Z`;
})();

const polar = (cx: number, cy: number, radius: number, degrees: number) => {
  const angle = ((degrees - 90) * Math.PI) / 180;
  return [round(cx + radius * Math.cos(angle)), round(cy + radius * Math.sin(angle))] as const;
};
const round = (value: number) => Math.round(value * 10) / 10;

function star(cx: number, cy: number, points: number, outer: number, inner: number, turn = 0): string {
  return Array.from({ length: points * 2 }, (_, i) => {
    const [x, y] = polar(cx, cy, i % 2 ? inner : outer, turn + (i * 180) / points);
    return `${i ? 'L' : 'M'}${x} ${y}`;
  }).join('').concat('Z');
}

function rays(cx: number, cy: number, count: number, radius = 400, turn = 0): string {
  return Array.from({ length: count }, (_, i) => {
    const [x1, y1] = polar(cx, cy, radius, turn + (i * 360) / count);
    const [x2, y2] = polar(cx, cy, radius, turn + ((i + 0.5) * 360) / count);
    return `M${cx} ${cy}L${x1} ${y1}L${x2} ${y2}Z`;
  }).join('');
}

function gear(cx: number, cy: number, teeth: number, outer: number, inner: number, turn = 0): string {
  const slice = 360 / teeth;
  return Array.from({ length: teeth }, (_, i) => {
    const at = (radius: number, share: number) => polar(cx, cy, radius, turn + (i + share) * slice).join(' ');
    return `${i ? 'L' : 'M'}${at(inner, 0)}L${at(outer, 0.14)}L${at(outer, 0.42)}L${at(inner, 0.56)}`;
  }).join('').concat('Z');
}

interface Design {
  back: string;
  lines: string[];
  size: number;
  /** Baseline of the first line. */
  y: number;
  fill: string;
  edge: string;
  tilt?: number;
  note: string;
  art: ReactNode;
}

const DESIGNS: Record<ThemeId | 'daily', Design> = {
  wild: {
    back: TOMATO, lines: ['Wild'], size: 84, y: 202, fill: SUN, edge: INK, tilt: -9, note: '#fff',
    art: (
      <>
        <path d={rays(120, 172, 18)} fill="#ff7a45" />
        <path d={star(120, 172, 16, 112, 84, 5)} fill={INK} />
        <path d={star(120, 172, 16, 101, 76, 5)} fill="#ff9ec4" />
        <circle cx="120" cy="172" r="62" fill={TOMATO} opacity=".18" />
      </>
    ),
  },
  creatures: {
    back: LEAF, lines: ['Creatures'], size: 41, y: 90, fill: SUN, edge: INK, tilt: -5, note: '#fff',
    art: (
      <>
        {[0, 1, 2, 3].map((row) =>
          Array.from({ length: 7 }, (_, i) => (
            <circle key={`${row}-${i}`} cx={i * 44 - 12 + (row % 2) * 22} cy={350 - row * 25} r="25" fill={row % 2 ? '#0b7647' : '#17a868'} />
          )).concat(),
        )}
        <path d="M34 124c20 2 36 10 48 22h76c12-12 28-20 48-22-6 22-4 42-4 64 0 46-36 76-82 76s-82-30-82-76c0-22 2-42-4-64Z" fill={INK} />
        {[80, 160].map((x) => (
          <g key={x}>
            <circle cx={x} cy="186" r="41" fill={WHITE} />
            <circle cx={x} cy="186" r="32" fill={SUN} />
            <circle cx={x} cy="186" r="18" fill={INK} />
            <circle cx={x + 7} cy="178" r="6" fill={WHITE} />
          </g>
        ))}
        <path d="M120 200l15 14-15 28-15-28 15-14Z" fill={TOMATO} />
      </>
    ),
  },
  paper: {
    back: '#1b57c9', lines: ['Ink &', 'Paper'], size: 47, y: 78, fill: WHITE, edge: INK, tilt: -5, note: '#fff',
    art: (
      <>
        {Array.from({ length: 9 }, (_, i) => (
          <path key={i} d={`M-10 ${70 + i * 34}q32 -18 65 0t65 0 65 0 65 0`} fill="none" stroke="#3b7bf0" strokeWidth="3" />
        ))}
        <g transform="translate(9.6 6) scale(.92)">
        <circle cx="120" cy="220" r="74" fill="#f6dfa8" />
        <circle cx="120" cy="220" r="66" fill="none" stroke={INK} strokeWidth="2" />
        {Array.from({ length: 32 }, (_, i) => {
          const [x1, y1] = polar(120, 220, 66, (i * 360) / 32);
          const [x2, y2] = polar(120, 220, i % 4 ? 61 : 57, (i * 360) / 32);
          return <path key={i} d={`M${x1} ${y1}L${x2} ${y2}`} stroke={INK} strokeWidth="2" />;
        })}
        {[45, 0].map((turn) => (
          <g key={turn}>
            {[0, 90, 180, 270].map((quarter) => {
              const tip = polar(120, 220, turn ? 40 : 60, turn + quarter).join(' ');
              const left = polar(120, 220, 13, turn + quarter - 45).join(' ');
              const right = polar(120, 220, 13, turn + quarter + 45).join(' ');
              return (
                <g key={quarter}>
                  <path d={`M120 220L${left}L${tip}Z`} fill={turn ? SKY : TOMATO} />
                  <path d={`M120 220L${right}L${tip}Z`} fill={INK} />
                </g>
              );
            })}
          </g>
        ))}
        </g>
      </>
    ),
  },
  longago: {
    back: '#e6a11a', lines: ['Long Ago'], size: 45, y: 92, fill: WHITE, edge: '#4a2411', tilt: -5, note: '#4a2411',
    art: (
      <>
        <path d={rays(120, 208, 14, 400, 6)} fill="#f0b43a" />
        <path d="M92 132h56l8 18H84l8-18Z" fill="#4a2411" />
        <rect x="42" y="148" width="156" height="112" rx="9" fill="#6b3517" />
        <rect x="42" y="166" width="156" height="76" fill="#8a4a22" />
        <circle cx="120" cy="204" r="47" fill="#4a2411" />
        <circle cx="120" cy="204" r="39" fill={WHITE} />
        <circle cx="120" cy="204" r="31" fill="#4a2411" />
        <circle cx="120" cy="204" r="21" fill={SKY} />
        <path d="M107 196a15 15 0 0 1 14-9" fill="none" stroke={WHITE} strokeWidth="5" strokeLinecap="round" />
        <rect x="55" y="154" width="22" height="9" rx="2" fill={SUN} />
        <circle cx="180" cy="158" r="5" fill={TOMATO} />
      </>
    ),
  },
  sky: {
    back: '#17144d', lines: ['Look Up'], size: 50, y: 92, fill: '#ff9ec4', edge: '#080624', tilt: -5, note: '#fff',
    art: (
      <>
        {[[30, 128, 3], [205, 122, 4], [58, 262, 4], [196, 268, 3], [24, 208, 2.5], [216, 196, 2.5], [96, 128, 2], [150, 280, 2.5], [40, 40, 2.5], [212, 44, 2]].map(([x, y, r]) => (
          <path key={`${x}-${y}`} d={star(x!, y!, 4, r! * 3, r!, 0)} fill={SUN} />
        ))}
        <path d="M205 236a24 24 0 1 1-27-30 19 19 0 0 0 27 30Z" fill={WHITE} />
        <g transform="rotate(-18 112 196)">
          <path d="M22 196a90 25 0 0 1 180 0" fill="none" stroke={SUN} strokeWidth="9" />
          <circle cx="112" cy="196" r="54" fill={TOMATO} />
          <path d="M61.4 178h101.2a54 54 0 0 1 3 12H58.4a54 54 0 0 1 3-12ZM59.5 208h105a54 54 0 0 1-5.5 14H65a54 54 0 0 1-5.5-14Z" fill="#ff8a4c" />
          <path d="M22 196a90 25 0 0 0 180 0" fill="none" stroke={SUN} strokeWidth="9" />
        </g>
      </>
    ),
  },
  places: {
    back: '#ff8a3d', lines: ['Far Away'], size: 45, y: 90, fill: WHITE, edge: INK, tilt: -5, note: '#fff',
    art: (
      <>
        <circle cx="120" cy="184" r="66" fill={SUN} />
        {[196, 208, 221, 235].map((y, i) => <rect key={y} x="40" y={y} width="160" height={3 + i * 1.5} fill="#ff8a3d" />)}
        <path d="M-6 250l52-66 34 40 30-52 46 66 28-34 66 60v90H-6Z" fill="#d6336c" />
        <path d="M110 172l46 66-18-6-14 10-16-14-20 8Z" fill={WHITE} />
        <path d="M-6 276l60-34 52 26 60-38 84 46v76H-6Z" fill="#7a2a8c" />
        <path d="M-6 306c50-34 92-22 126-10s80 10 130-16v66H-6Z" fill={INK} />
      </>
    ),
  },
  machines: {
    back: '#7fd6d0', lines: ['Contraptions'], size: 32, y: 84, fill: TOMATO, edge: WHITE, tilt: -5, note: INK,
    art: (
      <>
        <path d={gear(92, 178, 12, 66, 53)} fill={INK} />
        <circle cx="92" cy="178" r="38" fill="#7fd6d0" />
        <path d={star(92, 178, 5, 46, 12, 10)} fill={INK} />
        <circle cx="92" cy="178" r="10" fill={SUN} />
        <path d={gear(174, 232, 10, 50, 38.5, 14)} fill={TOMATO} />
        <circle cx="174" cy="232" r="25" fill={WHITE} />
        <path d="M174 232l12-17" stroke={INK} strokeWidth="5" strokeLinecap="round" />
        <circle cx="174" cy="232" r="5" fill={INK} />
        <path d={gear(66, 256, 9, 32, 24, 6)} fill={SUN} />
        <circle cx="66" cy="256" r="10" fill={INK} />
        <path d={gear(190, 142, 9, 27, 19, 0)} fill={LEAF} />
        <circle cx="190" cy="142" r="8" fill={WHITE} />
      </>
    ),
  },
  small: {
    back: '#111133', lines: ['Up Close'], size: 46, y: 90, fill: '#7ef0c1', edge: '#05051a', tilt: -5, note: '#fff',
    art: (
      <>
        <circle cx="120" cy="198" r="88" fill="#1f2a6b" />
        <circle cx="120" cy="198" r="88" fill="none" stroke="#7ef0c1" strokeWidth="3" />
        {Array.from({ length: 24 }, (_, i) => {
          const [x, y] = polar(120, 198, 76, i * 15);
          return <circle key={i} cx={x} cy={y} r="6.5" fill={i % 2 ? '#7ef0c1' : '#ff9ec4'} />;
        })}
        {Array.from({ length: 12 }, (_, i) => (
          <ellipse key={i} cx="120" cy="150" rx="9" ry="19" fill={i % 2 ? SUN : TOMATO} transform={`rotate(${i * 30} 120 198)`} />
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const [x, y] = polar(120, 198, 24, i * 30 + 15);
          return <circle key={i} cx={x} cy={y} r="4" fill="#7ef0c1" />;
        })}
        <path d={star(120, 198, 6, 17, 7)} fill={WHITE} />
      </>
    ),
  },
  handmade: {
    back: '#d81f5f', lines: ['Handmade'], size: 39, y: 86, fill: SUN, edge: INK, tilt: -5, note: '#fff',
    art: (
      <g transform="translate(45 122)">
        <rect width="150" height="150" fill={WHITE} />
        {/* An Ohio Star, the first block most quilters learn. */}
        <rect x="50" y="50" width="50" height="50" fill={SUN} />
        {[0, 90, 180, 270].map((turn) => (
          <g key={turn} transform={`rotate(${turn} 75 75)`}>
            <path d="M50 0h50L75 25Z" fill={INK} />
            <path d="M50 50h50L75 25Z" fill={INK} />
            <path d="M50 0v50l25-25Z" fill={TOMATO} />
            <path d="M100 0v50L75 25Z" fill={TOMATO} />
            <rect x="7" y="7" width="36" height="36" fill={SKY} />
            <path d="M25 11l14 14-14 14-14-14Z" fill={WHITE} />
            <circle cx="25" cy="25" r="6" fill={TOMATO} />
          </g>
        ))}
        <path d="M75 57l18 18-18 18-18-18Z" fill={TOMATO} />
        <rect x="3" y="3" width="144" height="144" fill="none" stroke={INK} strokeWidth="2" strokeDasharray="6 5" />
      </g>
    ),
  },
  daily: {
    back: SUN, lines: ['5'], size: 210, y: 252, fill: TOMATO, edge: WHITE, note: INK,
    art: (
      <>
        <path d={rays(120, 176, 24, 400, 3)} fill="#ffe07a" />
        <path d={star(120, 178, 24, 108, 96, 0)} fill={INK} />
      </>
    ),
  },
};

export const wrapperColor = (theme: ThemeId | 'daily'): string => DESIGNS[theme].back;

/** As much as goes on one line of a pack. Chinese and Japanese letters take up twice the room. */
function fit(text: string): string {
  const letters = [...text];
  let room = 28;
  const end = letters.findIndex((letter) => (room -= letter > '\u2e7f' ? 2 : 1) < 0);
  return end === -1 ? text : `${letters.slice(0, end - 1).join('').trimEnd()}…`;
}

/** A sealed pack. `piece` renders just the torn-off strip or what is left under it. */
export function Wrapper({ theme, note, piece, className, style }: {
  theme: ThemeId | 'daily';
  note?: string;
  piece?: 'strip' | 'body';
  className?: string;
  style?: CSSProperties;
}) {
  const id = useId();
  const design = DESIGNS[theme];
  return (
    <svg
      className={['wrapper', className].filter(Boolean).join(' ')}
      style={{ ...style, ...(piece && { clipPath: piece === 'strip' ? TEAR.strip : TEAR.body }) }}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={`${id}c`}><path d={OUTLINE} /></clipPath>
        <linearGradient id={`${id}g`} x1="0" x2="1" y1="0" y2="0.25">
          <stop offset="0" stopColor="#000" stopOpacity=".28" />
          <stop offset=".07" stopColor="#fff" stopOpacity=".34" />
          <stop offset=".15" stopColor="#fff" stopOpacity="0" />
          <stop offset=".58" stopColor="#fff" stopOpacity="0" />
          <stop offset=".68" stopColor="#fff" stopOpacity=".22" />
          <stop offset=".73" stopColor="#fff" stopOpacity=".04" />
          <stop offset=".92" stopColor="#000" stopOpacity=".04" />
          <stop offset="1" stopColor="#000" stopOpacity=".34" />
        </linearGradient>
        <pattern id={`${id}p`} width="5" height="24" patternUnits="userSpaceOnUse">
          <rect width="2.5" height="24" fill="#000" opacity=".16" />
          <rect x="2.5" width="1" height="24" fill="#fff" opacity=".35" />
        </pattern>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width={W} height={H} fill={design.back} />
        {design.art}
        <g transform={design.tilt ? `rotate(${design.tilt} 120 ${design.y})` : undefined} fontFamily="Shrikhand" textAnchor="middle">
          {design.lines.map((line, index) => (
            <text
              key={line} x="120" y={design.y + index * design.size * 0.86} fontSize={design.size}
              fill={design.fill} stroke={design.edge} strokeWidth={design.size > 70 ? 13 : 8} strokeLinejoin="round" paintOrder="stroke"
            >
              {line}
            </text>
          ))}
        </g>
        <text x="120" y="305" textAnchor="middle" fontFamily="Archivo Variable" fontWeight="750" fontSize="13" fill={design.note}>
          {note ? fit(note) : '5 picture cards'}
        </text>
        <rect width={W} height="24" fill={`url(#${id}p)`} />
        <rect y={H - 24} width={W} height="24" fill={`url(#${id}p)`} />
        <path d={`M0 24.5h${W}M0 ${H - 24.5}h${W}`} stroke="#000" strokeOpacity=".22" />
        <rect width={W} height={H} fill={`url(#${id}g)`} />
        <path d="M20 40c14 40 6 120 14 190M214 60c-12 60-4 130-10 210" stroke="#fff" strokeOpacity=".16" strokeWidth="5" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** One ragged line, shared by both halves so they match where they came apart. */
const TEAR = (() => {
  const edge = Array.from({ length: 21 }, (_, i) => [i * 5, 10.5 + Math.sin(i * 2.3) * 0.9 + (i % 3 ? 0.5 : -0.7)] as const);
  const points = (list: readonly (readonly [number, number])[]) => list.map(([x, y]) => `${x}% ${y.toFixed(2)}%`).join(', ');
  return {
    strip: `polygon(0% 0%, 100% 0%, ${points([...edge].reverse())})`,
    body: `polygon(${points(edge)}, 100% 100%, 0% 100%)`,
  };
})();
