/** A guess that hasn't been handed in yet: a picture, or no idea. */
export type Guess = number | 'pass';
export type Guesses = ReadonlyMap<string, Guess>;

const KEY = 'rares-guesses';
let drafts = new Map<string, [who: string, guess: Guess][]>();
try {
  drafts = new Map(JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as [string, [string, Guess][]][]);
} catch {
  // Storage can be blocked, and then guesses are gone when the page is.
}

/** Guesses outlive a reload, because phones throw out pages that nobody is looking at. */
export const draftOf = (round: string): Guesses => new Map(drafts.get(round));

export function setDraft(round: string, guesses: Guesses): void {
  if (guesses.size > 0) drafts.set(round, [...guesses]);
  else drafts.delete(round);
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...drafts]));
  } catch {
    // They still hold until the page is gone.
  }
}
