import type { Badge, BlindCard, Card } from '../shared/types.ts';
import type { Reaction } from '../shared/rules.ts';
import type { ThemeId } from '../shared/themes.ts';
import type { Context } from './context.ts';
import type { CardRow } from './db.ts';

export type CardWithFinder = CardRow & { finder_name: string | null };

export const CARD_COLUMNS = 'c.*, f.name AS finder_name';
export const CARD_FROM = 'cards c LEFT JOIN players f ON f.id = c.finder_id';

export const parseIds = (json: string): number[] => JSON.parse(json) as number[];

/** Load cards by id, preserving the order asked for. */
export function loadCards(ctx: Context, ids: readonly number[]): CardWithFinder[] {
  if (ids.length === 0) return [];
  const rows = ctx.db.all<CardWithFinder>(
    `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} WHERE c.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The picture and nothing else: this is all a player gets before choosing. */
export function toBlind(ctx: Context, row: CardRow): BlindCard {
  const urls = ctx.image?.(row) ?? row;
  return { id: row.id, thumb: urls.thumb, original: urls.original, width: row.width, height: row.height };
}

export function toCard(ctx: Context, row: CardWithFinder): Card {
  return {
    ...toBlind(ctx, row),
    title: row.title,
    name: row.name,
    description: row.description,
    author: row.author,
    license: row.license,
    licenseUrl: row.license_url,
    made: row.made,
    page: commonsPage(row.title),
    theme: row.theme as ThemeId,
    tier: row.tier,
    suit: row.suit as Reaction | null,
    badge: row.badge as Badge | null,
    used: row.used,
    upsets: row.upsets,
    finder: row.finder_id ? { id: row.finder_id, name: row.finder_name ?? 'Somebody' } : null,
    uploadedAt: row.uploaded_at,
  };
}

export const commonsPage = (title: string): string =>
  `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_')).replaceAll('%3A', ':').replaceAll('%2C', ',')}`;
