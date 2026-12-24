/**
 * Simulated players, for demos, previews and tuning. They play by the same rules through the same
 * functions as people do. Never started by the production server, flagged in the database, and
 * left out of every export.
 */
import { PACK_SIZE, type Choice, REACTIONS, type Reaction, dayOf } from '../shared/rules.ts';
import { loadCards, parseIds } from './cards.ts';
import { type Context, shuffled } from './context.ts';
import { playDaily, rollOver } from './daily.ts';
import type { PlayerRow } from './db.ts';
import { climb, dealTable, discard, keep, playPack } from './packs.ts';
import { playerById, register } from './players.ts';

export interface CrowdOptions {
  /** How good a picture is, roughly from -3 to 3. Bots see this through a haze of personal taste. */
  appeal(cardId: number): number;
  /** Spread of individual taste. Zero is a crowd of clones. */
  noise?: number;
  /** Share of bots who tap at random. */
  careless?: number;
  /** What a bot thinks a card is good for. */
  reaction?(cardId: number, random: () => number): Reaction;
}

export async function createCrowd(ctx: Context, size: number, options: CrowdOptions) {
  // Bots from an earlier visit pick up where they left off.
  const ids = ctx.db.all<{ id: string }>('SELECT id FROM players WHERE simulated = 1 ORDER BY rowid LIMIT ?', size).map((row) => row.id);
  while (ids.length < size) ids.push((await register(ctx, { simulated: true })).player.id);
  const bots = ids.map((id) => ({ id, careless: ctx.random() < (options.careless ?? 0) }));
  const noise = options.noise ?? 0.8;
  const react = options.reaction ?? ((_: number, random: () => number) => REACTIONS[Math.floor(random() * REACTIONS.length)]!.id);

  const choose = (bot: { careless: boolean }, cards: number[]): { choices: Choice[]; kept: number } => {
    const feel = new Map(cards.map((id) => [id, bot.careless ? ctx.random() : options.appeal(id) + noise * gaussian(ctx.random)]));
    let champion = cards[0]!;
    const choices = cards.slice(1).map((challenger): Choice => {
      if (feel.get(challenger)! <= feel.get(champion)!) return 0;
      champion = challenger;
      return 1;
    });
    return { choices, kept: champion };
  };
  const times = () => Array.from({ length: PACK_SIZE - 1 }, () => 1_200 + Math.floor(ctx.random() * 4_000));

  return {
    bots,
    /** One bot opens one pack. Returns false when there was nothing to open. */
    playOne(): boolean {
      const bot = bots[Math.floor(ctx.random() * bots.length)]!;
      const player = playerById(ctx, bot.id) as PlayerRow;
      const table = dealTable(ctx, player);
      const pack = table[Math.floor(ctx.random() * table.length)];
      if (!pack) return false;
      // Bots leave nothing lying around: in a small box every card is needed.
      for (const other of table) if (other !== pack) discard(ctx, other.id);
      const { choices, kept } = choose(bot, pack.cards.map((card) => card.id));
      const toss = !bot.careless && options.appeal(kept) < -0.6 && ctx.random() < 0.7;
      // Bots don't wait around, so tell the engine they did.
      ctx.db.run('UPDATE packs SET dealt_at = dealt_at - 60000 WHERE id = ?', pack.id);
      ctx.db.run('UPDATE players SET last_played = 0 WHERE id = ?', bot.id);
      playPack(ctx, player, pack.id, { choices, ms: times(), reaction: toss ? null : react(kept, ctx.random) });
      return true;
    },
    /** Skip ahead: a card nobody has seen, as it would be after this many bots in a row had kept it. */
    raise(cardId: number, tier: number): void {
      for (const [index, bot] of shuffled(bots, ctx.random).slice(0, tier).entries()) {
        const card = loadCards(ctx, [cardId])[0]!;
        climb(ctx, card, index + 1, bot.id, null);
        keep(ctx, playerById(ctx, bot.id)!, card, react(cardId, ctx.random), index + 1, null);
      }
    },
    /** Part of the crowd plays today's Daily Five. */
    playDaily(turnout: number): number {
      const row = rollOver(ctx);
      if (!row) return 0;
      const today = dayOf(ctx.now());
      const cards = parseIds(row.cards);
      let played = 0;
      for (const bot of bots) {
        const player = playerById(ctx, bot.id)!;
        if (player.last_daily === today || ctx.random() > turnout) continue;
        const { choices, kept } = choose(bot, cards);
        playDaily(ctx, player, today, { choices, ms: times(), reaction: react(kept, ctx.random) });
        played++;
      }
      return played;
    },
  };
}

export function gaussian(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

/** Small seeded generator, so a demo or a test can be replayed exactly. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
