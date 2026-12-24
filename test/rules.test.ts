import { describe, expect, it } from 'vitest';
import {
  TIERS, addDays, climbPoints, dayOf, eyeScore, imageUrl, isChoiceList, rankFor, replay, weekStart, worth,
} from '../src/shared/rules.ts';

describe('replaying a pack', () => {
  it('keeps the winner on the table', () => {
    const { duels, kept } = replay([10, 20, 30, 40, 50], [1, 0, 0, 1]);
    expect(kept).toBe(50);
    expect(duels.map((duel) => [duel.champion, duel.challenger, duel.winner])).toEqual([
      [10, 20, 20], [20, 30, 20], [20, 40, 20], [20, 50, 50],
    ]);
  });
  it('refuses the wrong number of choices', () => {
    expect(() => replay([1, 2, 3], [0])).toThrow(RangeError);
    expect(isChoiceList([0, 1, 0])).toBe(false);
    expect(isChoiceList([0, 1, 0, 2])).toBe(false);
    expect(isChoiceList([0, 1, 0, 1])).toBe(true);
  });
});

describe('tiers', () => {
  it('get five times rarer and five times more valuable each step', () => {
    for (let tier = 2; tier < TIERS.length; tier++) {
      expect(TIERS[tier]!.odds / TIERS[tier - 1]!.odds).toBe(5);
      expect(worth(tier) / worth(tier - 1)).toBe(5);
    }
  });
  it('pay holders the difference, never less than nothing', () => {
    expect(climbPoints(1, 2)).toBe(4);
    expect(climbPoints(1, 5)).toBe(624);
    expect(climbPoints(5, 1)).toBe(0);
  });
});

describe('ranks', () => {
  it('start at the bottom and know what is next', () => {
    expect(rankFor(0)).toMatchObject({ name: 'Browser', next: { name: 'Picker', at: 10 } });
    expect(rankFor(249).name).toBe('Scout');
    expect(rankFor(1e9)).toMatchObject({ next: null });
  });
});

describe('days', () => {
  it('turn over at midnight UTC', () => {
    expect(dayOf(Date.parse('2026-12-31T23:59:59Z'))).toBe('2026-12-31');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('weeks start on Monday', () => {
    expect(dayOf(weekStart(Date.parse('2026-06-07T23:00:00Z')))).toBe('2026-06-01');
    expect(dayOf(weekStart(Date.parse('2026-06-01T00:00:00Z')))).toBe('2026-06-01');
  });
});

it('only calls somebody a good judge once there is enough to go on', () => {
  expect(eyeScore(9, 9)).toBeNull();
  expect(eyeScore(20, 8)).toBeCloseTo(2);
});

describe('image sizes', () => {
  const source = { thumb: 'https://x/{w}px-a.jpg', original: 'https://x/a.jpg', width: 1500 };
  it('only asks Commons for widths it serves', () => {
    expect(imageUrl(source, 700)).toBe('https://x/960px-a.jpg');
    expect(imageUrl(source, 5000)).toBe('https://x/1280px-a.jpg');
  });
  it('falls back to the original when there is no smaller thumbnail', () => {
    expect(imageUrl({ ...source, width: 240 }, 700)).toBe('https://x/a.jpg');
    expect(imageUrl({ ...source, thumb: null }, 700)).toBe('https://x/a.jpg');
  });
});
