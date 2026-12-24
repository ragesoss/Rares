/**
 * The rules of Rares. Pure functions only: the server, the browser, the tests and the
 * simulation all share this file, so there is one definition of how the game works.
 */

export const PACK_SIZE = 5;
export const TABLE_SIZE = 3;

/**
 * Rarity is literal. A card climbs one tier each time somebody keeps it out of a pack of
 * five without knowing anything about it, so a Rare has survived two packs (1 in 25), a
 * Legendary four (1 in 625). Worth multiplies by five to match.
 */
export const TIERS = [
  { id: 0, name: 'Common', odds: 1, worth: 0 },
  { id: 1, name: 'Uncommon', odds: 5, worth: 1 },
  { id: 2, name: 'Rare', odds: 25, worth: 5 },
  { id: 3, name: 'Epic', odds: 125, worth: 25 },
  { id: 4, name: 'Legendary', odds: 625, worth: 125 },
  { id: 5, name: 'Mythic', odds: 3125, worth: 625 },
] as const;

export const TIER = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5 } as const;

/** Legendaries leave the packs. The only way up from there is to win a Daily Five. */
export const TOP_PACK_TIER = TIER.epic;

export const tierName = (tier: number): string => TIERS[clampTier(tier)]!.name;
export const worth = (tier: number): number => TIERS[clampTier(tier)]!.worth;
const clampTier = (tier: number) => Math.max(0, Math.min(TIERS.length - 1, Math.trunc(tier)));

/**
 * Why somebody kept a card. One tap at the end of a pack answers two questions at once:
 * was the winner actually worth keeping, and what is it good for?
 */
export const REACTIONS = [
  { id: 'beautiful', name: 'Beautiful' },
  { id: 'strange', name: 'Strange' },
  { id: 'funny', name: 'Funny' },
  { id: 'moving', name: 'Moving' },
  { id: 'fascinating', name: 'Fascinating' },
] as const;

export type Reaction = (typeof REACTIONS)[number]['id'];

export const isReaction = (value: unknown): value is Reaction =>
  REACTIONS.some((reaction) => reaction.id === value);

/** 0 keeps the card already in hand; 1 swaps it for the new one. */
export type Choice = 0 | 1;

export interface Duel {
  round: number;
  champion: number;
  challenger: number;
  winner: number;
}

export const isChoiceList = (value: unknown): value is Choice[] =>
  Array.isArray(value) && value.length === PACK_SIZE - 1 && value.every((choice) => choice === 0 || choice === 1);

/** Winner stays on: turn four taps into four head-to-head results and one survivor. */
export function replay(cards: readonly number[], choices: readonly Choice[]): { duels: Duel[]; kept: number } {
  if (cards.length !== choices.length + 1) throw new RangeError('A pack needs one fewer choice than it has cards');
  let champion = cards[0]!;
  const duels = choices.map((choice, index) => {
    const challenger = cards[index + 1]!;
    const winner = choice === 0 ? champion : challenger;
    const duel = { round: index + 1, champion, challenger, winner };
    champion = winner;
    return duel;
  });
  return { duels, kept: champion };
}

/** Points a holder gains when a card moves between tiers. */
export const climbPoints = (from: number, to: number): number => Math.max(0, worth(to) - worth(from));

/** Keeping anything at all is worth one point. */
export const KEEP_POINTS = 1;

/** Everybody who picked the winner of a Daily Five gets the same flat bonus. */
export const DAILY_WIN_POINTS = 10;

/** Below this many plays a Daily Five has no winner; its cards go back into play. */
export const MIN_DAILY_PLAYS = 3;

/** Packs finished faster than this were not looked at. They are recorded but don't move cards. */
export const MIN_PACK_MS = 3_000;

export const RANKS = [
  { at: 0, name: 'Browser' },
  { at: 10, name: 'Picker' },
  { at: 50, name: 'Scout' },
  { at: 250, name: 'Collector' },
  { at: 1_250, name: 'Curator' },
  { at: 6_250, name: 'Connoisseur' },
  { at: 31_250, name: 'Keeper of the Commons' },
] as const;

export function rankFor(points: number): { name: string; at: number; next: { name: string; at: number } | null } {
  let index = 0;
  while (index + 1 < RANKS.length && points >= RANKS[index + 1]!.at) index++;
  const next = RANKS[index + 1];
  return { ...RANKS[index]!, next: next ? { ...next } : null };
}

/** A Daily Five belongs to a UTC date, so everyone on Earth gets the same one. */
export const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
export const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, days: number): string => dayOf(dayStart(day) + days * 86_400_000);

/** Monday 00:00 UTC of the week containing `time`. */
export function weekStart(time: number): number {
  const midnight = dayStart(dayOf(time));
  const weekday = (new Date(midnight).getUTCDay() + 6) % 7;
  return midnight - weekday * 86_400_000;
}

/**
 * How good somebody's eye is: how often cards they found go on to win their next pack in
 * front of a stranger, relative to the one-in-five a coin-flipper would manage.
 */
export function eyeScore(judged: number, won: number): number | null {
  if (judged < 10) return null;
  return won / judged / (1 / PACK_SIZE);
}

/** Commons serves thumbnails at fixed widths and rejects anything else. */
export const THUMB_STEPS = [250, 330, 500, 960, 1280, 1920] as const;

export interface ImageSource {
  /** Thumbnail URL with `{w}` where the width goes, or null when the original is the only size. */
  thumb: string | null;
  original: string;
  width: number;
}

/** The smallest standard thumbnail at least `want` pixels wide, or the original if there isn't one. */
export function imageUrl(source: ImageSource, want: number): string {
  if (!source.thumb) return source.original;
  const usable = THUMB_STEPS.filter((step) => step < source.width);
  if (usable.length === 0) return source.original;
  const step = usable.find((width) => width >= want) ?? usable[usable.length - 1]!;
  return source.thumb.replaceAll('{w}', String(step));
}
