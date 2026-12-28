import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { DEMO, KEPT, brokenWords, choose, expect, keep, openPack, sayAnything, showMe, somebody, sticksOut, test, tile } from './play.ts';

/** Nothing sticks out at the side, and nothing is squeezed until its words break. */
async function fits(page: Page, where: string): Promise<void> {
  expect.soft(await sticksOut(page), `${where} scrolls sideways`).toEqual([]);
  expect.soft(await brokenWords(page), `${where} breaks words`).toEqual([]);
}

/** Nothing on this page gets in anybody's way, and everything has room. */
async function check(page: Page, where: string): Promise<void> {
  await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page }).analyze();
  const problems = violations.flatMap(({ id, nodes }) =>
    nodes
      // The words printed on a pack are artwork. Its button says "Open the Wild pack", which is better.
      .filter((node) => !(id === 'label-content-name-mismatch' && node.html.includes('Open ')))
      .map((node) => `${where} ${id}: ${node.target.join(' ')} ${node.any[0]?.message ?? ''}`));
  expect.soft(problems).toEqual([]);
  await fits(page, where);
}

async function visit(page: Page, path: string, where = path): Promise<void> {
  await page.goto(DEMO + path);
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(page.locator('.waiting')).toHaveCount(0);
  await check(page, where);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`accessible and in one piece, ${colorScheme}`, () => {
    test.beforeEach(async ({ page }) => {
      test.slow();
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    });

    test('a round from start to finish', async ({ page }) => {
      await visit(page, '/', 'five pictures');
      await tile(page, 1).click();
      await expect(page.getByRole('dialog', { name: 'Picture 1 of 5' })).toBeVisible();
      await check(page, 'a closer look');
      await page.getByRole('button', { name: 'Back to all five' }).click();
      await keep(page, 2);
      await check(page, 'guessing');
      await sayAnything(page);
      await check(page, 'sure?');
      await showMe(page);
      // Without the movement, but one at a time all the same.
      await expect(page.getByRole('heading', { name: 'What you were looking at' })).toBeVisible({ timeout: 15_000 });
      await check(page, 'answers');
      await page.getByRole('button', { name: 'Post the five' }).click();
      await expect(page.getByAltText(/^Five numbered pictures/)).toBeVisible();
      await check(page, 'post');
    });

    test('friends', async ({ page }) => {
      await visit(page, '/friends');
      await page.getByRole('button', { name: 'Start another group' }).click();
      await check(page, 'start a group');
      await page.getByRole('button', { name: 'Close', exact: true }).click();
      await page.getByRole('link', { name: /Pretend friends/ }).click();
      await expect(page.getByRole('heading', { name: 'What we know so far' })).toBeVisible();
      await check(page, 'a group');
      const group = page.url();
      await page.getByRole('button', { name: 'Settings' }).click();
      await check(page, 'settings');
      // Seen from outside.
      await page.context().clearCookies();
      await page.goto(DEMO);
      await expect(page.locator('.tile')).toHaveCount(5);
      await page.goto(group);
      await expect(page.getByRole('button', { name: 'I’m in' })).toBeVisible();
      await check(page, 'an invitation');
    });

    test('earlier days, packs and everything else', async ({ page }) => {
      await visit(page, '/days');
      await page.locator('.days ol > li').first().getByRole('link').click();
      await expect(page.locator('.tile')).toHaveCount(5);
      await check(page, 'an earlier day');
      await visit(page, '/packs');
      await page.getByRole('button', { name: /^Open the .+ pack$/ }).first().click();
      await choose(page, ['left', 'right', 'left', 'right'], 'Moving');
      await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
      await check(page, 'reveal');
      const [{ card }] = await (await page.request.get(`${DEMO}/api/binder`)).json();
      const me = await (await page.request.get(`${DEMO}/api/me`)).json();
      for (const path of ['/binder', '/gallery', '/finders', `/p/${me.page}`, `/card/${card.id}`, '/about', '/nowhere']) await visit(page, path);
    });

    test('both desks', async ({ page, request }, { project }) => {
      await visit(page, '/desk', 'the desk’s door');
      await page.getByLabel('Admin token').fill('e2e');
      await page.getByRole('button', { name: 'Open' }).click();
      await expect(page.getByRole('heading', { name: 'Do people come back?' })).toBeVisible();
      await check(page, 'the desk');

      const headers = { Authorization: 'Bearer e2e' };
      const free = await (await request.get(`${DEMO}/api/admin/hosts`, { headers })).json();
      const { day } = free[17 + (project.name === 'phone' ? 0 : 2) + (colorScheme === 'dark' ? 1 : 0)];
      const booked = await (await request.post(`${DEMO}/api/admin/hosts`, { headers, data: { day, name: 'Dana' } })).json();
      await visit(page, `/host/${booked.find((booking: { day: string }) => booking.day === day).guest.token}`, 'a host’s desk');
      // Four of these run at the same time, and no two hosts can have the same picture. The desk's own tests take the first and the last.
      const kind = ['beautiful', 'strange', 'funny', 'moving'][(project.name === 'phone' ? 0 : 1) + (colorScheme === 'dark' ? 2 : 0)];
      await page.getByRole('button', { name: `Find a ${kind} picture` }).click();
      const shelf = page.getByRole('dialog', { name: `A ${kind} picture` }).getByRole('button', { name: /^Use “/ });
      await expect(shelf.first()).toBeVisible();
      await check(page, 'the shelf');
      await shelf.nth(Math.floor((await shelf.count()) / 2)).click();
      await check(page, 'a host’s desk with a picture');
    });
  });
}

test('the game name fits beside the navigation', async ({ page }) => {
  await page.goto('/');
  const home = page.getByRole('link', { name: 'Rare Commons, home' });
  await expect(home).toHaveText('Rare Commons');
  await expect(page).toHaveTitle('Rare Commons');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 800, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const lines = await home.evaluate((link) => {
      const range = document.createRange();
      range.selectNodeContents(link);
      return range.getClientRects().length;
    });
    expect(lines, `game name at ${width}px`).toBe(1);
    await expect(page.getByRole('button', { name: 'Sound' })).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole('link', { name: 'About', exact: true }).click();
  await expect(page).toHaveTitle('About — Rare Commons');
});

test('a small phone is big enough', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const see = async (path: string) => {
    await page.goto(DEMO + path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.locator('.waiting')).toHaveCount(0);
    await page.waitForTimeout(300);
    await fits(page, path);
  };
  await see('/');
  await tile(page, 3).click();
  await fits(page, 'a closer look');
  await page.getByRole('button', { name: 'Keep this one' }).click();
  await expect(page.locator('.round')).toHaveAttribute('data-phase', 'guessing');
  await fits(page, 'guessing');
  // Only the host gets a guess, so everybody else has a button in the table.
  const { id, minds, cards } = await (await page.request.get(`${DEMO}/api/rounds/today`)).json();
  const host = minds.find((mind: { kind: string }) => mind.kind !== 'friend');
  await page.request.post(`${DEMO}/api/rounds/${id}/guess`, { data: { guesses: [[host.id, cards[0].id]] } });
  await see('/');
  await expect(page.locator('.people').getByRole('button', { name: 'Guess' }).first()).toBeVisible();
  await page.goto(`${DEMO}/friends`);
  await page.getByRole('link', { name: /Pretend friends/ }).click();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
  await page.waitForTimeout(300);
  await fits(page, 'a group');
  await page.getByRole('button', { name: 'Settings' }).click();
  await fits(page, 'settings');
  for (const path of ['/friends', '/days', '/packs', '/binder', '/gallery', '/finders', '/about', '/desk']) await see(path);
});

test('no name is too long for a phone', async ({ page, browser }) => {
  test.slow();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPack(page);
  await choose(page, ['left', 'right', 'left', 'right'], 'Moving');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.goto('/');
  await keep(page, 1);
  await sayAnything(page);
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'What you were looking at' })).toBeVisible();
  const me = await (await page.request.get('/api/me')).json();
  const [{ card }] = await (await page.request.get('/api/binder')).json();
  await page.request.put('/api/me/nickname', { data: { nickname: 'Ann', colour: 2 } });
  const { code } = await (await page.request.post('/api/groups', { data: { name: 'Us' } })).json();
  // Somebody to have a row in the table afterwards.
  const { request } = await somebody(browser);
  const at = (path: string) => new URL(`/api/${path}`, page.url()).href;
  await request.get(at('hello'));
  const { cards } = await (await request.get(at('rounds/today'))).json();
  await request.post(at('rounds/today/keep'), { data: { card: cards[2].id, ms: 5_000 } });
  await request.put(at('me/nickname'), { data: { nickname: 'Ben', colour: 3 } });
  expect((await request.post(at(`groups/${code}/join`), { data: {} })).ok()).toBe(true);

  const long = 'Lichtbildwerkstättenverzeichnis'.repeat(3);
  await page.route('**/api/**', async (route) => {
    const response = await route.fetch();
    // The gallery may still be empty, depending on what the other tests have kept so far.
    const text = route.request().url().includes('/api/gallery') ? JSON.stringify({ cards: [card], total: 1, next: null }) : await response.text();
    await route.fulfill({ response, body: text.replace(/"(name|nickname|author|description|made|story|hint|about|license)":"(?:[^"\\]|\\.)*"/g, `"$1":"${long}"`) });
  });
  for (const path of ['/', '/friends', `/g/${code}`, '/binder', '/gallery', '/finders', `/p/${me.page}`, `/card/${card.id}`, '/about']) {
    await page.goto(path);
    if (path === '/') await expect(page.locator('.people table')).toBeVisible();
    if (path !== '/about') await expect(page.getByText(long).or(page.getByAltText(long)).first()).toBeAttached();
    await page.waitForTimeout(300);
    await fits(page, path);
  }
});

test('a link can lead to one spot on a page, from here and from outside', async ({ page }) => {
  await page.goto('/packs');
  await page.getByRole('link', { name: 'What rare means here' }).click();
  await expect(page).toHaveURL('/about#rare');
  await expect(page.getByRole('heading', { name: /rare/i }).first()).toBeInViewport();
  await page.goto('/nowhere');
  await page.goto('/about#hosts');
  await expect(page.getByRole('heading', { name: 'Who picks the five?' })).toBeInViewport();
});

test('links shared elsewhere come with a title and a picture', async ({ request }) => {
  const home = await (await request.get('/')).text();
  expect(home).toContain('<meta property="og:image"');
  expect(home).toContain('Guess which.');
  expect((await request.get('/og.jpg')).headers()['content-type']).toBe('image/jpeg');
  expect((await request.get('/daily.xml')).headers()['content-type']).toContain('atom');
});
