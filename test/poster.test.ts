import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { POSTER, type PosterOptions, createPoster, drawPoster } from '../src/server/poster.ts';
import { card, createWorld, stockWorld } from './helpers.ts';

const art = `${import.meta.dirname}/../data/poster.jpg`;
/** A picture in one color. */
const plain = (width: number, height: number, [r, g, b]: [number, number, number]): Uint8Array => {
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set([r, g, b, 255], at);
  return new Uint8Array(jpeg.encode({ width, height, data }, 90).data);
};
const COLORS: [number, number, number][] = [[200, 30, 30], [30, 160, 60], [40, 60, 200], [220, 200, 40], [30, 30, 30]];
const files = [[500, 333], [500, 500], [330, 500], [500, 120], [400, 300]].map(([width, height], index) => plain(width!, height!, COLORS[index]!));

describe('the picture for a link', () => {
  let poster: { width: number; height: number; data: Uint8Array };
  beforeAll(() => void (poster = jpeg.decode(drawPoster(readFileSync(art), files), { useTArray: true })));
  const share = (color: readonly number[], slack = 24) => {
    let count = 0;
    for (let at = 0; at < poster.data.length; at += 4) if (color.every((value, channel) => Math.abs(poster.data[at + channel]! - value) < slack)) count++;
    return count / (poster.data.length / 4);
  };

  it('has the size that chats like', () => expect(poster).toMatchObject(POSTER));
  it('shows all five, equally large, with a number on each', () => {
    const shares = COLORS.map((color) => share(color));
    for (const seen of shares) expect(seen).toBeGreaterThan(0.05);
    expect(Math.max(...shares) / Math.min(...shares)).toBeLessThan(1.25);
    // Five tomato discs, and the name in the same color.
    expect(share([240, 69, 44])).toBeGreaterThan(0.015);
    expect(share([255, 158, 196], 12)).toBeGreaterThan(0.3);
  });
});

describe('making them', () => {
  /** Drawing takes a while, and what comes out has been looked at above. */
  const draw = async () => new Uint8Array(20_000);
  const setUp = (answer: (url: string) => Response, options: Partial<PosterOptions> = {}) => {
    const asked: string[] = [];
    const world = createWorld();
    stockWorld(world);
    const cards = [1, 2, 3, 4, 5].map((id) => card(world, id));
    const get = (async (url: string) => (asked.push(url), answer(url))) as unknown as typeof fetch;
    return { asked, cards, world, poster: createPoster({ art, userAgent: 'test', fetch: get, draw, ...options }) };
  };
  const picture = () => new Response(files[0]! as Uint8Array<ArrayBuffer>);

  it('happens once for the same five, however many ask at the same time', async () => {
    const { asked, cards, poster } = setUp(picture);
    const [a, b] = await Promise.all([poster(cards), poster(cards)]);
    expect(a).toBe(b);
    expect(asked).toHaveLength(5);
    expect(asked[0]).toContain('/500px-');
    await poster(cards.toReversed());
    expect(asked).toHaveLength(10);
  });

  it('happens one after the other, and not at all for somebody at the end of a long line', async () => {
    let [now, most] = [0, 0];
    const world = createWorld();
    stockWorld(world);
    const five = (index: number) => [1, 2, 3, 4, 5].map((id) => card(world, index * 5 + id));
    const get = (async () => {
      most = Math.max(most, ++now);
      await new Promise((next) => setTimeout(next, 1));
      now--;
      return picture();
    }) as unknown as typeof fetch;
    const poster = createPoster({ art, userAgent: 'test', fetch: get, draw });
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => poster(five(index))));
    expect(most).toBe(1);
    expect(results.map((result) => result.status)).toEqual([...Array.from({ length: 8 }, () => 'fulfilled'), 'rejected', 'rejected']);
    // Nobody holds that against them once the line is gone.
    await expect(poster(five(9))).resolves.toBeInstanceOf(Uint8Array);
  });

  it('leaves the game to go on meanwhile', async () => {
    const { cards, poster } = setUp(picture, { draw: undefined });
    const start = performance.now();
    let [longest, before] = [0, start];
    const others = setInterval(() => {
      const now = performance.now();
      [longest, before] = [Math.max(longest, now - before), now];
    }, 5);
    const drawn = await poster(cards);
    const [end] = [performance.now(), clearInterval(others)];
    expect(jpeg.decode(drawn, { useTArray: true })).toMatchObject(POSTER);
    // However slow this machine is, nobody had to wait for more than a small part of it.
    expect(Math.max(longest, end - before)).toBeLessThan((end - start) / 2);
  });

  it('is tried again after it failed, but not at once', async () => {
    vi.useFakeTimers();
    try {
      let up = false;
      const { asked, cards, poster } = setUp(() => (up ? picture() : new Response('', { status: 429 })));
      await expect(poster(cards)).rejects.toThrow('429');
      up = true;
      vi.advanceTimersByTime(60_000);
      await expect(poster(cards)).rejects.toThrow('429');
      expect(asked).toHaveLength(1);
      vi.advanceTimersByTime(300_000);
      expect((await poster(cards)).length).toBeGreaterThan(10_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is forgotten when there are too many, longest unused first', async () => {
    const { asked, cards, poster } = setUp(picture, { memory: 2 });
    const [a, b, c] = [cards, cards.toReversed(), cards.toSpliced(0, 2, cards[1]!, cards[0]!)];
    for (const five of [a, b, a, c]) await poster(five);
    expect(asked).toHaveLength(15);
    await poster(a);
    expect(asked).toHaveLength(15);
    await poster(b);
    expect(asked).toHaveLength(20);
  });
});
