/**
 * The rules of Rare Commons. Pure functions only: the server, the browser, the tests and the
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

/** Legendaries leave the packs. The only way up from there is to be everyone's favourite of Today's five. */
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

/** Everybody who kept the picture that wins the day gets the same flat bonus. */
export const DAILY_WIN_POINTS = 10;

/** Below this many plays a day has no winner; its cards go back into play. */
export const MIN_DAILY_PLAYS = 3;

/** Nobody has looked at five pictures sooner than this. Such a pick stands, but isn't counted. */
export const MIN_LOOK_MS = 1_500;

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

/**
 * Today's five is the same five for everyone on Earth, and the next one arrives at 08:00 UTC: midnight
 * in California, breakfast in Europe, early afternoon in India. At midnight UTC it would change in the
 * middle of an American evening, with half a family still to play.
 */
const TURNOVER = 8 * 3_600_000;
const DAY = 86_400_000;

/** A day goes by the date on which it starts. */
export const dayOf = (time: number): string => new Date(time - TURNOVER).toISOString().slice(0, 10);
export const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) + TURNOVER;
export const addDays = (day: string, days: number): string => dayOf(dayStart(day) + days * DAY);
export const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;

/** When the week that `time` falls in began, on a Monday. */
export function weekStart(time: number): number {
  const day = dayOf(time);
  const weekday = (new Date(day).getUTCDay() + 6) % 7;
  return dayStart(addDays(day, -weekday));
}

/** A group is people who know each other. Anything bigger is an audience, and that is what a link of your own is for. */
export const GROUP_SIZE = 20;
export const GROUPS_EACH = 8;

/** Friends go by a name of their own choosing and one of this many colours. */
export const NICKNAME_LENGTH = 20;
export const GROUP_NAME_LENGTH = 32;
export const COLOURS = 8;

/** How much a host can say, in characters. */
export const HOST_LIMITS = { name: 40, about: 120, hint: 120, url: 300, story: 600, alt: 250 } as const;

/** What somebody typed, fit to print on one line. Null when there is nothing to see. */
export function tidyLine(text: unknown, limit: number): string | null {
  if (typeof text !== 'string') return null;
  const line = text
    .normalize('NFC')
    // Invisible characters can turn the rest of a page back to front. Two of them hold emoji and some alphabets together.
    .replace(/(?![\u200c\u200d])\p{Cf}/gu, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim();
  const cut = [...line].slice(0, limit).join('').trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(cut) ? cut : null;
}

/** The same for something longer, where every new line starts a paragraph. */
export function tidyText(text: unknown, limit: number): string | null {
  if (typeof text !== 'string') return null;
  const paragraphs = text.split('\n').flatMap((line) => tidyLine(line, limit) ?? []);
  return [...paragraphs.join('\n')].slice(0, limit).join('').trim() || null;
}

/** What somebody typed as an address, read the way a browser would: "example.org" will do. Null if it isn't one, or not yet. */
export function addressOf(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^\w+:/.test(text) ? text : `https://${text}`);
    const isSite = /^https?:$/.test(url.protocol) && /[^.]\.[^.]{2,}$/.test(url.hostname);
    // With a name in front of the site it's an email address, or a trick.
    return isSite && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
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
