import { describe, expect, it } from 'vitest';
import type { NewCard } from '../src/server/commons.ts';
import type { HouseFive } from '../src/server/hosts.ts';
import { readLines } from '../src/server/site.ts';
import { HOST_LIMITS, REACTIONS } from '../src/shared/rules.ts';

const days = readLines<HouseFive>('house.ndjson');
const starter = readLines<NewCard>('starter.ndjson');
const preview = readLines<NewCard>('preview.ndjson');

describe('the days that come with the game', () => {
  it('are numbered from one, and there are two weeks of them', () => {
    expect(days.map((day) => day.number)).toEqual(Array.from({ length: 14 }, (_, index) => index + 1));
  });

  it.each(days)('day $number has one of each kind, a favorite and a hint', ({ cards, kept, hint }) => {
    expect(cards.map((card) => card.kind).toSorted()).toEqual(REACTIONS.map((reaction) => reaction.id).toSorted());
    expect(cards.map((card) => card.id)).toContain(kept);
    expect(new Set(cards.map((card) => card.author)).size).toBe(5);
    expect(hint).toMatch(/^.{8,}[.?!]$/);
    expect(hint.length).toBeLessThanOrEqual(HOST_LIMITS.hint);
  });

  it.each(days.flatMap((day) => day.cards))('$name has a story, a source for it and a description', (card) => {
    expect(card.story.split(' ').length).toBeGreaterThanOrEqual(35);
    expect(card.story.length).toBeLessThanOrEqual(HOST_LIMITS.story);
    expect(card.alt).toMatch(/^.{20,}\.$/);
    expect(card.alt.length).toBeLessThanOrEqual(HOST_LIMITS.alt);
    expect(new URL(card.source!).protocol).toBe('https:');
    expect(card.author && card.license).toBeTruthy();
    // Curly quotes everywhere, and no leftovers from Commons.
    expect([card.name, card.story, card.alt, card.author, card.description].join(' ')).not.toMatch(/<|&\w+;/);
    expect([card.name, card.story, card.alt].join(' ')).not.toMatch(/['"]/);
  });

  it('show nobody the same picture twice', () => {
    const seen = days.flatMap((day) => day.cards.map((card) => card.id));
    expect(new Set(seen).size).toBe(seen.length);
    const others = new Set([...starter, ...preview].map((card) => card.id));
    expect(seen.filter((id) => others.has(id))).toEqual([]);
    expect(new Set(starter.map((card) => card.id)).size).toBe(starter.length);
    // A card with a day of its own never turns up in a pack.
    expect([...starter, ...preview].filter((card) => card.launch)).toEqual([]);
  });
});
