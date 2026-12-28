import { DEMO, expect, handedOver, keep, say, sayAnything, showMe, somebody, test, tile, toast } from './play.ts';

test('a fresh install opens with a community vote and links to Commons', async ({ page }) => {
  await page.goto('http://localhost:8897/');
  await expect(page.getByRole('heading', { name: 'Five pictures. One wins the day. Guess which.' })).toBeVisible();
  await keep(page, 1);
  await say(page, 'Which one will most people keep?', 2);
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'Now we wait' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'See it on Commons' })).toHaveCount(5);
});

// The test host in hosted.ts kept picture 2.

test('a newcomer keeps one, guesses ours and reads the stories', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Five pictures. We kept one. Guess which.' })).toBeVisible();
  await expect(page.getByText('No. 1. First, keep the one you like best.')).toBeVisible();
  await keep(page, 5);

  await expect(page.getByText('“Hint 1”')).toBeVisible();
  await say(page, 'Which one did we keep?', 3);
  await expect(page.getByRole('heading', { name: 'That’s everybody. Sure?' })).toBeVisible();
  // Not sure after all.
  await page.getByRole('button', { name: 'The host, on picture 3. Take it back.' }).click();
  await say(page, 'Which one did we keep?', 2);
  await showMe(page);

  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  await expect(page.getByText('We kept number 2.')).toBeVisible();
  const story = page.locator('#story-2');
  await expect(story.getByRole('heading', { name: 'Picture 102' })).toBeVisible();
  await expect(story.getByRole('list', { name: 'Kept by' })).toHaveText('RWe did');
  await expect(story.getByRole('link', { name: 'Read more at example.org' })).toHaveAttribute('href', /^https:\/\/www\.example\.org\//);
  await expect(story.getByRole('link', { name: 'See it on Commons' })).toHaveAttribute('href', /^https:\/\/commons\.wikimedia\.org\//);

  // Kept is kept.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  await tile(page, 4).click();
  await expect(page.locator('#story-4')).toBeInViewport();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('nothing gives the answer away before the guess', async ({ page }) => {
  const asked = page.waitForResponse('**/api/rounds/today');
  await page.goto('/');
  const before = await (await asked).json();
  for (const card of before.cards) expect(Object.keys(card).sort()).toEqual(['alt', 'height', 'id', 'original', 'thumb', 'width']);
  expect(before).toMatchObject({ mine: null, minds: [], answers: null });
  expect(JSON.stringify(before.host)).not.toMatch(/Hint 1|\d{5}/);

  const kept = page.waitForResponse('**/keep');
  await keep(page, 1);
  const after = await (await kept).json();
  expect(after.minds).toMatchObject([{ id: 'host', chosen: true, guess: null, kept: null }]);
  expect(after.answers).toBeNull();
});

test('having no idea is fine, and so is having one after all', async ({ page }) => {
  await page.goto('/');
  await keep(page, 4);
  await say(page, 'Which one did we keep?', 'no idea');
  await expect(page.getByText('Tap a face to move it.')).toBeHidden();
  await page.getByRole('button', { name: 'Have a guess about us after all' }).click();
  await say(page, 'Which one did we keep?', 'no idea');
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'Here’s who kept what' })).toBeVisible();
  await expect(page.getByText('We kept number 2.')).toBeVisible();
});

test('it can be played from the keyboard alone', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(5);
  await tile(page, 3).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Picture 3 of 5' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Picture 4 of 5' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator(':focus')).toHaveAccessibleName(/^Look closer\. Picture 3/);

  await page.keyboard.press('5');
  await expect(page.getByRole('dialog', { name: 'Picture 5 of 5' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Which one did we keep?' })).toBeVisible();
  await page.keyboard.press('2');
  await expect(page.locator(':focus')).toHaveAccessibleName('Show me');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  expect((await (await page.request.get('/api/rounds/today')).json()).mine).toBe(105);
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAccessibleName(/^Picture 1/);
});

test('it works without moving parts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await keep(page, 1);
  await say(page, 'Which one did we keep?', 4);
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'You didn’t see that coming' })).toBeVisible();
  await expect(page.getByText('We kept number 2. You said 4.')).toBeVisible();
});

test('a double tap has a closer look and keeps nothing', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(5);
  await page.waitForTimeout(600);
  await tile(page, 2).dblclick();
  await expect(page.getByRole('dialog', { name: 'Picture 2 of 5' })).toBeVisible();
  await page.waitForTimeout(400);
  expect((await (await page.request.get('/api/rounds/today')).json()).mine).toBeNull();
});

test('two tabs can’t keep two', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(5);
  const other = await context.newPage();
  await other.route(/wikimedia\.org/, (route) => route.abort());
  await other.goto('/');
  await keep(other, 1);
  await tile(page, 3).click();
  await page.getByRole('button', { name: 'Keep this one' }).click();
  await expect(page.getByText('You’ve already kept one of these.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Which one did we keep?' })).toBeVisible();
  expect((await (await page.request.get('/api/rounds/today')).json()).mine).toBe(101);
});

test('a lost connection loses nothing', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(5);
  await page.route('**/keep', (route) => route.abort());
  await tile(page, 1).click();
  await page.getByRole('button', { name: 'Keep this one' }).click();
  await expect(page.getByText('Can’t reach Rare Commons')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Five pictures. We kept one. Guess which.' })).toBeVisible();
  await page.unroute('**/keep');
  await keep(page, 1);

  await page.route('**/guess', (route) => route.abort());
  await say(page, 'Which one did we keep?', 2);
  await showMe(page);
  await expect(page.getByText('Can’t reach Rare Commons')).toBeVisible();
  // Not even going somewhere else in between.
  await page.getByRole('link', { name: 'About' }).click();
  await page.goBack();
  await page.unroute('**/guess');
  await showMe(page);
  await expect(page.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
});

test('the day changes while somebody is looking', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('.tile')).toHaveCount(5);
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/rounds/today');
  await page.clock.fastForward('24:00:00');
  await asked;
});

test('a day that never was says so, and so does one that is still to come', async ({ page }) => {
  for (const day of ['nonsense', '2026-13-45', '2020-01-01']) {
    await page.goto(`/day/${day}`);
    await expect(page.getByText(/There was no five on that day\.|Those five pictures aren’t here/)).toBeVisible();
  }
  await page.goto('/day/2099-01-01');
  await expect(page.getByText('That day hasn’t come yet. Its five are still a secret.')).toBeVisible();
});

test('a friend who follows a link guesses whoever sent it', async ({ page, browser }) => {
  await page.goto('/');
  await keep(page, 3);
  await say(page, 'Which one did we keep?', 1);
  await showMe(page);
  await page.getByRole('button', { name: 'Post the five' }).click();
  const dialog = page.getByRole('dialog', { name: 'Post the five' });
  await expect(dialog.getByAltText(/^Five numbered pictures/)).toBeVisible();
  const message = handedOver(page);
  await dialog.getByRole('button', { name: 'Copy the words' }).click();
  const [, words, link] = /^(.+)\nThe answer is in the game: (\S+)$/.exec(await message)!;
  expect(words).toBe('Five pictures. I kept one. Guess which.');

  const friend = await somebody(browser);
  await friend.goto(link!);
  const { name } = await (await page.request.get('/api/me')).json();
  await expect(friend.getByRole('heading', { name: `Five pictures. ${name} kept one. Guess which.` })).toBeVisible();
  await keep(friend, 1);
  await say(friend, `Which one did ${name} keep?`, 3);
  await say(friend, 'Which one did we keep?', 'no idea');
  await showMe(friend);
  await expect(friend.getByRole('heading', { name: `You read ${name} right` })).toBeVisible();

  // And the sender hears about it.
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'What they thought you’d keep' })).toBeVisible();
  await expect(page.getByText('1 person has guessed yours, and was right.')).toBeVisible();
  await expect(page.locator('.said')).toHaveText('3 1×');
});

test('a report goes in without spoiling anybody’s day', async ({ page }) => {
  await page.goto('/');
  await tile(page, 3).click();
  let sent: unknown;
  await page.route('**/api/reports', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { pulled: false, table: null } });
  });
  await page.getByRole('button', { name: 'Report this picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'What’s wrong?' });
  await expect(dialog.getByText('after a few reports if somebody picked it for Today’s five')).toBeVisible();
  await dialog.getByRole('button', { name: /upsetting/ }).click();
  await expect(toast(page, 'Thanks. Someone will check it.')).toBeVisible();
  expect(sent).toMatchObject({ card: 103, reason: 'sensitive' });
  await expect(page.locator('.tile')).toHaveCount(5);
});

test('a day somebody missed can still be played', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${DEMO}/days`);
  const day = page.locator('.days ol > li').nth(1);
  await expect(day.getByText('Play it')).toBeVisible();
  await day.getByRole('link').click();
  await expect(page.getByText(/^This was No\. \d+, on \d+ \w+\. First, keep the one you like best\.$/)).toBeVisible();
  await keep(page, 2);
  await sayAnything(page, false);
  await showMe(page);
  // Whoever has seen enough people for one day doesn't have to wait for all of them.
  await expect(page.getByRole('heading', { name: /kept number \d\.$/ })).toBeVisible();
  await page.getByRole('button', { name: 'All at once' }).click();
  await expect(page.getByRole('heading', { name: 'Here’s who kept what' })).toBeVisible({ timeout: 1_000 });
  await page.getByRole('link', { name: 'Earlier days' }).click();
  await expect(day.getByText('You kept one')).toBeVisible();
});
