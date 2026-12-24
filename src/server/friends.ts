/**
 * Passing a pack on. A friend opens the same five pictures, just as blind, and then you compare.
 * Friends aren't strangers, so a card you both keep doesn't climb for it. A card you passed over
 * and they kept is another matter: that is as good a start as any fresh card gets.
 */
import { type Reaction, TIER, replay } from '../shared/rules.ts';
import type { FriendPack, Outcome, Reveal } from '../shared/types.ts';
import type { ThemeId } from '../shared/themes.ts';
import { loadCards, parseIds, toBlind, toCard } from './cards.ts';
import { type Context, GameError, randomId } from './context.ts';
import { type PackRow, type PlayerRow, transaction } from './db.ts';
import { type Play, climb, conclude, isRepeat, isRushed, keep, lookBack } from './packs.ts';
import { award, playerById } from './players.ts';

/** The pack a link points at. A friend's copy leads back to the one it was copied from. */
function original(ctx: Context, id: string): PackRow {
  const pack = ctx.db.get<PackRow>('SELECT * FROM packs WHERE id = ? AND day IS NULL AND kept_id IS NOT NULL AND counted = 1', id);
  if (!pack) throw new GameError(404, 'pack', 'That pack isn’t here. Part of the link may be missing.');
  if (pack.origin) return original(ctx, pack.origin);
  if (loadCards(ctx, parseIds(pack.cards)).some((card) => card.state === 'pulled')) {
    throw new GameError(409, 'pulled', 'One of the pictures in that pack was pulled from play, so it’s closed.');
  }
  return pack;
}

const copyOf = (ctx: Context, pack: PackRow, player: PlayerRow) =>
  ctx.db.get<PackRow>('SELECT * FROM packs WHERE origin = ? AND player_id = ?', pack.id, player.id);

/** What the link shows: a sealed pack the first time, and who kept what after that. */
export function friendPack(ctx: Context, player: PlayerRow, id: string): FriendPack {
  const pack = original(ctx, id);
  const cards = loadCards(ctx, parseIds(pack.cards));
  const theme = pack.theme as ThemeId;
  const sender = playerById(ctx, pack.player_id)!;
  const from = { id: sender.id, name: sender.name };
  const mine = pack.player_id === player.id ? pack : copyOf(ctx, pack, player);
  if (!mine?.played_at) {
    if (!mine) {
      ctx.db.run(
        `INSERT INTO packs (id, player_id, origin, theme, tier, cards, control_id, dealt_at, held_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        randomId(16), player.id, pack.id, pack.theme, pack.tier, pack.cards, pack.control_id, ctx.now(), ctx.now(),
      );
    }
    return { id: pack.id, theme, from, pack: { id: pack.id, theme, cards: cards.map((row) => toBlind(ctx, row)) }, result: null };
  }
  const keepers = ctx.db.all<{ id: string; name: string; kept_id: number }>(
    `SELECT p.id, p.name, k.kept_id FROM packs k JOIN players p ON p.id = k.player_id
     WHERE (k.id = ?1 OR k.origin = ?1) AND k.kept_id IS NOT NULL AND p.gone = 0 ORDER BY k.played_at LIMIT 200`, pack.id,
  );
  return {
    id: pack.id,
    theme,
    from,
    pack: null,
    result: {
      mine: mine.kept_id!,
      cards: cards.map((row) => ({
        card: toCard(ctx, row),
        keepers: keepers.filter((keeper) => keeper.kept_id === row.id).map(({ id: keeper, name }) => ({ id: keeper, name })),
      })),
    },
  };
}

export function playFriendPack(
  ctx: Context, player: PlayerRow, id: string, play: Play & { reaction: Reaction },
): Omit<Reveal, 'table'> {
  const pack = original(ctx, id);
  const copy = pack.player_id === player.id ? undefined : copyOf(ctx, pack, player);
  if (!copy) throw new GameError(409, 'gone', 'Open the pack first.');
  const { duels, kept } = replay(parseIds(pack.cards), play.choices);
  const answer = (played: PackRow): Omit<Reveal, 'table'> => {
    const sender = playerById(ctx, pack.player_id)!;
    return { ...lookBack(ctx, played, kept), friend: { from: { id: sender.id, name: sender.name }, kept: pack.kept_id! }, share: pack.id };
  };
  if (copy.played_at !== null) {
    if (isRepeat(ctx, copy, play)) return answer(copy);
    throw new GameError(409, 'played', 'You already played that pack.');
  }

  return transaction(ctx.db, () => {
    const before = loadCards(ctx, [kept])[0]!;
    // Not in somebody else's hands at this very moment.
    const free = before.state === 'out' || (before.state === 'pool' && before.held_by === null);
    let outcome: Outcome = 'kept';
    if (isRushed(ctx, player, copy)) {
      outcome = 'rushed';
    } else if (kept === pack.control_id) {
      outcome = 'spotted';
    } else if (kept !== pack.kept_id && before.tier === TIER.common && free) {
      outcome = 'found';
      climb(ctx, before, TIER.uncommon, player.id, null);
    } else {
      // Further up the ladder a friend can only buy a card one more try.
      ctx.db.run(`UPDATE cards SET state = 'pool', mulligans = 1 WHERE id = ? AND state = 'out' AND mulligans = 0`, kept);
    }
    if (outcome !== 'rushed') {
      keep(ctx, player, before, play.reaction, outcome === 'found' ? TIER.uncommon : before.tier, null);
      award(ctx, pack.player_id, 'friend', kept, 0, 0, false, { by: player.id, pack: pack.id });
    }
    return answer(conclude(ctx, player, copy, play, { duels, kept, outcome }));
  });
}
