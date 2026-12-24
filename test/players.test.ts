import { beforeEach, describe, expect, it } from 'vitest';
import {
  adoptWikimedia, authenticate, binder, createLink, feed, forget, goByOwnName, leaders, me, mergePlayers, playerById, profile, redeemLink, register,
  rename, setTopFive,
} from '../src/server/players.ts';
import { rollOver } from '../src/server/daily.ts';
import type { PlayerRow } from '../src/server/db.ts';
import { groupPage } from '../src/server/groups.ts';
import { dealTable } from '../src/server/packs.ts';
import { DAILY_WIN_POINTS } from '../src/shared/rules.ts';
import { DAY, type World, card, createWorld, friends, join, keepCard, look, playFor, reload, stockWorld } from './helpers.ts';

let world: World;
beforeEach(() => {
  world = createWorld();
  stockWorld(world);
});

describe('sessions', () => {
  it('open with their own token only', async () => {
    const { player, token } = await register(world);
    expect(await authenticate(world, token)).toMatchObject({ id: player.id });
    expect(await authenticate(world, `${token}x`)).toBeNull();
    expect(await authenticate(world, undefined)).toBeNull();
  });
  it('are not stored in a usable form', async () => {
    const { token } = await register(world);
    expect(JSON.stringify(world.db.all('SELECT * FROM sessions'))).not.toContain(token);
  });
});

it('gives everyone a different name, and another on request', async () => {
  const names = new Set<string>();
  for (let i = 0; i < 200; i++) names.add((await join(world)).name);
  expect(names.size).toBe(200);
  const player = await join(world);
  expect(rename(world, player)).not.toBe(player.name);
});

describe('moving to another device', () => {
  it('folds what the new device has into the old one and leaves both signed in', async () => {
    const phone = await register(world);
    const laptop = await register(world);
    playFor(world, phone.player, [1, 2, 3, 4, 5], 1);
    playFor(world, laptop.player, [11, 12, 13, 14, 15], 12);
    dealTable(world, laptop.player);

    const link = await createLink(world, phone.player);
    const moved = await redeemLink(world, link, laptop.player, true);
    expect(moved.player.id).toBe(phone.player.id);
    expect(binder(world, phone.player.id).map((entry) => entry.card.id).sort()).toEqual([1, 12]);
    expect(me(world, phone.player.id)).toMatchObject({ points: 2, packs: 2, kept: 2 });
    expect(card(world, 12).finder_id).toBe(phone.player.id);
    expect(playerById(world, laptop.player.id)).toBeUndefined();
    for (const token of [phone.token, laptop.token, moved.token]) {
      expect((await authenticate(world, token))?.id).toBe(phone.player.id);
    }
    expect(world.db.all('SELECT 1 FROM cards WHERE held_by IS NOT NULL')).toEqual([]);
  });

  it('asks before anything anybody has done changes hands, and asking costs nothing', async () => {
    const [mine, sender] = [await join(world), await join(world)];
    playFor(world, mine, [1, 2, 3, 4, 5], 1);
    const link = await createLink(world, sender);
    const before = me(world, mine.id);
    await expect(redeemLink(world, link, mine)).rejects.toMatchObject({ code: 'confirm', message: expect.stringContaining(`makes you ${sender.name}`) as string });
    await expect(redeemLink(world, link, mine)).rejects.toMatchObject({ code: 'confirm' });
    expect(me(world, mine.id)).toEqual(before);
    expect((await redeemLink(world, link, mine, true)).player.id).toBe(sender.id);
  });

  it('asks somebody who has kept nothing but is in a group, or a stranger’s link would let the stranger in', async () => {
    const { code, people: [ann] } = await friends(world, 'Ann', 'Bob');
    const stranger = await join(world);
    const link = await createLink(world, stranger);
    await expect(redeemLink(world, link, ann!)).rejects.toMatchObject({ code: 'confirm', message: expect.stringContaining('your groups included') as string });
    expect(groupPage(world, reload(world, stranger), code)).toMatchObject({ member: false });
  });

  it('never folds away a binder that belongs to a Wikimedia account', async () => {
    const { player: mine } = await adoptWikimedia(world, await join(world), { sub: '77', username: 'Example user' });
    playFor(world, mine, [1, 2, 3, 4, 5], 1);
    const sender = await join(world);
    const link = await createLink(world, sender);
    await expect(redeemLink(world, link, mine)).rejects.toMatchObject({ code: 'confirm', message: expect.stringContaining('sign in with Wikimedia again') as string });
    expect((await redeemLink(world, link, mine, true)).player.id).toBe(sender.id);
    expect(binder(world, mine.id)).toHaveLength(1);
    expect(binder(world, sender.id)).toEqual([]);
  });

  it('says so when both devices are the same player already', async () => {
    const player = await join(world);
    const link = await createLink(world, player);
    await expect(redeemLink(world, link, player)).rejects.toMatchObject({ code: 'same' });
    // The link still works where it was meant to.
    expect((await redeemLink(world, link, null)).player.id).toBe(player.id);
  });

  it('works once, and not for long', async () => {
    const player = await join(world);
    const link = await createLink(world, player);
    await redeemLink(world, link, null);
    await expect(redeemLink(world, link, null)).rejects.toThrow(/expired/);
    const late = await createLink(world, player);
    world.advance(16 * 60_000);
    await expect(redeemLink(world, late, null)).rejects.toThrow(/expired/);
  });
});

describe('two binders that turn out to be one person’s', () => {
  let phone: PlayerRow;
  let laptop: PlayerRow;
  beforeEach(async () => {
    phone = await join(world);
    laptop = await join(world);
  });
  const total = () => world.db.get<{ points: number }>('SELECT SUM(points) AS points FROM events WHERE player_id = ?', phone.id)!.points;

  it('count a card in both of them once, from when it was first kept', async () => {
    playFor(world, laptop, [1, 2, 3, 4, 5], 1);
    for (const id of [12, 13, 14, 15]) world.db.run('UPDATE cards SET tier = 1 WHERE id = ?', id);
    playFor(world, phone, [1, 12, 13, 14, 15], 1);
    setTopFive(world, phone, [1]);
    for (const id of [22, 23, 24, 25]) world.db.run('UPDATE cards SET tier = 2 WHERE id = ?', id);
    playFor(world, await join(world), [1, 22, 23, 24, 25], 1);
    // One for keeping it, and what it gained since: from 1 to 25 for the laptop, from 5 to 25 for the phone.
    expect([laptop, phone].map((player) => me(world, player.id).points)).toEqual([25, 21]);

    mergePlayers(world, laptop.id, phone.id);
    expect(me(world, phone.id)).toMatchObject({ points: 25, kept: 1, packs: 2 });
    expect(total()).toBe(25);
    expect(binder(world, phone.id)).toMatchObject([{ card: { id: 1, tier: 3 }, slot: 1, found: true }]);
  });

  it('count a day played on both of them once', async () => {
    world.db.run(`UPDATE cards SET state = 'final', tier = 4, tier_at = id WHERE id BETWEEN 1 AND 10`);
    const vote = (player: PlayerRow, pick: number) => {
      const cards = JSON.parse(rollOver(world)!.cards) as number[];
      keepCard(world, player, cards[pick]!);
      return cards[pick]!;
    };
    const backed = vote(phone, 0);
    vote(laptop, 0);
    vote(await join(world), 0);
    world.advance(DAY);
    // The next day they back different cards.
    const kept = vote(phone, 1);
    const dropped = vote(laptop, 2);
    expect(card(world, backed).tier).toBe(5);
    expect([phone, laptop].map((player) => me(world, player.id).points)).toEqual([2 + DAILY_WIN_POINTS, 2 + DAILY_WIN_POINTS]);

    mergePlayers(world, laptop.id, phone.id);
    expect(me(world, phone.id)).toMatchObject({ points: 2 + DAILY_WIN_POINTS, kept: 2, streak: 2, playedToday: true });
    expect(binder(world, phone.id).map((entry) => entry.card.id).sort()).toEqual([backed, kept].sort());
    expect(binder(world, phone.id).map((entry) => entry.card.id)).not.toContain(dropped);
    expect(world.db.all('SELECT 1 FROM packs WHERE day IS NOT NULL')).toHaveLength(3);
  });

  it('join up a streak kept on two devices', async () => {
    world.db.run(`UPDATE cards SET state = 'final', tier = 4, tier_at = id WHERE id <= 30`);
    const vote = (player: PlayerRow) => keepCard(world, player, (JSON.parse(rollOver(world)!.cards) as number[])[0]!);
    for (const player of [phone, null, laptop, phone, laptop]) {
      if (player) vote(player);
      world.advance(DAY);
    }
    expect([phone, laptop].map((player) => reload(world, player).streak)).toEqual([1, 1]);
    mergePlayers(world, laptop.id, phone.id);
    expect(me(world, phone.id)).toMatchObject({ streak: 3, playedToday: false });
  });

  it('keep a streak from the time when days began at midnight', () => {
    // At two in the morning, by today's reckoning, it's still the day before.
    const days = ['2026-05-28', '2026-05-29', '2026-05-30', '2026-05-31', '2026-06-01'];
    for (const day of days) {
      world.db.run(
        `INSERT INTO packs (id, player_id, day, theme, tier, cards, dealt_at, held_at, played_at, kept_id, counted) VALUES (?, ?, ?, 'wild', 0, '[1]', 0, 0, ?, 1, 1)`,
        `old-${day}`, phone.id, day, Date.parse(`${day}T02:00:00Z`),
      );
    }
    world.db.run('UPDATE players SET streak = 5, last_daily = ? WHERE id = ?', days.at(-1)!, phone.id);
    mergePlayers(world, laptop.id, phone.id);
    expect(me(world, phone.id).streak).toBe(5);
  });

  it('keep one opinion of a pack they sent to each other', async () => {
    playFor(world, phone, [1, 2, 3, 4, 5], 1);
    const { id } = world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ?', phone.id)!;
    look(world, laptop, id);
    world.advance(20_000);
    keepCard(world, laptop, 2, id);
    expect(me(world, phone.id).friends).toBe(1);

    mergePlayers(world, laptop.id, phone.id);
    expect(world.db.all('SELECT 1 FROM duels')).toHaveLength(4);
    expect(binder(world, phone.id).map((entry) => entry.card.id).sort()).toEqual([1, 2]);
    // Nobody is told that they opened their own pack.
    expect(feed(world, reload(world, phone))).toEqual([]);
    expect(me(world, phone.id)).toMatchObject({ points: 2, packs: 1, friends: 0 });
  });
});

describe('signing in with Wikimedia', () => {
  it('keeps their cards, and their made-up name until they ask for their own', async () => {
    const player = await join(world);
    expect(() => goByOwnName(world, player)).toThrow(/Sign in/);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    const session = await adoptWikimedia(world, player, { sub: '77', username: 'Example user' });
    expect(session.player).toMatchObject({ id: player.id, name: player.name, wm_name: 'Example user' });
    expect(me(world, player.id)).toMatchObject({ kept: 1, wikimedia: 'Example user', ownName: false });
    expect(JSON.stringify([profile(world, player.page), leaders(world, 'all')])).not.toContain('Example user');

    goByOwnName(world, session.player);
    expect(me(world, player.id)).toMatchObject({ name: 'Example user', ownName: true });
    expect(rename(world, session.player)).not.toBe('Example user');
    expect(me(world, player.id).ownName).toBe(false);
  });
  it('follows a username that has changed, but only for those who go by it', async () => {
    const { player: open } = await adoptWikimedia(world, null, { sub: '1', username: 'One' });
    const { player: shy } = await adoptWikimedia(world, null, { sub: '2', username: 'Two' });
    goByOwnName(world, open);
    await adoptWikimedia(world, null, { sub: '1', username: 'First' });
    await adoptWikimedia(world, null, { sub: '2', username: 'Second' });
    expect(reload(world, open)).toMatchObject({ name: 'First', wm_name: 'First' });
    expect(reload(world, shy)).toMatchObject({ name: shy.name, wm_name: 'Second' });
  });
  it('gives nobody else’s name away', async () => {
    const taken = await join(world);
    const { player } = await adoptWikimedia(world, null, { sub: '1', username: taken.name });
    expect(goByOwnName(world, player)).toBe(`${taken.name} (Wikimedia)`);
    // Asking again doesn't make it any longer.
    expect(goByOwnName(world, reload(world, player))).toBe(`${taken.name} (Wikimedia)`);
    expect(reload(world, taken).name).toBe(taken.name);
  });
  it('brings a second device’s progress into the same account', async () => {
    const first = await adoptWikimedia(world, await join(world), { sub: '77', username: 'Example user' });
    const other = await join(world);
    playFor(world, other, [1, 2, 3, 4, 5], 1);
    const second = await adoptWikimedia(world, other, { sub: '77', username: 'Example user' });
    expect(second.player.id).toBe(first.player.id);
    expect(binder(world, first.player.id)).toHaveLength(1);
  });
  it('never merges two different Wikimedia accounts', async () => {
    const one = await adoptWikimedia(world, null, { sub: '1', username: 'One' });
    const two = await adoptWikimedia(world, one.player, { sub: '2', username: 'Two' });
    expect(two.player.id).not.toBe(one.player.id);
    expect(playerById(world, one.player.id)).toMatchObject({ wm_name: 'One' });
  });
});

describe('the top five', () => {
  it('holds cards from the binder, in order', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    playFor(world, player, [11, 12, 13, 14, 15], 12);
    setTopFive(world, player, [12, 1]);
    expect(profile(world, player.page).top.map((entry) => entry.id)).toEqual([12, 1]);
    setTopFive(world, player, [1]);
    expect(profile(world, player.page).top.map((entry) => entry.id)).toEqual([1]);
  });
  it('rejects cards the player does not have, without losing what was there', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    setTopFive(world, player, [1]);
    expect(() => setTopFive(world, player, [1, 99])).toThrow(/not in your binder/);
    expect(profile(world, player.page).top.map((entry) => entry.id)).toEqual([1]);
    expect(() => setTopFive(world, player, [1, 1])).toThrow(/different/);
  });
});

it('ranks this week separately from all time', async () => {
  const [early, late] = [await join(world), await join(world)];
  playFor(world, early, [1, 2, 3, 4, 5], 1);
  playFor(world, early, [6, 7, 8, 9, 10], 6);
  world.advance(8 * 86_400_000);
  playFor(world, late, [11, 12, 13, 14, 15], 11);
  expect(leaders(world, 'all').map((entry) => entry.player.id)).toEqual([early.page, late.page]);
  expect(leaders(world, 'week').map((entry) => entry.player.id)).toEqual([late.page]);
  expect(leaders(world, 'all')[0]!.best).toMatchObject({ tier: 1 });
});

it('forgets a player on request but keeps the votes', async () => {
  const { player, token } = await adoptWikimedia(world, null, { sub: '77', username: 'Example user' });
  goByOwnName(world, player);
  playFor(world, player, [1, 2, 3, 4, 5], 1);
  forget(world, player);
  expect(await authenticate(world, token)).toBeNull();
  const after = reload(world, player);
  expect(after.name).toMatch(/^Former player/);
  for (const table of world.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
    expect(JSON.stringify(world.db.all(`SELECT * FROM ${table.name}`))).not.toContain('Example user');
  }
  expect(binder(world, player.id)).toEqual([]);
  expect(card(world, 1)).toMatchObject({ tier: 1, finder_id: null });
  expect(world.db.all('SELECT 1 FROM duels')).toHaveLength(4);
});
