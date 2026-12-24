/** Everything that looks at cards from the outside: the gallery, card pages, totals and exports. */
import { TIERS, TIER, type Reaction, isReaction } from '../shared/rules.ts';
import { isTheme } from '../shared/themes.ts';
import type { CardStory, GalleryPage, Stats } from '../shared/types.ts';
import { CARD_COLUMNS, CARD_FROM, type CardWithFinder, loadCards, toCard } from './cards.ts';
import { type Context, GameError } from './context.ts';
import { replaceInDaily } from './daily.ts';
import type { CardRow, PlayerRow, SqlValue } from './db.ts';

export interface GalleryQuery {
  /** Only cards nobody on Wikimedia seems to have noticed: no badge, and not used in any article. */
  gems?: boolean;
  suit?: string;
  theme?: string;
  tier?: number;
  sort?: string;
  offset?: number;
}

const PAGE = 36;

export function gallery(ctx: Context, query: GalleryQuery): GalleryPage {
  const where = [`c.tier >= ?`, `c.state NOT IN ('pulled', 'control', 'daily')`];
  const params: SqlValue[] = [query.tier && query.tier > 0 ? Math.min(query.tier, TIER.mythic) : TIER.rare];
  if (query.tier) {
    where.push('c.tier <= ?');
    params.push(params[0]!);
  }
  if (query.gems) where.push('c.badge IS NULL AND c.used = 0');
  if (isReaction(query.suit)) {
    where.push('c.suit = ?');
    params.push(query.suit);
  }
  if (isTheme(query.theme)) {
    where.push('c.theme = ?');
    params.push(query.theme);
  }
  const filter = `WHERE ${where.join(' AND ')}`;
  const order = query.sort === 'new' ? 'c.tier_at DESC, c.id' : 'c.tier DESC, c.tier_at DESC, c.id';
  const offset = Math.max(0, Math.trunc(query.offset ?? 0));
  const { total } = ctx.db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM cards c ${filter}`, ...params)!;
  const rows = ctx.db.all<CardWithFinder>(
    `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} ${filter} ORDER BY ${order} LIMIT ${PAGE} OFFSET ?`, ...params, offset,
  );
  return {
    cards: rows.map((row) => toCard(ctx, row)),
    total,
    next: offset + rows.length < total ? offset + rows.length : null,
  };
}

/** One card's whole history. Cards nobody has found yet, or that are in today's Daily Five, have no page. */
export function cardStory(ctx: Context, id: number, viewer: PlayerRow | null): CardStory {
  const row = loadCards(ctx, [id])[0];
  const mine = viewer
    ? ctx.db.get('SELECT 1 FROM keeps WHERE player_id = ? AND card_id = ?', viewer.id, id) !== undefined
    : false;
  const seen = viewer
    ? ctx.db.get('SELECT 1 FROM seen WHERE player_id = ? AND card_id = ?', viewer.id, id) !== undefined
    : false;
  if (!row || row.state === 'pulled') throw new GameError(404, 'card', 'There is no card here.');
  if (row.state === 'daily' && !mine) throw new GameError(403, 'secret', 'This card is in today’s Daily Five. Play it first.');
  if (row.tier === TIER.common && !mine && !seen) throw new GameError(404, 'card', 'Nobody has found this card yet.');

  const tally = ctx.db.get<{ wins: number; losses: number }>(
    `SELECT COALESCE(SUM(winner = ?1), 0) AS wins, COALESCE(SUM(winner != ?1), 0) AS losses
     FROM duels WHERE counted = 1 AND (champion = ?1 OR challenger = ?1)`, id,
  )!;
  const reactions = Object.fromEntries(
    ctx.db
      .all<{ reaction: string; votes: number }>(
        'SELECT reaction, COUNT(*) AS votes FROM keeps WHERE card_id = ? AND reaction IS NOT NULL GROUP BY reaction', id,
      )
      .map((entry) => [entry.reaction, entry.votes]),
  ) as Partial<Record<Reaction, number>>;
  const climbs = ctx.db.all<{ tier: number; at: number; day: string | null; player_id: string | null; name: string | null }>(
    `SELECT l.tier, l.at, l.day, l.player_id, p.name FROM climbs l LEFT JOIN players p ON p.id = l.player_id
     WHERE l.card_id = ? ORDER BY l.id`, id,
  );
  return {
    card: toCard(ctx, row),
    ...tally,
    reactions,
    climbs: climbs.map((step) => ({
      tier: step.tier,
      at: step.at,
      day: step.day,
      by: step.player_id ? { id: step.player_id, name: step.name ?? 'Somebody' } : null,
    })),
    categories: JSON.parse(row.categories) as string[],
    usedOn: JSON.parse(row.used_on) as CardStory['usedOn'],
    mine,
  };
}

export function stats(ctx: Context): Stats {
  const real = ctx.demo ? '' : 'WHERE simulated = 0';
  const totals = ctx.db.get<{ players: number; packs: number }>(
    `SELECT COUNT(*) AS players, COALESCE(SUM(packs), 0) AS packs FROM players ${real}`,
  )!;
  const tiers = ctx.db.all<{ tier: number; cards: number }>(
    `SELECT tier, COUNT(*) AS cards FROM cards WHERE state NOT IN ('pulled', 'control') GROUP BY tier`,
  );
  return {
    players: totals.players,
    packs: totals.packs,
    duels: ctx.db.get<{ duels: number }>('SELECT COUNT(*) AS duels FROM duels WHERE counted = 1')!.duels,
    looked: ctx.db.get<{ looked: number }>(
      `SELECT COUNT(*) AS looked FROM cards WHERE tier > 0 OR state = 'out'`,
    )!.looked,
    tiers: TIERS.map((tier) => tiers.find((row) => row.tier === tier.id)?.cards ?? 0),
    gems: ctx.db.get<{ gems: number }>(
      `SELECT COUNT(*) AS gems FROM cards WHERE tier >= 2 AND badge IS NULL AND used = 0 AND state NOT IN ('pulled', 'control')`,
    )!.gems,
  };
}

// ── Reports ─────────────────────────────────────────────────────────────────

export const REPORT_REASONS = ['sensitive', 'person', 'scan'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
const DAILY_REPORT_LIMIT = 25;

/** One report takes a card out of play at once; a person can put it back later. After that it takes three. */
export function report(ctx: Context, player: PlayerRow, cardId: number, reason: ReportReason): { pulled: boolean } {
  const { db } = ctx;
  const card = loadCards(ctx, [cardId])[0];
  if (!card) throw new GameError(404, 'card', 'There is no card here.');
  const { recent } = db.get<{ recent: number }>(
    'SELECT COUNT(*) AS recent FROM reports WHERE player_id = ? AND at > ?', player.id, ctx.now() - 86_400_000,
  )!;
  if (recent >= DAILY_REPORT_LIMIT) throw new GameError(429, 'reports', 'That is a lot of reports for one day. Thank you — a reviewer will catch up.');
  db.run(
    'INSERT OR IGNORE INTO reports (card_id, player_id, reason, at) VALUES (?, ?, ?, ?)', cardId, player.id, reason, ctx.now(),
  );
  db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, cardId);
  const { open } = db.get<{ open: number }>('SELECT COUNT(*) AS open FROM reports WHERE card_id = ? AND resolved = 0', cardId)!;
  const needed = card.cleared ? 3 : 1;
  if (open < needed || card.state === 'pulled') return { pulled: card.state === 'pulled' };
  pull(ctx, cardId);
  return { pulled: true };
}

/** Out of play, and out of today's Daily Five if it was in there. */
export function pull(ctx: Context, cardId: number): void {
  ctx.db.run(`UPDATE cards SET state = 'pulled', held_by = NULL WHERE id = ?`, cardId);
  replaceInDaily(ctx, cardId);
}

export interface ReviewItem {
  card: ReturnType<typeof toCard>;
  reasons: string[];
  at: number;
}

export function reviewQueue(ctx: Context): ReviewItem[] {
  const rows = ctx.db.all<{ card_id: number; reasons: string; at: number }>(
    `SELECT card_id, GROUP_CONCAT(reason) AS reasons, MAX(at) AS at FROM reports WHERE resolved = 0
     GROUP BY card_id ORDER BY MAX(at) DESC LIMIT 100`,
  );
  const cards = new Map(loadCards(ctx, rows.map((row) => row.card_id)).map((card) => [card.id, card]));
  return rows.flatMap((row) => {
    const card = cards.get(row.card_id);
    return card ? [{ card: toCard(ctx, card), reasons: row.reasons.split(','), at: row.at }] : [];
  });
}

export function resolveReport(ctx: Context, cardId: number, verdict: 'restore' | 'remove'): void {
  const card = loadCards(ctx, [cardId])[0];
  if (!card) throw new GameError(404, 'card', 'There is no card here.');
  if (verdict === 'restore') {
    const state =
      card.tier === TIER.mythic ? 'crowned' : card.tier === TIER.legendary ? 'final'
      : card.badge === 'featured' && card.tier === 0 ? 'control' : 'pool';
    ctx.db.run('UPDATE cards SET state = ?, cleared = 1 WHERE id = ?', state, cardId);
  } else {
    pull(ctx, cardId);
  }
  ctx.db.run('UPDATE reports SET resolved = 1 WHERE card_id = ?', cardId);
}

// ── Open data ───────────────────────────────────────────────────────────────

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const csvRow = (values: unknown[]) => `${values.map(csvCell).join(',')}\n`;
const dayIn = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface Export {
  columns: string[];
  page(ctx: Context, after: number): { rows: unknown[][]; last: number } | null;
}

const CHUNK = 2_000;

interface DuelRow {
  id: number;
  day: string | null;
  round: number;
  champion: number;
  challenger: number;
  winner: number;
  ms: number;
  counted: number;
  at: number;
}

/**
 * Nobody appears in these files, not even as a code. Finders are credited by name on card pages, so
 * any code that stayed the same from pack to pack would tie a public name to everything they chose.
 */
const EXPORTS: Record<string, Export> = {
  duels: {
    columns: ['duel', 'day', 'pack', 'round', 'champion', 'challenger', 'winner', 'ms', 'daily', 'shared', 'counted'],
    page(ctx, after) {
      const rows = ctx.db.all<DuelRow & { shared: number }>(
        `SELECT d.*, k.origin IS NOT NULL AS shared FROM duels d JOIN packs k ON k.id = d.pack_id
         JOIN players p ON p.id = d.player_id WHERE d.id > ? AND p.simulated = 0 ORDER BY d.id LIMIT ${CHUNK}`, after,
      );
      if (rows.length === 0) return null;
      return {
        last: rows.at(-1)!.id,
        rows: rows.map((d) => [
          // A pack goes by the number of its first duel. Its real id is in links people send each other.
          d.id, dayIn(d.at), d.id - d.round + 1, d.round, `M${d.champion}`, `M${d.challenger}`, `M${d.winner}`, d.ms,
          d.day ? 1 : 0, d.shared, d.counted,
        ]),
      };
    },
  },
  cards: {
    columns: ['mid', 'file', 'tier', 'reached', 'suit', 'wins', 'losses', 'badge', 'used', 'theme', 'category'],
    page(ctx, after) {
      const rows = ctx.db.all<CardRow & { wins: number; losses: number }>(
        `SELECT c.*,
           (SELECT COUNT(*) FROM duels d WHERE (d.champion = c.id OR d.challenger = c.id) AND d.winner = c.id AND d.counted = 1) AS wins,
           (SELECT COUNT(*) FROM duels d WHERE (d.champion = c.id OR d.challenger = c.id) AND d.winner != c.id AND d.counted = 1) AS losses
         FROM cards c WHERE c.id > ? AND c.state NOT IN ('pulled', 'daily') AND (c.tier > 0 OR c.state = 'out')
         ORDER BY c.id LIMIT ${CHUNK}`, after,
      );
      if (rows.length === 0) return null;
      return {
        last: rows.at(-1)!.id,
        rows: rows.map((c) => [
          `M${c.id}`, c.title, TIERS[c.tier]?.name, c.tier_at && dayIn(c.tier_at), c.suit, c.wins, c.losses, c.badge, c.used, c.theme, c.vein,
        ]),
      };
    },
  },
  reactions: {
    columns: ['mid', 'reaction', 'tier', 'day'],
    page(ctx, after) {
      // A page is a run of whole cards, however many times each was kept.
      const { last } = ctx.db.get<{ last: number | null }>(
        `SELECT MAX(card_id) AS last FROM (SELECT card_id FROM keeps WHERE card_id > ? ORDER BY card_id LIMIT ${CHUNK})`, after,
      )!;
      if (last === null) return null;
      const rows = ctx.db.all<{ card_id: number; reaction: string; basis: number; at: number }>(
        `SELECT k.card_id, k.reaction, k.basis, k.at FROM keeps k JOIN players p ON p.id = k.player_id
         WHERE k.card_id > ? AND k.card_id <= ? AND p.simulated = 0 ORDER BY k.card_id, k.at`, after, last,
      );
      return { last, rows: rows.map((k) => [`M${k.card_id}`, k.reaction, TIERS[k.basis]?.name, dayIn(k.at)]) };
    },
  },
};

export function exportCsv(ctx: Context, name: string): ReadableStream<Uint8Array> | null {
  const source = Object.hasOwn(EXPORTS, name) ? EXPORTS[name] : undefined;
  // Simulated picks are nobody's opinion, so a demo has no data to give.
  if (!source || ctx.demo) return null;
  const encoder = new TextEncoder();
  let after = 0;
  let started = false;
  return new ReadableStream({
    pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(encoder.encode(csvRow(source.columns)));
        return;
      }
      const page = source.page(ctx, after);
      if (!page) return controller.close();
      after = page.last;
      controller.enqueue(encoder.encode(page.rows.map(csvRow).join('')));
    },
  });
}
