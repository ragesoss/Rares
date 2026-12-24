/** Everything that looks at cards from the outside: the gallery, card pages, totals and exports. */
import { TIERS, TIER, type Reaction, dayOf, dayStart, isReaction, tierName } from '../shared/rules.ts';
import { isTheme } from '../shared/themes.ts';
import type { CardStory, GalleryPage, Stats } from '../shared/types.ts';
import { CARD_COLUMNS, CARD_FROM, type CardWithFinder, loadCards, parseIds, toCard } from './cards.ts';
import { type Context, GameError } from './context.ts';
import { hostOf, leaveDaily, notesOf, tally } from './daily.ts';
import { type CardRow, type DailyRow, type PlayerRow, type SqlValue, transaction } from './db.ts';
import { hasFinished } from './rounds.ts';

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
  // "tier > 0" looks redundant, but it is what lets SQLite use the index made for this page.
  const where = ['c.tier > 0', 'c.tier >= ?', `c.state NOT IN ('pulled', 'control', 'daily')`];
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
  const { total } = ctx.db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM cards c ${filter}`, ...params)!;
  const offset = Math.min(total, Math.max(0, Math.trunc(query.offset ?? 0)));
  const rows = ctx.db.all<CardWithFinder>(
    `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} ${filter} ORDER BY ${order} LIMIT ${PAGE} OFFSET ?`, ...params, offset,
  );
  return {
    cards: rows.map((row) => toCard(ctx, row)),
    total,
    next: offset + rows.length < total ? offset + rows.length : null,
  };
}

/** One card's whole history. Cards nobody has found yet have no page, and neither do Today's five until you've seen the answers. */
export function cardStory(ctx: Context, id: number, viewer: PlayerRow | null): CardStory {
  const row = loadCards(ctx, [id])[0];
  const mine = viewer
    ? ctx.db.get('SELECT 1 FROM keeps WHERE player_id = ? AND card_id = ?', viewer.id, id) !== undefined
    : false;
  const seen = viewer
    ? ctx.db.get('SELECT 1 FROM seen WHERE player_id = ? AND card_id = ?', viewer.id, id) !== undefined
    : false;
  if (!row || row.state === 'pulled') throw new GameError(404, 'card', 'There is no card here.');
  if (row.state === 'daily' && !(viewer && hasFinished(ctx, viewer, id))) {
    throw new GameError(403, 'secret', 'This picture is one of Today’s five. Play that first.');
  }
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
  const climbs = ctx.db.all<{ tier: number; at: number; day: string | null; page: string | null; name: string | null }>(
    `SELECT l.tier, l.at, l.day, p.page, p.name FROM climbs l LEFT JOIN players p ON p.id = l.player_id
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
      by: step.page && step.name ? { id: step.page, name: step.name } : null,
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

/**
 * One report takes a card out of play at once. A person can put it back later, and after that it takes three.
 * So does a card that somebody picked for a day, or a single visitor could spoil that day for everyone.
 * While it's today, it also takes one in a hundred of those who have played.
 */
function reportsNeeded(ctx: Context, card: CardRow): number {
  if (card.state === 'daily') {
    const { plays } = ctx.db.get<{ plays: number }>('SELECT COUNT(*) AS plays FROM packs WHERE day = ? AND kept_id IS NOT NULL', dayOf(ctx.now()))!;
    return Math.max(3, Math.ceil(plays / 100));
  }
  return card.cleared || card.launch !== 0 ? 3 : 1;
}

/** Whoever reports a card won't be dealt it again. One that is only heard has no say in what everybody else gets to see. */
export function report(ctx: Context, player: PlayerRow, cardId: number, reason: ReportReason, counts = true): { pulled: boolean } {
  const { db } = ctx;
  const card = loadCards(ctx, [cardId])[0];
  if (!card) throw new GameError(404, 'card', 'There is no card here.');
  const { recent } = db.get<{ recent: number }>(
    'SELECT COUNT(*) AS recent FROM reports WHERE player_id = ? AND at > ?', player.id, ctx.now() - 86_400_000,
  )!;
  if (recent >= DAILY_REPORT_LIMIT) throw new GameError(429, 'reports', 'That is a lot of reports for one day. Thank you — a reviewer will catch up.');
  db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, cardId);
  if (!counts) return { pulled: card.state === 'pulled' };
  db.run(
    'INSERT OR IGNORE INTO reports (card_id, player_id, reason, at) VALUES (?, ?, ?, ?)', cardId, player.id, reason, ctx.now(),
  );
  const { open } = db.get<{ open: number }>('SELECT COUNT(*) AS open FROM reports WHERE card_id = ? AND resolved = 0', cardId)!;
  if (open < reportsNeeded(ctx, card) || card.state === 'pulled') return { pulled: card.state === 'pulled' };
  pull(ctx, cardId);
  return { pulled: true };
}

/** Out of play, and out of Today's five if it was in there. */
export function pull(ctx: Context, cardId: number): void {
  transaction(ctx.db, () => {
    const before = leaveDaily(ctx, cardId);
    ctx.db.run(
      `UPDATE cards SET pulled_from = COALESCE(?, state), state = 'pulled', held_by = NULL WHERE id = ? AND state != 'pulled'`, before, cardId,
    );
  });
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
  if (loadCards(ctx, [cardId]).length === 0) throw new GameError(404, 'card', 'There is no card here.');
  if (verdict === 'restore') {
    ctx.db.run(
      `UPDATE cards SET cleared = 1, state = CASE state WHEN 'pulled' THEN COALESCE(pulled_from, 'out') ELSE state END WHERE id = ?`, cardId,
    );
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

interface Export {
  columns: string[];
  /** Rows, a page at a time. Every page is one short read, so other people's turns fit in between. */
  pages(ctx: Context): Generator<unknown[][], void>;
}

interface FinishedPack {
  id: string;
  kept_id: number | null;
  reaction: string | null;
  counted: number;
}

const DAY = 86_400_000;
/** The number of the day a moment falls in, written the way the packs_date index has it. */
const DAY_NUMBER = '(played_at - 28800000) / 86400000';
const dayAt = (number: number) => dayStart(new Date(number * DAY).toISOString().slice(0, 10));

/**
 * Every pack played before today, a day at a time and shuffled within the day, because their ids are
 * random. Card pages say who kept a card and when, so packs in the order they were played would lead
 * from each of those to the ones its player opened just before and after. What people kept from the
 * day's five isn't among them: of that there are only totals.
 */
function* finishedPacks(ctx: Context): Generator<{ day: string; packs: FinishedPack[] }, void> {
  const first = ctx.db.get<{ day: number | null }>(`SELECT MIN(${DAY_NUMBER}) AS day FROM packs WHERE day IS NULL`)!.day;
  if (first === null) return;
  const today = dayStart(dayOf(ctx.now()));
  for (let day = first; dayAt(day) < today; day++) {
    for (let after = ''; ; ) {
      const packs = ctx.db.all<FinishedPack>(
        `SELECT id, kept_id, reaction, counted FROM packs
         WHERE day IS NULL AND ${DAY_NUMBER} = ? AND id > ? AND player_id NOT IN (SELECT id FROM players WHERE simulated = 1) ORDER BY id LIMIT 500`, day, after,
      );
      if (packs.length === 0) break;
      after = packs.at(-1)!.id;
      yield { day: dayOf(dayAt(day)), packs };
    }
  }
}

/** Nobody is named in these files, not even by a code. See "The data" in the README for what that does and doesn't hide. */
const EXPORTS: Record<string, Export> = {
  days: {
    columns: ['day', 'position', 'mid', 'kind', 'host', 'hosts_pick', 'plays', 'keeps'],
    // Sums only. In a small group, friends could work out whose pick a single row was.
    *pages(ctx) {
      for (const row of ctx.db.all<DailyRow>('SELECT * FROM dailies WHERE closed = 1 ORDER BY day')) {
        const cards = loadCards(ctx, parseIds(row.cards));
        const { plays, keeps } = tally(ctx, row.day, cards.filter((card) => card.state !== 'pulled'));
        const notes = notesOf(row);
        const host = hostOf(row).kind;
        yield cards.flatMap((card, index) =>
          card.state === 'pulled'
            ? []
            : [[row.day, index + 1, `M${card.id}`, notes[card.id]?.kind, host === 'crowd' ? '' : host, card.id === row.kept_id ? 1 : 0, plays, keeps.get(card.id) ?? 0]]);
      }
    },
  },
  duels: {
    columns: ['day', 'pack', 'round', 'champion', 'challenger', 'winner', 'ms', 'kept', 'counted'],
    *pages(ctx) {
      // A pack's real id is in the links people send each other, so here it is just a number.
      let number = 0;
      for (const { day, packs } of finishedPacks(ctx)) {
        const known = new Map(packs.map((pack) => [pack.id, { ...pack, number: ++number }]));
        yield ctx.db
          .all<{ pack_id: string; round: number; champion: number; challenger: number; winner: number; ms: number }>(
            'SELECT * FROM duels WHERE pack_id IN (SELECT value FROM json_each(?)) ORDER BY pack_id, round', JSON.stringify([...known.keys()]),
          )
          .map((duel) => {
            const pack = known.get(duel.pack_id)!;
            return [
              day, pack.number, duel.round, `M${duel.champion}`, `M${duel.challenger}`, `M${duel.winner}`, duel.ms,
              pack.kept_id === null ? 0 : 1, pack.counted,
            ];
          });
      }
    },
  },
  reactions: {
    columns: ['day', 'mid', 'reaction'],
    *pages(ctx) {
      for (const { day, packs } of finishedPacks(ctx)) {
        yield packs.filter((pack) => pack.counted && pack.kept_id && pack.reaction).map((pack) => [day, `M${pack.kept_id}`, pack.reaction]);
      }
    },
  },
  cards: {
    columns: ['mid', 'file', 'tier', 'reached', 'suit', 'wins', 'losses', 'badge', 'used', 'theme', 'category'],
    *pages(ctx) {
      const midnight = dayStart(dayOf(ctx.now()));
      for (let after = 0; ; ) {
        const cards = ctx.db.all<CardRow & { reached: number | null; climbed: number | null; duels: number; wins: number }>(
          `SELECT c.*,
             (SELECT MAX(tier) FROM climbs WHERE card_id = c.id AND at < ?) AS reached,
             (SELECT MAX(at) FROM climbs WHERE card_id = c.id AND at < ?) AS climbed,
             (SELECT COUNT(*) FROM duels WHERE (champion = c.id OR challenger = c.id) AND counted = 1 AND at < ?) AS duels,
             (SELECT COUNT(*) FROM duels WHERE (champion = c.id OR challenger = c.id) AND winner = c.id AND counted = 1 AND at < ?) AS wins
           FROM cards c WHERE c.id > ? ORDER BY c.id LIMIT 200`, midnight, midnight, midnight, midnight, after,
        );
        if (cards.length === 0) return;
        after = cards.at(-1)!.id;
        yield cards
          .filter((card) => card.duels > 0 && card.state !== 'pulled' && card.state !== 'daily')
          .map((card) => [
            `M${card.id}`, card.title, tierName(card.reached ?? TIER.common), card.climbed && dayOf(card.climbed), card.suit,
            card.wins, card.duels - card.wins, card.badge, card.used, card.theme, card.vein,
          ]);
      }
    },
  },
};

export function exportCsv(ctx: Context, name: string): ReadableStream<Uint8Array> | null {
  const source = Object.hasOwn(EXPORTS, name) ? EXPORTS[name] : undefined;
  // Simulated picks are nobody's opinion, so a demo has no data to give.
  if (!source || ctx.demo) return null;
  const encoder = new TextEncoder();
  const pages = source.pages(ctx);
  return new ReadableStream({
    start: (controller) => controller.enqueue(encoder.encode(csvRow(source.columns))),
    async pull(controller) {
      for (;;) {
        // The whole game runs in this one process. Let whatever else is waiting go first.
        await new Promise((next) => setTimeout(next));
        const { value: rows, done } = pages.next();
        if (done || !rows) return controller.close();
        if (rows.length > 0) return controller.enqueue(encoder.encode(rows.map(csvRow).join('')));
      }
    },
    cancel: () => void pages.return(),
  });
}
