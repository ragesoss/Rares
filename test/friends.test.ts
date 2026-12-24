import { beforeEach, describe, expect, it } from 'vitest';
import { friendPack, playFriendPack } from '../src/server/friends.ts';
import { exportCsv, report } from '../src/server/gallery.ts';
import { dealTable, playPack } from '../src/server/packs.ts';
import { binder, feed, forget, me, mergePlayers } from '../src/server/players.ts';
import type { PackRow, PlayerRow } from '../src/server/db.ts';
import type { Reaction } from '../src/shared/rules.ts';
import { type World, card, choicesFor, createWorld, dealExactly, join, playFor, reload, stockWorld } from './helpers.ts';

const FIVE = [1, 2, 3, 4, 5];
let world: World;
let sender: PlayerRow;
let friend: PlayerRow;
beforeEach(async () => {
  world = createWorld();
  stockWorld(world, 60, 3);
  sender = await join(world);
  friend = await join(world);
});

const lastPack = (player: PlayerRow) =>
  world.db.get<PackRow>('SELECT * FROM packs WHERE player_id = ? AND played_at IS NOT NULL ORDER BY played_at DESC', player.id)!.id;

function open(player: PlayerRow, id: string, winner: number, options: { hurry?: boolean; reaction?: Reaction } = {}) {
  friendPack(world, reload(world, player), id);
  world.advance(options.hurry ? 500 : 20_000);
  return playFriendPack(world, reload(world, player), id, {
    choices: choicesFor(FIVE, winner), ms: [900, 900, 900, 900], reaction: options.reaction ?? 'funny',
  });
}

describe('passing a pack on', () => {
  it('shows a friend the same five pictures and nothing about them', () => {
    playFor(world, sender, FIVE, 2);
    const shared = friendPack(world, friend, lastPack(sender));
    expect(shared).toMatchObject({ from: { name: sender.name }, result: null });
    expect(shared.pack!.cards.map((entry) => entry.id)).toEqual(FIVE);
    expect(JSON.stringify(shared)).not.toContain('Picture 2"');
    expect(Object.keys(shared.pack!.cards[1]!).sort()).toEqual(['height', 'id', 'original', 'thumb', 'width']);
  });

  it('compares picks without moving a card they both kept', () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    const reveal = open(friend, pack, 2);
    expect(reveal).toMatchObject({ outcome: 'kept', from: 1, to: 1, points: 1, share: pack, friend: { from: { id: sender.id }, kept: 2 } });
    expect(card(world, 2)).toMatchObject({ tier: 1, state: 'pool', finder_id: sender.id });
    expect(friendPack(world, friend, pack).result).toMatchObject({ mine: 2 });
    expect(friendPack(world, sender, pack).result!.cards[1]!.keepers.map((keeper) => keeper.id)).toEqual([sender.id, friend.id]);
  });

  it('lets a friend rescue a card that was passed over, and credits them for it', () => {
    playFor(world, sender, FIVE, 2);
    expect(card(world, 4).state).toBe('out');
    expect(open(friend, lastPack(sender), 4)).toMatchObject({ outcome: 'found', from: 0, to: 1 });
    expect(card(world, 4)).toMatchObject({ tier: 1, state: 'pool', finder_id: friend.id });
  });

  it('gives a card from a rarer pack one more try, but no free climb', () => {
    world.db.run('UPDATE cards SET tier = 3 WHERE id <= 5');
    playFor(world, sender, FIVE, 2);
    expect(open(friend, lastPack(sender), 4)).toMatchObject({ outcome: 'kept', to: 3 });
    expect(card(world, 4)).toMatchObject({ tier: 3, state: 'pool', mulligans: 1 });
  });

  it('still hides the Featured Picture', () => {
    const control = world.db.get<{ id: number }>(`SELECT id FROM cards WHERE state = 'control'`)!.id;
    const five = [1, 2, control, 4, 5];
    playFor(world, sender, five, 1, { control });
    friendPack(world, friend, lastPack(sender));
    world.advance(20_000);
    const reveal = playFriendPack(world, friend, lastPack(sender), { choices: choicesFor(five, control), ms: [], reaction: 'beautiful' });
    expect(reveal).toMatchObject({ outcome: 'spotted', control: { kept: true } });
  });

  it('tells the sender who opened it, without points', async () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    const before = me(world, sender.id).points;
    open(friend, pack, 4);
    expect(me(world, sender.id)).toMatchObject({ unseen: 1, friends: 1, points: before });
    expect(feed(world, sender)).toMatchObject([{ kind: 'friend', card: { id: 4 }, by: { name: friend.name }, pack, points: 0 }]);
  });

  it('leads a passed-on copy back to the first pack', async () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    open(friend, pack, 4);
    const third = await join(world);
    const copy = lastPack(friend);
    expect(copy).not.toBe(pack);
    expect(friendPack(world, third, copy)).toMatchObject({ id: pack, from: { id: sender.id } });
  });

  it('can be opened once, and not by the sender', () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    open(friend, pack, 4);
    expect(() => open(friend, pack, 2)).toThrow(/already/);
    expect(() => playFriendPack(world, sender, pack, { choices: [0, 0, 0, 0], ms: [], reaction: 'funny' })).toThrow(/Open the pack/);
  });

  it.each([['kept', 2, false], ['found', 4, false], ['rushed', 4, true]] as const)('gives a lost answer again: %s', (outcome, winner, hurry) => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    const answer = open(friend, pack, winner, { hurry });
    expect(answer.outcome).toBe(outcome);
    const before = [me(world, friend.id), me(world, sender.id), card(world, winner)];
    world.advance(20_000);
    const again = playFriendPack(world, reload(world, friend), pack, { choices: choicesFor(FIVE, winner), ms: [], reaction: 'funny' });
    expect(again).toEqual(answer);
    expect([me(world, friend.id), me(world, sender.id), card(world, winner)]).toEqual(before);
  });

  it('keeps nothing that was rushed', () => {
    playFor(world, sender, FIVE, 2);
    expect(open(friend, lastPack(sender), 4, { hurry: true })).toMatchObject({ outcome: 'rushed', points: 0 });
    expect(card(world, 4).state).toBe('out');
    expect(binder(world, friend.id)).toEqual([]);
    expect(me(world, sender.id).unseen).toBe(0);
  });

  it('doesn’t let anyone judge a picture twice, there and at their own table', () => {
    playFor(world, sender, FIVE, 2);
    // Meanwhile the card has climbed into a pack that is waiting on the friend's own table.
    const mine = dealExactly(world, friend, [2, 11, 12, 13, 14]);
    world.db.run(`UPDATE cards SET tier = 1, held_by = ? WHERE id IN (2, 11, 12, 13, 14)`, mine.id);
    world.db.run('UPDATE packs SET tier = 1 WHERE id = ?', mine.id);
    open(friend, lastPack(sender), 2);
    world.advance(20_000);
    const play = { choices: choicesFor([2, 11, 12, 13, 14], 2), ms: [900, 900, 900, 900], reaction: 'funny' as const };
    expect(() => playPack(world, reload(world, friend), mine.id, play)).toThrow(/judged that picture before/);
    expect(card(world, 2)).toMatchObject({ tier: 1, held_by: null });
  });

  it('leaves the friend’s own table alone', () => {
    playFor(world, sender, FIVE, 2);
    const table = dealTable(world, friend).map((pack) => pack.id);
    friendPack(world, friend, lastPack(sender));
    expect(dealTable(world, friend).map((pack) => pack.id)).toEqual(table);
  });

  it('is closed when there is nothing to compare or a picture was pulled', () => {
    playFor(world, sender, FIVE, 2, { reaction: null });
    expect(() => friendPack(world, friend, lastPack(sender))).toThrow(/isn’t here/);
    playFor(world, sender, [6, 7, 8, 9, 10], 6);
    report(world, friend, 9, 'sensitive');
    expect(() => friendPack(world, friend, lastPack(sender))).toThrow(/pulled/);
    expect(() => friendPack(world, friend, 'nonsense')).toThrow(/isn’t here/);
  });
});

describe('afterwards', () => {
  it('survives two friends turning out to be one person', () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    open(friend, pack, 4);
    mergePlayers(world, friend.id, sender.id);
    expect(friendPack(world, sender, pack).result!.cards.flatMap((entry) => entry.keepers)).toHaveLength(1);
    expect(binder(world, sender.id).map((entry) => entry.card.id).sort()).toEqual([2, 4]);
  });

  it('survives either side deleting their account', () => {
    playFor(world, sender, FIVE, 2);
    const pack = lastPack(sender);
    open(friend, pack, 4);
    forget(world, friend);
    expect(feed(world, sender)[0]!.by).toBeNull();
    expect(friendPack(world, sender, pack).result!.cards.flatMap((entry) => entry.keepers).map((keeper) => keeper.id)).toEqual([sender.id]);
    forget(world, sender);
    expect(friendPack(world, sender, pack).from.name).toMatch(/^Former player/);
  });

  it('marks the duels in the open data', async () => {
    playFor(world, sender, FIVE, 2);
    open(friend, lastPack(sender), 4);
    world.advance(86_400_000);
    const lines = (await new Response(exportCsv(world, 'duels')).text()).trim().split('\n').map((line) => line.split(','));
    const [shared, winner] = [lines[0]!.indexOf('shared'), lines[0]!.indexOf('winner')];
    const last = lines.filter((line) => line[2] === '4');
    expect(last.map((line) => [line[winner], line[shared]]).sort()).toEqual([['M2', '0'], ['M4', '1']]);
  });
});
