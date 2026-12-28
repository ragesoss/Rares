/**
 * The picture that comes with a link: five numbered prints, and next to them the question. Drawn pixel by
 * pixel in plain JavaScript, so the server needs neither a browser nor anything compiled. Setting type is
 * beyond that, so the words and the numbers are ready-made: `scripts/art.ts` draws them.
 */
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import jpeg from 'jpeg-js';
import { type Place, TILTS, arrange, tableRatio } from '../shared/arrange.ts';
import { imageUrl } from '../shared/rules.ts';
import type { CardRow } from './db.ts';

interface Pixels {
  width: number;
  height: number;
  /** Red, green and blue, one byte each. */
  data: Uint8Array;
}

export const POSTER = { width: 1200, height: 630 };
/** Where the prints go. The words are to the left of it. */
const TABLE = { x: 392, y: 34, width: 774, height: 566, gap: 26 };
const BORDER = 9;
/** Number discs, in a strip below the words in the ready-made picture. */
export const DISC = { size: 96, radius: 37 };

const decode = (file: Uint8Array): Pixels => jpeg.decode(file, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 12, maxMemoryUsageInMB: 160 });

/** Shrink a picture to exactly this size, averaging what falls together, and trim what doesn't fit the shape. */
function shrink(from: Pixels, width: number, height: number): Pixels {
  const scale = Math.min(from.width / width, from.height / height);
  const [left, top] = [(from.width - width * scale) / 2, (from.height - height * scale) / 2];
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const [y0, y1] = span(top + y * scale, scale, from.height);
    for (let x = 0; x < width; x++) {
      const [x0, x1] = span(left + x * scale, scale, from.width);
      let [r, g, b] = [0, 0, 0];
      for (let row = y0; row < y1; row++) {
        for (let at = (row * from.width + x0) * 3, end = (row * from.width + x1) * 3; at < end; at += 3) {
          r += from.data[at]!;
          g += from.data[at + 1]!;
          b += from.data[at + 2]!;
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      data.set([r / count, g / count, b / count], (y * width + x) * 3);
    }
  }
  return { width, height, data };
}

/** The whole pixels that a stretch of this length covers, at least one. */
function span(start: number, length: number, limit: number): [number, number] {
  const first = Math.min(limit - 1, Math.max(0, Math.round(start)));
  return [first, Math.min(limit, Math.max(first + 1, Math.round(start + length)))];
}

/** How far a point is outside a rectangle with round corners, around the origin. Negative inside. */
function outside(x: number, y: number, halfWidth: number, halfHeight: number, radius: number): number {
  const [dx, dy] = [Math.abs(x) - halfWidth + radius, Math.abs(y) - halfHeight + radius];
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

const cover = (distance: number) => Math.min(1, Math.max(0, 0.5 - distance));

function blend(to: Pixels, at: number, r: number, g: number, b: number, alpha: number): void {
  to.data[at] = to.data[at]! + (r - to.data[at]!) * alpha;
  to.data[at + 1] = to.data[at + 1]! + (g - to.data[at + 1]!) * alpha;
  to.data[at + 2] = to.data[at + 2]! + (b - to.data[at + 2]!) * alpha;
}

/** One print, with its white edge and its shadow, a little askew. */
function lay(canvas: Pixels, print: Pixels, place: Place, tilt: number): void {
  const [cx, cy] = [place.x + place.width / 2, place.y + place.height / 2];
  const [sin, cos] = [Math.sin((tilt * Math.PI) / 180), Math.cos((tilt * Math.PI) / 180)];
  const [halfWidth, halfHeight] = [place.width / 2, place.height / 2];
  const reach = Math.hypot(halfWidth, halfHeight) + 40;
  for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(POSTER.height, cy + reach); y++) {
    for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(POSTER.width, cx + reach); x++) {
      const [dx, dy] = [x + 0.5 - cx, y + 0.5 - cy];
      const [u, v] = [dx * cos + dy * sin, dy * cos - dx * sin];
      const edge = outside(u, v, halfWidth, halfHeight, 10);
      const at = (y * canvas.width + x) * 3;
      if (edge > -1) {
        const shade = 1 - Math.max(0, outside(u, v - 9, halfWidth, halfHeight, 10)) / 28;
        if (shade > 0) blend(canvas, at, 29, 26, 94, 0.32 * shade * shade);
      }
      const paper = cover(edge);
      if (paper === 0) continue;
      blend(canvas, at, 255, 255, 255, paper);
      const seen = cover(outside(u, v, halfWidth - BORDER, halfHeight - BORDER, 4));
      if (seen === 0) continue;
      // Between the four pixels around it, or edges that aren't quite straight turn into stairs.
      const [px, py] = [u + print.width / 2 - 0.5, v + print.height / 2 - 0.5];
      const [x0, y0] = [Math.min(print.width - 1, Math.max(0, Math.floor(px))), Math.min(print.height - 1, Math.max(0, Math.floor(py)))];
      const [x1, y1] = [Math.min(print.width - 1, x0 + 1), Math.min(print.height - 1, y0 + 1)];
      const [fx, fy] = [Math.min(1, Math.max(0, px - x0)), Math.min(1, Math.max(0, py - y0))];
      const mix = (channel: number) => {
        const pixel = (column: number, row: number) => print.data[(row * print.width + column) * 3 + channel]!;
        return (pixel(x0, y0) * (1 - fx) + pixel(x1, y0) * fx) * (1 - fy) + (pixel(x0, y1) * (1 - fx) + pixel(x1, y1) * fx) * fy;
      };
      blend(canvas, at, mix(0), mix(1), mix(2), seen);
    }
  }
}

/** A number on the corner of a print. */
function mark(canvas: Pixels, art: Pixels, index: number, place: Place): void {
  const [cx, cy] = [Math.max(DISC.radius + 2, place.x + 16), Math.max(DISC.radius + 2, place.y + 14)];
  for (let y = 0; y < DISC.size; y++) {
    for (let x = 0; x < DISC.size; x++) {
      const alpha = cover(Math.hypot(x + 0.5 - DISC.size / 2, y + 0.5 - DISC.size / 2) - DISC.radius);
      const [tx, ty] = [Math.round(cx - DISC.size / 2) + x, Math.round(cy - DISC.size / 2) + y];
      if (alpha === 0 || tx < 0 || ty < 0 || tx >= canvas.width || ty >= canvas.height) continue;
      const from = ((POSTER.height + y) * art.width + index * DISC.size + x) * 3;
      blend(canvas, (ty * canvas.width + tx) * 3, art.data[from]!, art.data[from + 1]!, art.data[from + 2]!, alpha);
    }
  }
}

export function drawPoster(art: Uint8Array, files: readonly Uint8Array[]): Uint8Array {
  const words = decode(art);
  const canvas: Pixels = { ...POSTER, data: words.data.slice(0, POSTER.width * POSTER.height * 3) };
  const pictures = files.map(decode);
  const places = arrange(pictures.map(tableRatio), TABLE.width, TABLE.height, TABLE.gap).map((place) => ({ ...place, x: place.x + TABLE.x, y: place.y + TABLE.y }));
  places.forEach((place, index) => {
    const print = shrink(pictures[index]!, Math.round(place.width) - 2 * BORDER, Math.round(place.height) - 2 * BORDER);
    lay(canvas, print, place, TILTS[index % TILTS.length]!);
  });
  // The numbers go on last, so no neighbor covers one.
  places.forEach((place, index) => mark(canvas, words, index, place));
  const rgba = new Uint8Array(POSTER.width * POSTER.height * 4).fill(255);
  for (let from = 0, to = 0; from < canvas.data.length; from += 3, to += 4) rgba.set(canvas.data.subarray(from, from + 3), to);
  return jpeg.encode({ ...POSTER, data: rgba }, 86).data;
}

export interface PosterOptions {
  /** Where the ready-made words and numbers are. */
  art: string;
  userAgent: string;
  fetch?: typeof fetch;
  draw?: typeof drawAside;
  /** How many to remember. Links from the last few days get looked at over and over. */
  memory?: number;
}

/** Whoever has just been turned down shouldn't be back at the door the next second. */
const PAUSE = 5 * 60_000;
/** A chat gives up on a picture after a few seconds, so there's no point in standing in a longer line than this. */
const LINE = 8;

/** It takes half a second, and the game has a single thread, so everybody would be waiting for it. This borrows another. */
const drawAside = (art: Uint8Array, files: readonly Uint8Array[]): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./poster-worker.ts', import.meta.url), { workerData: { art, files } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('The picture never came')));
  });

export function createPoster({ art, userAgent, fetch: get = fetch, draw = drawAside, memory = 60 }: PosterOptions) {
  const made = new Map<string, Promise<Uint8Array>>();
  /** The last one in line. They are made one after the other, however many are asked for at once. */
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const make = async (cards: readonly CardRow[]): Promise<Uint8Array> => {
    const files: Uint8Array[] = [];
    // One after the other: Wikimedia asks clients not to come running from all sides at once.
    for (const card of cards) {
      const response = await get(imageUrl(card, 500), { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`${card.title}: ${response.status}`);
      files.push(new Uint8Array(await response.arrayBuffer()));
    }
    return draw(readFileSync(art), files);
  };
  return (cards: readonly CardRow[]): Promise<Uint8Array> => {
    const key = cards.map((card) => card.id).join();
    let poster = made.get(key);
    if (!poster) {
      if (waiting >= LINE) return Promise.reject(new Error('Too many pictures at once'));
      waiting++;
      poster = last.then(() => make(cards)).finally(() => waiting--);
      last = poster.catch(() => {});
      const [attempt, forget] = [poster, () => void (made.get(key) === attempt && made.delete(key))];
      attempt.catch(() => setTimeout(forget, PAUSE).unref());
    }
    made.delete(key);
    made.set(key, poster);
    if (made.size > memory) made.delete(made.keys().next().value!);
    return poster;
  };
}
