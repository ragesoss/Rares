import { KEPT, choose, expect, openPack, picture, standIn, test } from './play.ts';

test('a new player opens a pack, keeps a card and finds it in the binder', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Open a pack/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open the .+ pack$/ })).toHaveCount(3);

  await openPack(page);
  await choose(page, ['left', 'right', 'left', 'right'], 'Strange');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  const name = await page.locator('.facts h2').innerText();
  await expect(page.getByRole('link', { name: 'See it on Commons' })).toHaveAttribute('href', /^https:\/\/commons\.wikimedia\.org\//);

  await page.getByRole('button', { name: 'Back to the table' }).click();
  await page.goto('/binder');
  await expect(page.locator('.pockets').getByAltText(name)).toBeVisible();
  await page.reload();
  await expect(page.locator('.pockets').getByAltText(name)).toBeVisible();
});

test('nothing about the pictures leaks before the choice is made', async ({ page }) => {
  const table = page.waitForResponse('**/api/table');
  await page.goto('/');
  const { packs } = await (await table).json();
  for (const pack of packs) for (const card of pack.cards) expect(Object.keys(card).sort()).toEqual(['height', 'id', 'original', 'thumb', 'width']);
});

test('the whole pack can be played from the keyboard', async ({ page }) => {
  await openPack(page);
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  for (const [round, key] of ['ArrowLeft', 'ArrowRight', 'ArrowRight', 'ArrowLeft'].entries()) {
    await expect(page.getByRole('img', { name: `Choice ${round + 1} of 4` })).toBeVisible();
    await page.waitForTimeout(850);
    await page.keyboard.press(key);
  }
  await expect(page.getByRole('heading', { name: /You kept this one/ })).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
});

test('undo takes back the last pick', async ({ page }) => {
  await openPack(page);
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  const before = await picture(page, 'right').locator('img').getAttribute('src');
  await page.waitForTimeout(600);
  await picture(page, 'left').click();
  await expect(page.getByRole('img', { name: 'Choice 2 of 4' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  await expect(picture(page, 'right').last().locator('img')).toHaveAttribute('src', before!);
});

test('the back button puts the pack down', async ({ page }) => {
  await openPack(page);
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: /^Open the .+ pack$/ })).toHaveCount(3);
  await expect(page).toHaveURL('/');
});

test('a rushed pack is explained, not rewarded', async ({ page }) => {
  // The engine tests cover the clock. This makes sure the player hears about it.
  await page.route('**/api/packs/*/play', async (route) => {
    const reveal = await (await route.fetch()).json();
    await route.fulfill({ json: { ...reveal, outcome: 'rushed', to: reveal.from } });
  });
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByRole('heading', { name: 'Too quick to count' })).toBeVisible();
});

test('a lost connection doesn’t lose the picks', async ({ page }) => {
  await openPack(page);
  await page.route('**/api/packs/*/play', (route) => route.abort());
  await choose(page, ['right', 'right', 'left', 'left'], 'Moving');
  await expect(page.getByRole('heading', { name: 'That didn’t go through' })).toBeVisible();
  await page.unroute('**/api/packs/*/play');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
});

test('a picture that won’t load gets the pack swapped', async ({ page }) => {
  let missing = '';
  await page.route(/https:\/\/(thumb|upload)\.wikimedia\.org\//, (route) => {
    // Whatever is asked for first is the picture that isn't there.
    const file = new URL(route.request().url()).pathname.split('/').find((part) => /\.jpe?g$/i.test(part))!;
    missing ||= file;
    return file === missing ? route.fulfill({ status: 404 }) : route.fallback();
  });
  await openPack(page);
  await expect(page.getByText('so here’s a different pack')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open the .+ pack$/ })).toHaveCount(3);
  missing = 'all is well again';
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
});

test('friends open the same pack and compare', async ({ page, browser }) => {
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Funny');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  const kept = await page.locator('.facts h2').innerText();
  const links = page.evaluate(() => new Promise<string>((done) => {
    const catchLink = (text: string) => done(/https?:\S+/.exec(text)![0]);
    navigator.share = async (data) => catchLink(data!.url!);
    navigator.clipboard.writeText = async (text) => catchLink(text);
  }));
  await page.getByRole('button', { name: 'Ask a friend' }).click();

  const friend = await (await browser.newContext()).newPage();
  await standIn(friend);
  await friend.goto(await links);
  await friend.getByRole('button', { name: 'Open it' }).click();
  await choose(friend, ['left', 'left', 'left', 'left'], 'Beautiful');
  await expect(friend.getByRole('heading', { name: /^You and .+ agree$/ })).toBeVisible();
  await expect(friend.locator('.facts h2')).toHaveText(kept);

  await page.goto('/');
  await page.getByRole('button', { name: '1 friend opened your pack' }).click();
  await page.getByRole('link', { name: 'Compare picks' }).click();
  await expect(page.getByRole('heading', { name: 'Who kept what' })).toBeVisible();
  await expect(page.getByText('opened by 2 people')).toBeVisible();
});

test('the Daily Five can be played once', async ({ page }) => {
  await page.goto('/daily');
  await page.getByRole('button', { name: 'Open today’s five' }).last().click();
  await choose(page, ['right', 'left', 'right', 'left'], 'Fascinating');
  await expect(page.getByRole('heading', { name: 'The Daily Five so far' })).toBeVisible();
  await expect(page.getByText('You kept this one')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Daily Five so far' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open today’s five' })).toHaveCount(0);
});

test('a reported picture goes away and the player gets another pack', async ({ page, request }) => {
  await openPack(page);
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  await page.getByRole('button', { name: 'Report a picture' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Picture 1' }).check({ force: true });
  const done = page.waitForResponse('**/api/reports');
  await dialog.getByRole('button', { name: /upsetting/ }).click();
  const { card } = (await done).request().postDataJSON();
  await expect(page.getByRole('button', { name: /^Open the .+ pack$/ })).toHaveCount(3);
  const queue = await (await request.get('/api/admin/reports', { headers: { Authorization: 'Bearer e2e' } })).json();
  expect(queue.map((item: { card: { id: number } }) => item.card.id)).toContain(card);
});

test('a binder can move to another device', async ({ page, browser }) => {
  await openPack(page);
  await choose(page, ['left', 'right', 'right', 'left'], 'Beautiful');
  const name = await page.locator('.facts h2').innerText();
  await page.goto('/binder');
  const made = page.waitForResponse('**/api/me/link');
  await page.getByRole('button', { name: 'Link another device' }).click();
  const { url } = await (await made).json();

  const other = await (await browser.newContext()).newPage();
  await standIn(other);
  await other.goto(url);
  await expect(other.locator('.pockets').getByAltText(name)).toBeVisible();
  expect(other.url()).not.toContain('link=');
});

test('everything about a player can be deleted', async ({ page }) => {
  await openPack(page);
  await choose(page, ['left', 'right', 'right', 'left'], 'Beautiful');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.goto('/binder');
  const { me } = await page.evaluate(() => fetch('/api/table').then((response) => response.json()));
  await page.getByRole('button', { name: 'Delete everything about me' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /delete/i }).click();
  await expect.poll(async () => (await page.request.get(`/api/players/${me.id}`)).status()).toBe(404);
  await expect(page.getByRole('heading', { name: /Open a pack/ })).toBeVisible();
});
