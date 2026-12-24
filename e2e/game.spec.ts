import type { Locator, Route } from '@playwright/test';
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
  // A number also opens the next pack, but not when it was meant for the suit and pressed twice.
  await page.keyboard.press('1');
  await page.waitForTimeout(1_000);
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
});

test('Tab always leads somewhere', async ({ page, hasTouch }) => {
  const attention = page.locator(':focus');
  const packs = page.getByRole('button', { name: /^Open the .+ pack$/ });
  await page.goto('/');
  const second = (await packs.nth(1).getAttribute('aria-label'))!;
  await packs.nth(1).press('Enter');
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(attention).toHaveAccessibleName(second);

  await page.keyboard.press('Enter');
  for (const round of [1, 2, 3, 4]) {
    await expect(page.getByRole('img', { name: `Choice ${round} of 4` })).toBeVisible();
    if (round === 1 && !hasTouch) {
      const closer = page.getByRole('button', { name: 'Look closer at picture 2' });
      for (const key of ['Escape', 'Enter']) {
        await closer.press('Enter');
        await expect(attention).toHaveAccessibleName('Close the larger view');
        await page.keyboard.press(key);
        await expect(attention).toHaveAccessibleName('Look closer at picture 2');
      }
    }
    await page.waitForTimeout(850);
    await picture(page, 'left').press('Enter');
  }
  await expect(page.getByRole('heading', { name: /You kept this one/ })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(attention).toHaveAccessibleName('Beautiful');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(packs).toHaveCount(3);
  await page.keyboard.press('Tab');
  await expect(attention).toHaveAccessibleName(/^Open the .+ pack$/);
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

test('an answer that gets lost on the way is given again', async ({ page }) => {
  await openPack(page);
  const losses = [
    async (route: Route) => route.fetch().then(() => route.abort('connectionreset')),
    async (route: Route) => route.fulfill({ body: '{"outcome":"fou' }),
  ];
  await page.route('**/api/packs/*/play', (route) => (losses.shift() ?? ((last: Route) => last.continue()))(route));
  await choose(page, ['right', 'right', 'left', 'left'], 'Moving');
  for (let i = 0; i < 2; i++) {
    await expect(page.getByRole('heading', { name: 'That didn’t go through' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
  }
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  expect(await (await page.request.get('/api/me')).json()).toMatchObject({ packs: 1, kept: 1 });
});

test('somebody we no longer know starts again as one new player', async ({ page }) => {
  await openPack(page);
  const [, before] = [await choose(page, ['left', 'left', 'left', 'left'], 'Strange'), await (await page.request.get('/api/me')).json()];
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.waitForTimeout(1_000);
  await page.keyboard.press('1');
  const players = new Set<string>();
  page.on('response', async (response) => new URL(response.url()).pathname === '/api/table' && players.add((await response.json()).me.id));
  await page.context().clearCookies();
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByText('We’ve lost track of who you are')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open the .+ pack$/ })).toHaveCount(3);
  await page.waitForTimeout(500);
  expect(players.size).toBe(1);
  expect(players).not.toContain(before.id);
});

test('packs stay shut while different ones are being dealt', async ({ page }) => {
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  await page.goto('/');
  const packs = page.locator('.fan-pack');
  await expect(packs).toHaveCount(3);
  let answer = () => {};
  const waiting = new Promise<void>((done) => (answer = done));
  await page.route('**/api/table', async (route) => {
    if (route.request().method() === 'POST') await waiting;
    await route.continue();
  });
  await page.waitForTimeout(500);
  const { x, y, width } = (await packs.first().boundingBox())!;
  await page.getByRole('button', { name: 'Deal me different packs' }).click();
  await page.mouse.click(x + width / 2, y + 40);
  await page.waitForTimeout(300);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const dealt = page.waitForResponse((response) => response.request().method() === 'POST');
  answer();
  await dealt;
  await packs.first().click();
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
});

test('a late answer to a report leaves the next pack alone', async ({ page }) => {
  let answer = () => {};
  const waiting = new Promise<void>((done) => (answer = done));
  await page.route('**/api/reports', async (route) => {
    await waiting;
    await route.continue();
  });
  await openPack(page);
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  await page.getByRole('button', { name: 'Report a picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'What’s wrong?' });
  await dialog.getByRole('radio', { name: 'Picture 1' }).check({ force: true });
  await dialog.getByRole('button', { name: /upsetting/ }).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Put the pack down' }).click();
  await page.getByRole('button', { name: /^Open the .+ pack$/ }).nth(1).click();
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  answer();
  await expect(page.getByText('That picture is out of play')).toBeVisible();
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
});

test('an answer that comes in late leaves the next pack alone', async ({ page }) => {
  let answer = () => {};
  const waiting = new Promise<void>((done) => (answer = done));
  await page.route('**/api/packs/*/play', async (route) => {
    await waiting;
    await route.fulfill({ status: 409, json: { error: 'judged', message: 'You’ve already seen those.' } });
  });
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Strange');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Open the .+ pack$/ }).nth(1).click();
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  answer();
  await expect(page.getByText('You’ve already seen those.')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
});

test('a double tap on the last pick doesn’t say why it was worth keeping', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPack(page);
  for (const round of [1, 2, 3, 4]) {
    await expect(page.getByRole('img', { name: `Choice ${round} of 4` })).toBeVisible();
    await page.waitForTimeout(500);
    if (round < 4) await picture(page, 'left').click();
  }
  // What would a second tap hit, as soon as there is something to hit? Only the page itself can look that quickly.
  const hit = await picture(page, 'left').evaluate(async (last: HTMLButtonElement) => {
    last.click();
    const suit = () => document.querySelector('.suits button');
    while (!suit()) await new Promise(requestAnimationFrame);
    const box = suit()!.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button')?.dataset.suit ?? 'nothing';
  });
  expect(hit).toBe('nothing');
  await page.getByRole('button', { name: 'Moving', exact: true }).click();
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
});

test('holding a key down picks once', async ({ page }) => {
  await openPack(page);
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  await page.waitForTimeout(600);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole('img', { name: 'Choice 2 of 4' })).toBeVisible();
});

test('closing the larger view does nothing else', async ({ page, hasTouch }) => {
  await openPack(page);
  const closer = page.getByRole('button', { name: 'Close the larger view' });
  const tapOn = async (print: Locator) => {
    const { x, y, width, height } = (await print.boundingBox())!;
    if (hasTouch) await page.touchscreen.tap(x + width / 2, y + height / 2);
    else await page.mouse.click(x + width / 2, y + height / 2);
  };
  for (const round of [1, 2, 3, 4]) {
    await expect(page.getByRole('img', { name: `Choice ${round} of 4` })).toBeVisible();
    await page.waitForTimeout(600);
    // Without a mouse, you hold the picture down instead.
    if (round === 1 && !hasTouch) {
      await page.getByRole('button', { name: 'Look closer at picture 1' }).click();
      await expect(closer).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await tapOn(picture(page, 'left'));
      await expect(closer).toBeHidden();
      await page.waitForTimeout(400);
      await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
    }
    await picture(page, 'left').click();
  }
  const kept = page.getByRole('button', { name: 'Look closer', exact: true });
  await kept.click();
  await expect(closer).toBeVisible();
  await tapOn(kept);
  await expect(closer).toBeHidden();
  await page.waitForTimeout(400);
  await expect(closer).toBeHidden();
  await expect(page.getByRole('heading', { name: /You kept this one/ })).toBeVisible();
});

test('news waits until it has been closed', async ({ page }) => {
  await openPack(page);
  await choose(page, ['left', 'left', 'left', 'left'], 'Funny');
  await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
  const [{ card }] = await (await page.request.get('/api/binder')).json();
  let read = 0;
  await page.route('**/api/feed', async (route) => {
    if (route.request().method() === 'POST') {
      read = route.request().postDataJSON().read;
      return route.fulfill({ json: { ok: true } });
    }
    await route.fulfill({ json: [7, 9].map((id) => ({ id, kind: 'climb', card, tier: 2, points: 4, at: Date.now(), by: null, pack: null })) });
  });
  await page.route('**/api/table', async (route) => {
    const table = await (await route.fetch()).json();
    await route.fulfill({ json: { ...table, me: { ...table.me, unseen: read ? 0 : 2 } } });
  });
  await page.goto('/');
  const news = page.getByRole('button', { name: '2 cards climbed while you were away' });
  await news.click();
  await page.getByRole('dialog').getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: card.name })).toBeVisible();
  await page.goBack();

  await news.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(news).toBeHidden();
  expect(read).toBe(9);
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

test('pictures come back with the connection, and the pack is still there', async ({ page }) => {
  const pictures = /https:\/\/(thumb|upload)\.wikimedia\.org\//;
  await page.route(pictures, (route) => route.abort());
  await page.route('**/api/reports', (route) => route.abort());
  await openPack(page);
  await expect(page.getByText('Can’t reach Rares')).toBeVisible();
  await expect(page.locator('.picture[data-failed]')).toHaveCount(2);

  await page.unroute(pictures);
  await standIn(page);
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(page.locator('.picture[data-ready]')).toHaveCount(2);
  await choose(page, ['left', 'left', 'left', 'left'], 'Moving');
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

test('the Daily Five changes over while somebody is looking', async ({ page }) => {
  await page.clock.install();
  await page.goto('/daily');
  await expect(page.getByRole('button', { name: 'Open today’s five' }).last()).toBeVisible();
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/daily');
  await page.clock.fastForward('24:00:00');
  await asked;
  await expect(page.getByRole('button', { name: 'Open today’s five' }).last()).toBeVisible();
});

test('a day that never was says so', async ({ page }) => {
  for (const day of ['nonsense', '2026-13-45', '2020-01-01']) {
    await page.goto(`/daily/${day}`);
    await expect(page.getByText('There was no Daily Five on that day.')).toBeVisible();
  }
});

test('the Daily Five can be played once', async ({ page }) => {
  await page.clock.install();
  await page.goto('/daily');
  await page.getByRole('button', { name: 'Open today’s five' }).last().click();
  await choose(page, ['right', 'left', 'right', 'left'], 'Fascinating');
  await expect(page.getByRole('heading', { name: 'The Daily Five so far' })).toBeVisible();
  await expect(page.getByText('You kept this one')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Daily Five so far' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open today’s five' })).toHaveCount(0);

  // Back at the table, that is only true until midnight.
  await page.goto('/');
  await expect(page.getByText('You’ve played.')).toBeVisible();
  await page.clock.fastForward('24:00:00');
  await expect(page.getByText('The same five for everyone.')).toBeVisible();
});

test('a report that doesn’t go through says so in front of the dialog', async ({ page }) => {
  await openPack(page);
  await expect(page.getByRole('img', { name: 'Choice 1 of 4' })).toBeVisible();
  await page.getByRole('button', { name: 'Report a picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'What’s wrong?' });
  await dialog.getByRole('radio', { name: 'Picture 1' }).check({ force: true });
  await page.route('**/api/reports', (route) => route.abort());
  await dialog.getByRole('button', { name: /upsetting/ }).click();
  await expect(dialog.getByRole('status')).toHaveText('Can’t reach Rares. Check your connection and try again.');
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
