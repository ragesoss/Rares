/**
 * Puts pictures on the table: whole, in order, and all equally large, whatever their shape. In a row of
 * equal heights a wide picture gets more room than a tall one, and people keep the big one. Used on the
 * page, in link previews and in the picture people post.
 */

export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

const sum = (numbers: readonly number[]) => numbers.reduce((total, number) => total + number, 0);

/** Between every two pictures there either is a new row or there isn't: one bit each. */
function split(ratios: readonly number[], breaks: number): number[][] {
  const rows: number[][] = [[]];
  ratios.forEach((ratio, index) => {
    if (index > 0 && breaks & (1 << (index - 1))) rows.push([]);
    rows.at(-1)!.push(ratio);
  });
  return rows;
}

/** How large they can be in these rows: the side of the square that each of them has the area of. */
const sideOf = (rows: number[][], width: number, height: number, gap: number): number => Math.min(
  ...rows.map((row) => (width - gap * (row.length - 1)) / sum(row.map(Math.sqrt))),
  (height - gap * (rows.length - 1)) / sum(rows.map((row) => 1 / Math.sqrt(Math.min(...row)))),
);

/**
 * Of every way to break them into rows, take the one that lets them be largest. If others are nearly as good,
 * take the most even one: a picture that has a row to itself gets more looks than the rest. And whoever has
 * already seen them in some rows shouldn't have to find them again for a little more room.
 */
export function breakRows(ratios: readonly number[], width: number, height: number, gap: number, before?: number): number {
  const ways = Array.from({ length: 2 ** (ratios.length - 1) }, (_, breaks) => {
    const rows = split(ratios, breaks);
    const lengths = rows.map((row) => sum(row.map(Math.sqrt)));
    return { breaks, side: sideOf(rows, width, height, gap), even: Math.min(...lengths) / Math.max(...lengths) };
  });
  const largest = Math.max(...ways.map((way) => way.side));
  if (before !== undefined && (ways[before]?.side ?? 0) > largest * 0.85) return before;
  return ways.filter((way) => way.side >= largest * 0.95).sort((a, b) => b.even - a.even)[0]!.breaks;
}

export function arrange(ratios: readonly number[], width: number, height: number, gap: number, breaks?: number): Place[] {
  if (ratios.length === 0) return [];
  const rows = split(ratios, breaks ?? breakRows(ratios, width, height, gap));
  const side = sideOf(rows, width, height, gap);
  const tallest = rows.map((row) => side / Math.sqrt(Math.min(...row)));
  const between = Math.max(gap, (height - sum(tallest)) / (rows.length + 1));
  let y = (height - sum(tallest) - between * (rows.length - 1)) / 2;
  return rows.flatMap((row, index) => {
    const widths = row.map((ratio) => side * Math.sqrt(ratio));
    const space = Math.max(gap, (width - sum(widths)) / (row.length + 1));
    let x = (width - sum(widths) - space * (row.length - 1)) / 2;
    const places = row.map((ratio, at): Place => {
      const tall = side / Math.sqrt(ratio);
      const place = { x, y: y + (tallest[index]! - tall) / 2, width: widths[at]!, height: tall };
      x += place.width + space;
      return place;
    });
    y += tallest[index]! + between;
    return places;
  });
}

/** Panoramas and pillars are trimmed a little on the table, or they'd take the room of two. */
export const tableRatio = ({ width, height }: { width: number; height: number }): number => Math.min(1.9, Math.max(0.62, width / height));

/** How far each lies from straight, in degrees. Nobody puts pictures down with a ruler. */
export const TILTS = [-1.8, 1.4, 1.2, -1.1, 1.6] as const;
