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

test('packs that lay around are checked before they are opened', async ({ page }) => {
  await page.goto('/');
  const packs = page.getByRole('button', { name: /^Open the .+ pack$/ });
  await expect(packs).toHaveCount(3);
  await page.clock.setFixedTime(Date.now() + 5 * 60_000);
  const checked = page.waitForResponse('**/api/table');
  await packs.first().click();
  await checked;
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  await page.goBack();

  // If somebody else has the cards by now, it says so before anything has been chosen.
  await page.route('**/api/table', async (route) => {
    const table = await (await route.fetch()).json();
    await route.fulfill({ json: { ...table, packs: table.packs.map((pack: { id: string }) => ({ ...pack, id: `new-${pack.id}` })) } });
  });
  await page.clock.setFixedTime(Date.now() + 10 * 60_000);
  await packs.first().click();
  await expect(page.getByText('its cards went to somebody else')).toBeVisible();
  await expect(packs).toHaveCount(3);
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

test('a link never takes over a binder without asking', async ({ page, browser }) => {
  const makeLink = async () => {
    const made = page.waitForResponse('**/api/me/link');
    await page.goto('/binder');
    await page.getByRole('button', { name: 'Link another device' }).click();
    return (await (await made).json()).url as string;
  };
  const other = await (await browser.newContext()).newPage();
  await standIn(other);
  await openPack(other);
  await choose(other, ['left', 'right', 'right', 'left'], 'Beautiful');
  await expect(other.getByRole('heading', { name: KEPT })).toBeVisible();
  await other.goto('/binder');
  const name = await other.getByRole('heading', { level: 1 }).innerText();
  const url = await makeLink();
  const theirs = await page.getByRole('heading', { level: 1 }).innerText();

  await other.goto(url);
  const dialog = other.getByRole('dialog', { name: 'Open this binder here?' });
  await expect(dialog).toContainText(theirs);
  await expect(dialog).toContainText('The card you’ve kept here goes into it');
  await dialog.getByRole('button', { name: 'No, keep what’s here' }).click();
  await expect(dialog).toBeHidden();
  await expect(other.getByRole('heading', { level: 1 })).toHaveText(name);

  // Asking didn't use the link up, and it works in a tab that is already on the page.
  await other.goto(url);
  await dialog.getByRole('button', { name: 'Yes, open it' }).click();
  await expect(other.getByRole('heading', { level: 1 })).toHaveText(theirs);
  await expect(other.locator('.pockets.sheet li')).toHaveCount(1);
});

test('nobody goes by their Wikimedia name without asking for it', async ({ page }) => {
  // Signing in takes Wikimedia itself, so this only looks at what somebody who has done it is told.
  await page.route('**/api/table', async (route) => {
    const table = await (await route.fetch()).json();
    await route.fulfill({ json: { ...table, me: { ...table.me, wikimedia: 'Example user' }, config: { ...table.config, wikimediaLogin: true } } });
  });
  await page.route('**/api/me/name/wikimedia', async (route) => {
    const me = await (await page.request.get('/api/me')).json();
    await route.fulfill({ json: { ...me, name: 'Example user', wikimedia: 'Example user', ownName: true } });
  });
  await page.goto('/binder');
  const name = page.getByRole('heading', { level: 1 });
  await expect(name).not.toHaveText('Example user');
  await expect(page.getByText('Other players know you only as')).toBeVisible();
  await page.getByRole('button', { name: 'Use my Wikimedia name' }).click();
  const dialog = page.getByRole('dialog', { name: 'Go by Example user?' });
  await expect(dialog).toContainText('which pictures you passed over');
  await dialog.getByRole('button', { name: 'Use my Wikimedia name' }).click();
  await expect(name).toHaveText('Example user');
  await expect(page.getByRole('button', { name: 'Give me a made-up name' })).toBeVisible();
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
