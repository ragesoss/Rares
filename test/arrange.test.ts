import { describe, expect, it } from 'vitest';
import { type Place, arrange, breakRows, tableRatio } from '../src/shared/arrange.ts';

const FIVE = [1.5, 1.5, 0.7, 0.75, 1.3];
const side = (places: Place[]) => Math.sqrt(places[0]!.width * places[0]!.height);

describe('putting pictures on the table', () => {
  it.each([
    ['a phone', 360, 470, FIVE], ['a wide screen', 1100, 520, FIVE], ['a poster', 980, 850, FIVE], ['five panoramas', 360, 500, [1.9, 1.9, 1.9, 1.9, 1.9]],
    ['five pillars', 1200, 300, [0.62, 0.62, 0.62, 0.62, 0.62]], ['one', 300, 300, [1.5]], ['a sliver', 60, 600, FIVE],
  ])('keeps them whole, apart, equally large, and on it: %s', (_, width, height, ratios) => {
    const places = arrange(ratios, width, height, 10);
    expect(places).toHaveLength(ratios.length);
    places.forEach((place, index) => {
      expect(place.width / place.height).toBeCloseTo(ratios[index]!, 6);
      expect(place.width * place.height).toBeCloseTo(side(places) ** 2, 4);
      expect(place.x).toBeGreaterThanOrEqual(-0.001);
      expect(place.y).toBeGreaterThanOrEqual(-0.001);
      expect(place.x + place.width).toBeLessThanOrEqual(width + 0.001);
      expect(place.y + place.height).toBeLessThanOrEqual(height + 0.001);
      for (const other of places.slice(index + 1)) {
        const apart = Math.max(other.x - place.x - place.width, place.x - other.x - other.width, other.y - place.y - place.height, place.y - other.y - other.height);
        expect(apart).toBeGreaterThanOrEqual(9.999);
      }
    });
  });
  it('goes left to right, top to bottom', () => {
    const places = arrange(FIVE, 360, 470, 10);
    for (const [index, place] of places.slice(1).entries()) {
      const before = places[index]!;
      const sameRow = Math.abs(place.y + place.height / 2 - before.y - before.height / 2) < 0.001;
      expect(sameRow ? place.x > before.x : place.y > before.y).toBe(true);
    }
  });
  it('makes them as large as they can be', () => {
    expect(side(arrange(FIVE, 360, 470, 10))).toBeGreaterThan(140);
    // On a wide screen they go side by side.
    expect(new Set(arrange(FIVE, 1200, 240, 10).map((place) => Math.round(place.y + place.height / 2))).size).toBe(1);
  });
  /** How many there are in each row. */
  const rows = (places: Place[]) => {
    const middles = places.map((place) => Math.round(place.y + place.height / 2));
    return [...new Set(middles)].map((middle) => middles.filter((other) => other === middle).length);
  };
  it('gives none of them a row to itself if it doesn’t have to', () => {
    // One and four would be just as large here, but then the first would get most of the looks.
    for (const [width, height] of [[1180, 500], [1100, 620], [360, 330], [980, 850]] as const) expect(Math.min(...rows(arrange(FIVE, width, height, 20)))).toBeGreaterThan(1);
  });
  it('leaves them where they are when the room changes a little', () => {
    const before = breakRows(FIVE, 1180, 500, 34);
    expect(rows(arrange(FIVE, 1180, 500, 34, before))).toEqual([2, 3]);
    // From scratch it would be one row now.
    expect(rows(arrange(FIVE, 1180, 420, 34))).toEqual([5]);
    expect(breakRows(FIVE, 1180, 420, 34, before)).toBe(before);
    // But not at any price.
    expect(breakRows(FIVE, 1180, 240, 34, before)).toBe(0);
    // And it's no use when there are fewer than before.
    expect(breakRows(FIVE.slice(0, 2), 1180, 420, 34, 0b1010)).toBe(0);
  });
  it('has nothing to do for nothing', () => expect(arrange([], 100, 100, 5)).toEqual([]));
  it('trims only what would squeeze the others', () => {
    expect([{ width: 3, height: 2 }, { width: 9, height: 2 }, { width: 1, height: 3 }].map(tableRatio)).toEqual([1.5, 1.9, 0.62]);
  });
});
