import { describe, expect, it } from 'vitest';
import {
  TIERS, addDays, addressOf, climbPoints, dayOf, dayStart, eyeScore, imageUrl, isChoiceList, isDay, rankFor, replay, tidyLine, tidyText, weekStart, worth,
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
  it('turn over at eight in the morning UTC, when it’s night in America and breakfast in Europe', () => {
    expect(dayOf(Date.parse('2027-01-01T07:59:59Z'))).toBe('2026-12-31');
    expect(dayOf(Date.parse('2027-01-01T08:00:00Z'))).toBe('2027-01-01');
    expect(new Date(dayStart('2027-01-01')).toISOString()).toBe('2027-01-01T08:00:00.000Z');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });
  it('weeks start on Monday', () => {
    expect(dayOf(weekStart(Date.parse('2026-06-07T23:00:00Z')))).toBe('2026-06-01');
    expect(dayOf(weekStart(Date.parse('2026-06-01T08:00:00Z')))).toBe('2026-06-01');
    expect(dayOf(weekStart(Date.parse('2026-06-01T07:00:00Z')))).toBe('2026-05-25');
  });
  it('are told from other text by looking like one that exists', () => {
    expect(['2026-06-01', '2026-02-30', '2026-6-1', 'today', '2026-06-01x'].map(isDay)).toEqual([true, false, false, false, false]);
  });
});

describe('what people type', () => {
  it.each([
    ['  Dana  ', 'Dana'], ['one\ntwo\t three', 'one two three'], ['\u202eevil\u202c', 'evil'], ['👩‍👩‍👧 us', '👩‍👩‍👧 us'], ['e\u0301', 'é'],
    ['', null], ['\u200b \u2060', null], ['\u200d', null], [42, null], [undefined, null],
  ])('comes out fit to print: %j', (typed, printed) => {
    expect(tidyLine(typed, 20)).toBe(printed);
  });
  it('is cut between characters, not through one', () => {
    expect(tidyLine('🐝🐝🐝', 2)).toBe('🐝🐝');
  });
});

describe('a story somebody typed', () => {
  it('keeps its paragraphs, and nothing else that is odd', () => {
    expect(tidyText('  One day.\r\n\n\n\tThe  next.\u202e \n \n', 600)).toBe('One day.\nThe next.');
    expect([tidyText(' \n ', 600), tidyText(7, 600), tidyText('One\nTwo', 4), tidyText('One\nTwo', 5)]).toEqual([null, null, 'One', 'One\nT']);
  });
});

it.each([
  ['https://mia.example/boats', 'https://mia.example/boats'], ['mia.example', 'https://mia.example/'], [' www.mia.example/a b ', null],
  ['http://mia.example', 'http://mia.example/'], ['mia', null], ['mia.', null], ['https://', null], ['', null], ['javascript:alert(1)', null], ['mia@mia.example', null],
  ['https://mia%.example', null], ['https://www.wikipedia.org@mia.example', null],
])('takes “%s” for %s when a host types it as their site', (typed, address) => expect(addressOf(typed)).toBe(address));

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
