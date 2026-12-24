import { dayStart } from '../shared/rules.ts';

export const count = (value: number): string => value.toLocaleString('en');
export const plural = (value: number, one: string, many = `${one}s`): string => `${count(value)} ${value === 1 ? one : many}`;
export const percent = (share: number): string => `${Math.round(share * 100)}%`;
/** Where a link goes, the way people say it. */
export const siteOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');
export const an = (word: string): string => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const LONG_DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const shortDay = (day: string): string => DAY.format(dayStart(day));
export const longDay = (day: string): string => LONG_DAY.format(dayStart(day));
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthOf = (iso: string): string => MONTH.format(Date.parse(iso));
export const dateOf = (time: number): string => LONG_DAY.format(time);

export function countdown(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

export function ago(time: number, now = Date.now()): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  if (minutes < 60 * 36) return plural(Math.round(minutes / 60), 'hour').concat(' ago');
  return plural(Math.round(minutes / 1_440), 'day').concat(' ago');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
