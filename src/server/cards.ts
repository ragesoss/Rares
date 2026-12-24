import type { Badge, BlindCard, Card } from '../shared/types.ts';
import type { Reaction } from '../shared/rules.ts';
import type { ThemeId } from '../shared/themes.ts';
import type { NewCard } from './commons.ts';
import type { Context } from './context.ts';
import { type CardRow, transaction } from './db.ts';

export type CardWithFinder = CardRow & { finder_name: string | null; finder_page: string | null };

export const CARD_COLUMNS = 'c.*, f.name AS finder_name, f.page AS finder_page';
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

/** Put new cards in the box. Ones it has already are left alone. */
export function addCards(ctx: Context, cards: readonly NewCard[]): number {
  return transaction(ctx.db, () => {
    let added = 0;
    for (const card of cards) {
      added += ctx.db.run(
        `INSERT OR IGNORE INTO cards
           (id, title, name, description, author, license, license_url, made, original, thumb, width, height,
            theme, vein, categories, used, used_on, badge, uploaded_at, launch, state, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        card.id, card.title, card.name, card.description, card.author, card.license, card.licenseUrl, card.made,
        card.original, card.thumb, card.width, card.height, card.theme, card.vein, JSON.stringify(card.categories),
        card.used, JSON.stringify(card.usedOn), card.badge, card.uploadedAt, card.launch ?? 0,
        // Featured Pictures are already found. They play as hidden benchmarks instead.
        card.badge === 'featured' ? 'control' : 'pool', ctx.now(),
      ).changes;
    }
    return added;
  });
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
    finder: row.finder_page && row.finder_name ? { id: row.finder_page, name: row.finder_name } : null,
    uploadedAt: row.uploaded_at,
  };
}

export const commonsPage = (title: string): string =>
  `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_')).replaceAll('%3A', ':').replaceAll('%2C', ',')}`;
