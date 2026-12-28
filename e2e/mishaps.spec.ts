import type { Page } from '@playwright/test';
import type { Round } from '../src/shared/types.ts';
import { DEMO, expect, keep, read, say, showMe, somebody, test, tile } from './play.ts';

// Everything that goes wrong without anybody having done anything wrong: quick fingers, blocked cookies, a bad
// connection, and a day that ends in the middle of it all.

const today = async (page: Page): Promise<Round> => (await page.request.get('/api/rounds/today')).json();

test.describe('quick fingers', () => {
  test('a double tap on “Keep this one” stays in the round', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(5);
    await tile(page, 3).click();
    await read(page);
    await page.getByRole('button', { name: 'Keep this one' }).dblclick();
    await expect(page.getByRole('heading', { name: 'Which one did we keep?' })).toBeVisible();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'That’s everybody. Sure?' })).toBeHidden();
  });

  test('a double tap answers for one person, and hands nothing in', async ({ page }) => {
    await page.goto(DEMO);
    await keep(page, 1);
    const more = page.locator('.round-foot .count');
    const left = Number.parseInt(await more.innerText());
    expect(left).toBeGreaterThan(2);
    await read(page);
    await tile(page, 2).dblclick({ position: { x: 12, y: 30 } });
    await expect(more).toHaveText(`${left - 1} more to go`);
    const pass = page.getByRole('button', { name: 'No idea' });
    for (let still = left - 1; still > 1; still--) {
      await read(page);
      await pass.dblclick();
      await expect(more).toHaveText(`${still - 1} more to go`);
    }
    await read(page);
    await pass.dblclick();
    await page.waitForTimeout(700);
    await expect(page.getByRole('heading', { name: 'That’s everybody. Sure?' })).toBeVisible();
    await expect(page.locator('.round')).toHaveAttribute('data-phase', 'guessing');
  });

  test('neither does a key that is held down', async ({ page }) => {
    await page.goto(DEMO);
    await keep(page, 1);
    const more = page.locator('.round-foot .count');
    const left = Number.parseInt(await more.innerText());
    await page.getByRole('button', { name: 'No idea' }).focus();
    for (let turn = 0; turn < 40; turn++) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(30);
    }
    await page.keyboard.up('Enter');
    await expect(more).toHaveText(`${left - 1} more to go`);
  });

  test('a closer look keeps what was asked for, even on the way there', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(5);
    const { cards } = await today(page);
    await tile(page, 1).click();
    await expect(page.getByRole('dialog', { name: 'Picture 1 of 5' })).toBeVisible();
    await page.keyboard.press('5');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Which one did we keep?' })).toBeVisible();
    expect((await today(page)).mine).toBe(cards[4]!.id);
  });
});

test.describe('a closer look', () => {
  test('ends with the back button, and stays on the page', async ({ page }) => {
    await page.goto('/about');
    await page.getByRole('link', { name: 'Rare Commons, home' }).click();
    await expect(page.locator('.tile')).toHaveCount(5);
    await tile(page, 2).click();
    await expect(page.getByRole('dialog', { name: 'Picture 2 of 5' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.tile')).toHaveCount(5);
    // Closing it the other way leaves nothing behind either.
    await tile(page, 2).click();
    await page.getByRole('button', { name: 'Back to all five' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => history.state)).toBeNull();
    await page.goBack();
    await expect(page).toHaveURL('/about');
  });

  test('stays when it was picked up before the browser was done with the one before', async ({ page }) => {
    await page.goto('/about');
    await page.getByRole('link', { name: 'Rare Commons, home' }).click();
    await expect(page.locator('.tile')).toHaveCount(5);
    await tile(page, 2).click();
    await expect(page.getByRole('dialog', { name: 'Picture 2 of 5' })).toBeVisible();
    await page.evaluate(() => {
      const dialog = document.querySelector('dialog')!;
      dialog.addEventListener('close', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true })));
      dialog.close();
    });
    const next = page.getByRole('dialog', { name: 'Picture 4 of 5' });
    await expect(next).toBeVisible();
    await page.waitForTimeout(500);
    await expect(next).toBeVisible();
    // It has its own way back, and nothing is left over from the first one.
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.tile')).toHaveCount(5);
    await page.goBack();
    await expect(page).toHaveURL('/about');
  });

  test('keeps the keys working at the last one', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(5);
    await tile(page, 4).click();
    const next = page.getByRole('button', { name: 'Next picture' });
    await next.click();
    await expect(page.getByRole('dialog', { name: 'Picture 5 of 5' })).toBeVisible();
    await expect(next).toBeDisabled();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('dialog', { name: 'Picture 4 of 5' })).toBeVisible();
  });
});

test('a browser that refuses cookies is told so, and doesn’t make a new player with every try', async ({ page }) => {
  let players = 0;
  // Asked for by a browser of its own that forgets everything. `route.fetch` would remember the cookie.
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { cookie: _, ...headers } = await request.allHeaders();
    const own = Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(':')));
    const response = await fetch(request.url(), { method: request.method(), headers: own, body: request.postData() ?? undefined });
    if (response.headers.has('set-cookie')) players++;
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await page.goto('/');
  await expect(page.getByText('Your browser isn’t keeping our cookie')).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(players).toBeLessThanOrEqual(4);
});

test('pictures that won’t load are asked for twice, not all the time', async ({ page }) => {
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 2);
  await showMe(page);
  let asked = 0;
  await page.route(/https:\/\/(thumb|upload)\.wikimedia\.org\//, (route) => {
    asked++;
    return route.fulfill({ status: 429 });
  });
  await page.getByRole('button', { name: 'Post the five' }).click();
  await expect(page.getByText('One of the pictures won’t load right now.')).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(asked).toBeLessThanOrEqual(20);
});

test('a picture that can’t be sent can still be saved', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async () => { throw new Error('no'); };
    // Only a phone gets the sheet.
    const ask = window.matchMedia.bind(window);
    window.matchMedia = (query) => (query.includes('coarse') ? ({ matches: true } as MediaQueryList) : ask(query));
  });
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 2);
  await showMe(page);
  await page.getByRole('button', { name: 'Post the five' }).click();
  const dialog = page.getByRole('dialog', { name: 'Post the five' });
  await dialog.getByRole('button', { name: 'Send it' }).click();
  await expect(dialog.getByText('Save the picture and post it by hand.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Save the picture' })).toBeVisible();
});

test('guesses survive a reload', async ({ page }) => {
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 2);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'That’s everybody. Sure?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'The host, on picture 2. Take it back.' })).toBeVisible();
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
});

test('a slow answer doesn’t undo a newer one', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 2);
  // Coming back to the tab asks for the round again, and that takes its time.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/rounds/today', async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.clock.fastForward(15_000);
  const asked = page.waitForRequest('**/api/rounds/today');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await asked;
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  release();
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
});

test.describe('a day ends', () => {
  /** What the server would say on the day after, when the one before is over. */
  async function turn(page: Page): Promise<void> {
    await page.route('**/api/rounds/*', async (route) => {
      const response = await route.fetch();
      const round = (await response.json()) as Round;
      const isNew = route.request().url().endsWith('/today');
      const fresh = { mine: null, minds: [], answers: null, day: '2099-01-02', id: '2099-01-02', number: 2, closesAt: Date.now() + 80 * 86_400_000 };
      await route.fulfill({ response, json: isNew ? { ...round, ...fresh } : { ...round, closesAt: null } });
    });
    await page.clock.fastForward('24:00:00');
    await page.clock.runFor(6_000);
  }

  test('somebody who hasn’t kept one gets the new five', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(page.getByText('No. 1. First, keep the one you like best.')).toBeVisible();
    await turn(page);
    await expect(page.getByText('No. 2. First, keep the one you like best.')).toBeVisible();
  });

  test('somebody who is guessing gets to finish, and moves on when they like', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await keep(page, 1);
    await turn(page);
    await say(page, 'Which one did we keep?', 2);
    await turn(page);
    await showMe(page);
    await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
    await turn(page);
    await page.locator('.round-foot').getByRole('link', { name: 'Play today’s five' }).click();
    await expect(page.getByText('No. 2. First, keep the one you like best.')).toBeVisible();
    await expect(page).toHaveURL('/');
  });

  test('a closer look isn’t taken away', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(5);
    await tile(page, 2).click();
    await turn(page);
    await expect(page.getByRole('dialog', { name: 'Picture 2 of 5' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to all five' }).click();
    await page.clock.runFor(6_000);
    await expect(page.getByText('No. 2. First, keep the one you like best.')).toBeVisible();
  });
});

test('deleting everything leaves nothing on the table', async ({ page }) => {
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 2);
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  await page.getByRole('link', { name: 'Binder' }).locator('visible=true').click();
  await page.getByRole('button', { name: 'Delete everything about me' }).click();
  // What comes next takes a while, and that isn't filled with what has just been deleted.
  await page.route('**/api/rounds/today', async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue();
  });
  await read(page);
  await page.getByRole('button', { name: 'Delete it all' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('status', { name: 'Dealing' })).toBeVisible();
  await expect(page.locator('.tile')).toHaveCount(0);
  await expect(page.getByText('First, keep the one you like best.')).toBeVisible();
});

test('a group of twenty leaves room for the pictures', async ({ page, browser }) => {
  const names = ['Alexandra', 'Benjamin', 'Cat', 'Dimitri', 'Eleanor', 'Farid', 'Guadalupe', 'Hiroshi', 'Ingrid', 'João', 'Katarzyna', 'Lin', 'Mohammed', 'Nkechi', 'Olivia', 'Priya', 'Quentin', 'Rosa', 'Sam', 'Tove'];
  const faces = names.map((name, index) => ({ id: `f${index}`, name, colour: index % 8 }));
  const crowd = async (target: Page) => {
    await target.setViewportSize({ width: 360, height: 640 });
    await target.route('**/api/rounds/today', async (route) => {
      const response = await route.fetch();
      const round = (await response.json()) as Round;
      await route.fulfill({ response, json: { ...round, ready: round.mine === null ? faces : [] } });
    });
    await target.route('**/api/groups**', async (route) => {
      const response = await route.fetch();
      const answer = await response.json();
      const fill = (group: { people: object[] }) => ({ ...group, people: [...group.people, ...faces.slice(1).map((face) => ({ ...face, chosen: true, away: false }))] });
      await route.fulfill({ response, json: Array.isArray(answer) ? answer.map(fill) : answer.people ? fill(answer) : answer });
    });
  };
  await page.request.get('/api/hello');
  await page.request.put('/api/me/nickname', { data: { nickname: 'Ann', colour: 2 } });
  const { code } = await (await page.request.post('/api/groups', { data: { name: 'Everybody we know' } })).json();
  await crowd(page);
  await page.goto('/');
  await expect(page.getByText('and 18 others kept theirs.')).toBeVisible();
  // All of the first row, above the tabs.
  const [first, tabs] = [await tile(page, 1).boundingBox(), await page.locator('.tabs').boundingBox()];
  expect(first!.y + first!.height).toBeLessThan(tabs!.y);
  const wide = (target: Page) => target.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await wide(page)).toBeLessThanOrEqual(0);
  for (const [path, text] of [['/friends', 'Everybody we know'], [`/g/${code}`, 'Tove']] as const) {
    await page.goto(path);
    await expect(page.getByText(text).first()).toBeVisible();
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
  const outside = await somebody(browser);
  await crowd(outside);
  await outside.goto(new URL(`/g/${code}`, page.url()).href);
  await expect(outside.getByRole('button', { name: 'I’m in it already' }).or(outside.getByRole('heading', { name: 'Everybody we know' })).first()).toBeVisible();
  expect(await wide(outside)).toBeLessThanOrEqual(0);
});

test.describe('dialogs', () => {
  test('opened with a double tap, or with words selected in them, they stay open', async ({ page }) => {
    await page.goto('/friends');
    await page.getByRole('button', { name: 'Start a group' }).dblclick();
    const dialog = page.getByRole('dialog', { name: 'Start a group' });
    await expect(dialog).toBeVisible();
    const name = dialog.getByLabel('And the group?');
    await name.fill('Thursday crew');
    // Somebody marks what they've typed, and lets go outside.
    const box = (await name.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(4, 4, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    await expect(name).toHaveValue('Thursday crew');
    // Pressing outside to begin with does close it.
    await page.mouse.click(4, 4);
    await expect(dialog).toHaveCount(0);
  });
});

test('a page that can’t be drawn doesn’t take the others with it', async ({ page }) => {
  await page.route('**/api/rounds/today', (route) => route.fulfill({ json: { id: 'x', cards: [null] } }));
  await page.goto('/');
  await expect(page.getByText('Something went wrong on this page.')).toBeVisible();
  await page.getByRole('link', { name: 'Friends', exact: true }).locator('visible=true').click();
  await expect(page.getByRole('heading', { name: 'Friends' })).toBeVisible();
  await page.unroute('**/api/rounds/today');
  await page.getByRole('link', { name: 'Rare Commons, home' }).click();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.tile')).toHaveCount(5);
});

test('asking twice for more days brings each of them once', async ({ page }) => {
  await page.request.get(`${DEMO}/api/hello`);
  const [day] = await (await page.request.get(`${DEMO}/api/rounds`)).json();
  await page.route('**/api/rounds*', async (route) => {
    const before = Date.parse(new URL(route.request().url()).searchParams.get('before') ?? '2026-06-01');
    const days = Array.from({ length: 14 }, (_, index) => new Date(before - (index + 1) * 86_400_000).toISOString().slice(0, 10));
    await new Promise((done) => setTimeout(done, 200));
    await route.fulfill({ json: days.map((date, index) => ({ ...day, day: date, number: 900 - index })) });
  });
  await page.goto('/days');
  const rows = page.locator('.days ol > li');
  await expect(rows).toHaveCount(14);
  await page.getByRole('button', { name: 'Show more' }).dblclick();
  await expect(rows).not.toHaveCount(14);
  await page.waitForTimeout(500);
  const links = await rows.getByRole('link').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));
  expect([links.length, new Set(links).size]).toEqual([28, 28]);
});
