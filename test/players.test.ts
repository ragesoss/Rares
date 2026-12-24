import { beforeEach, describe, expect, it } from 'vitest';
import {
  adoptWikimedia, authenticate, binder, createLink, forget, leaders, me, playerById, profile, redeemLink, register, rename, setTopFive,
} from '../src/server/players.ts';
import { dealTable } from '../src/server/packs.ts';
import { type World, card, createWorld, join, playFor, reload, stockWorld } from './helpers.ts';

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
  it('folds the new device’s binder into the old one and leaves both signed in', async () => {
    const phone = await register(world);
    const laptop = await register(world);
    playFor(world, phone.player, [1, 2, 3, 4, 5], 1);
    playFor(world, laptop.player, [11, 12, 13, 14, 15], 12);
    dealTable(world, laptop.player);

    const link = await createLink(world, phone.player);
    const moved = await redeemLink(world, link, laptop.player);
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

describe('signing in with Wikimedia', () => {
  it('names the player after the account and keeps their cards', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    const session = await adoptWikimedia(world, player, { sub: '77', username: 'Example user' });
    expect(session.player).toMatchObject({ id: player.id, name: 'Example user', wm_name: 'Example user' });
    expect(() => rename(world, session.player)).toThrow(/Wikimedia/);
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
    expect(playerById(world, one.player.id)).toMatchObject({ name: 'One' });
  });
});

describe('the top five', () => {
  it('holds cards from the binder, in order', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    playFor(world, player, [11, 12, 13, 14, 15], 12);
    setTopFive(world, player, [12, 1]);
    expect(profile(world, player.id).top.map((entry) => entry.id)).toEqual([12, 1]);
    setTopFive(world, player, [1]);
    expect(profile(world, player.id).top.map((entry) => entry.id)).toEqual([1]);
  });
  it('rejects cards the player does not have, without losing what was there', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    setTopFive(world, player, [1]);
    expect(() => setTopFive(world, player, [1, 99])).toThrow(/not in your binder/);
    expect(profile(world, player.id).top.map((entry) => entry.id)).toEqual([1]);
    expect(() => setTopFive(world, player, [1, 1])).toThrow(/different/);
  });
});

it('ranks this week separately from all time', async () => {
  const [early, late] = [await join(world), await join(world)];
  playFor(world, early, [1, 2, 3, 4, 5], 1);
  playFor(world, early, [6, 7, 8, 9, 10], 6);
  world.advance(8 * 86_400_000);
  playFor(world, late, [11, 12, 13, 14, 15], 11);
  expect(leaders(world, 'all').map((entry) => entry.player.id)).toEqual([early.id, late.id]);
  expect(leaders(world, 'week').map((entry) => entry.player.id)).toEqual([late.id]);
  expect(leaders(world, 'all')[0]!.best).toMatchObject({ tier: 1 });
});

it('forgets a player on request but keeps the votes', async () => {
  const { player, token } = await register(world);
  playFor(world, player, [1, 2, 3, 4, 5], 1);
  const before = reload(world, player);
  forget(world, player);
  expect(await authenticate(world, token)).toBeNull();
  const after = reload(world, player);
  expect(after.name).toMatch(/^Former player/);
  expect(after.pseudonym).not.toBe(before.pseudonym);
  expect(binder(world, player.id)).toEqual([]);
  expect(card(world, 1)).toMatchObject({ tier: 1, finder_id: null });
  expect(world.db.all('SELECT 1 FROM duels')).toHaveLength(4);
});
