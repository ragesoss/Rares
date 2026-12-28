import type { APIRequestContext } from '@playwright/test';
import { DEMO, expect, read, test, toast } from './play.ts';

const headers = { Authorization: 'Bearer e2e' };
interface Booking { day: string; guest: { token: string; name: string } | null }

/** Give somebody a day. Each test has its own, because they all run at the same time. */
async function book(request: APIRequestContext, name: string, at: number): Promise<{ day: string; token: string }> {
  const days: Booking[] = await (await request.get(`${DEMO}/api/admin/hosts`, { headers })).json();
  const { day } = days[at]!;
  const booked: Booking[] = await (await request.post(`${DEMO}/api/admin/hosts`, { headers, data: { day, name } })).json();
  return { day, token: booked.find((booking) => booking.day === day)!.guest!.token };
}

test('a host gets their day ready', async ({ page, request }, { project }) => {
  test.slow();
  const phone = project.name === 'phone';
  const { token } = await book(request, 'Dana', phone ? 4 : 5);
  await page.goto(`${DEMO}/host/${token}`);
  await expect(page.getByRole('heading', { name: /^\d+ \w+ is your day$/ })).toBeVisible();
  const state = page.locator('.host-state');
  await expect(state).toContainText('Still missing: a beautiful picture, a strange picture, a funny picture, a moving picture, a fascinating picture and the one you keep.');
  await expect(page.getByText('“Five pictures. Dana kept one. Guess which.”')).toBeVisible();

  for (const kind of ['beautiful', 'strange', 'funny', 'moving', 'fascinating']) {
    await page.getByRole('button', { name: `Find a ${kind} picture` }).click();
    const found = page.getByRole('dialog', { name: `A ${kind} picture` }).getByRole('button', { name: /^Use “/ });
    // No picture can be in two fives, and the other browser is looking for some at the same time.
    await (phone ? found.first() : found.last()).click();
    await expect(page.getByRole('button', { name: `Find a ${kind} picture` })).toHaveCount(0);
  }
  await expect(state).toContainText('Still missing: the one you keep.');
  await page.getByLabel('I keep this one').nth(3).check();
  await page.getByLabel('A hint for people who’ve never met you').fill('I always fall for the odd one.');
  await page.getByLabel('What’s the story?').first().fill('Nobody has ever asked me about this one.');
  await page.getByRole('button', { name: 'Move the beautiful one down' }).click();
  await expect(state).toContainText('Ready to go. 4 pictures have no story yet.');
  await expect(state).toContainText('Saved');

  // It's all still there for whoever has the link.
  await page.reload();
  await expect(state).toContainText('Ready to go.');
  await expect(page.locator('.host-slots > li').nth(1).getByText('The beautiful one')).toBeVisible();
  await expect(page.locator('.host-slots > li').nth(1).getByLabel('What’s the story?')).toHaveValue('Nobody has ever asked me about this one.');
  await expect(page.getByLabel('I keep this one').nth(3)).toBeChecked();

  await page.getByRole('button', { name: 'Get the picture to post' }).click();
  await expect(page.getByRole('dialog', { name: 'Post the five' }).getByAltText(/^Five numbered pictures/)).toBeVisible();
});

test('what a host has typed isn’t lost', async ({ page, request }, { project }) => {
  const { token } = await book(request, 'Dana', project.name === 'phone' ? 6 : 7);
  const desk = async () => (await request.get(`${DEMO}/api/host/${token}`)).json();
  await page.clock.install();
  await page.goto(`${DEMO}/host/${token}`);
  const state = page.locator('.host-state');
  const [about, site] = [page.getByLabel('One line about you'), page.getByLabel('Your site, if you like')];

  // Not when the connection is gone for a while.
  await page.route('**/api/host/*', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await about.fill('I paint boats.');
  await page.clock.runFor(1_000);
  await expect(state).toContainText('Not saved yet. We’ll keep trying.');
  await page.unroute('**/api/host/*');
  await page.clock.runFor(9_000);
  await expect(state).toContainText('Saved');
  expect(await desk()).toMatchObject({ about: 'I paint boats.' });

  // Not because of an address that isn't finished, or comes without the part nobody types.
  await about.fill('I paint boats and harbors.');
  await site.fill('miachen');
  await expect(page.getByText('That isn’t a whole address yet, so nobody gets to see it.')).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(state).toContainText('Saved');
  expect(await desk()).toMatchObject({ about: 'I paint boats and harbors.', url: '' });
  await site.fill('miachen.example');
  await page.clock.runFor(1_000);
  await expect(state).toContainText('Saved');
  expect(await desk()).toMatchObject({ url: 'https://miachen.example/' });

  // And not by going somewhere else right after.
  await about.fill('I paint boats, harbors and gulls.');
  await page.getByRole('link', { name: 'Rare Commons, home' }).click();
  await expect(page.locator('.tile')).toHaveCount(5);
  await expect.poll(async () => (await desk()).about).toBe('I paint boats, harbors and gulls.');
});

test('a picture that arrives after the search was closed changes nothing', async ({ page, request }, { project }) => {
  const { token } = await book(request, 'Dana', project.name === 'phone' ? 8 : 9);
  const [card] = await (await request.get(`${DEMO}/api/host/${token}/shelf/strange`)).json();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/host/*/pictures', async (route) => {
    await held;
    await route.fulfill({ json: card });
  });
  await page.goto(`${DEMO}/host/${token}`);
  await page.getByRole('button', { name: 'Find a strange picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'A strange picture' });
  await dialog.getByRole('textbox').fill('File:Something strange.jpg');
  await dialog.getByRole('textbox').press('Enter');
  await expect(dialog.getByRole('button', { name: 'Looking…' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const answered = page.waitForResponse('**/api/host/*/pictures');
  release();
  await answered;
  await page.waitForTimeout(300);
  await expect(page.getByRole('button', { name: 'Find a strange picture' })).toBeVisible();
});

test('a link to a day that isn’t there says so', async ({ page }) => {
  await page.goto('/host/nonsense');
  await expect(page.getByText('This link doesn’t lead to a day.')).toBeVisible();
});

test('the operator books hosts and sees whether it’s working', async ({ page }, { project }) => {
  await page.goto(`${DEMO}/desk`);
  await page.getByLabel('Admin token').fill('wrong');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Admin token').fill('e2e');
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { name: 'Do people come back?' })).toBeVisible();
  await expect(page.getByText('Groups still playing in their second week')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The last two weeks' })).toBeVisible();

  const name = `Sam of ${project.name}`;
  await page.getByLabel('Day', { exact: true }).selectOption({ index: project.name === 'phone' ? 10 : 14 });
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Give them the day' }).click();
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('0 of 5 pictures');
  // All of a host's work would be gone, so a double click doesn't do it.
  await row.getByRole('button', { name: 'Take it back' }).dblclick();
  await read(page);
  await row.getByRole('button', { name: 'Yes, take it back' }).click();
  await expect(row).toHaveCount(0);
});

test('the operator has the last word on a report', async ({ page, request }) => {
  // A picture of its own, or the other browser would have settled it already.
  await page.goto(`${DEMO}/packs`);
  const pack = page.getByRole('button', { name: /^Open the .+ pack$/ }).first();
  await pack.click();
  await page.getByRole('button', { name: 'Report a picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'What’s wrong?' });
  await dialog.getByRole('radio', { name: 'Picture 1' }).check({ force: true });
  const sent = page.waitForResponse('**/api/reports');
  await dialog.getByRole('button', { name: /privacy/ }).click();
  const { card } = (await sent).request().postDataJSON();
  await expect(toast(page, 'That picture is out of play')).toBeVisible();

  const queue = async () => ((await (await request.get(`${DEMO}/api/admin/reports`, { headers })).json()) as { card: { id: number; name: string } }[]);
  const { name } = (await queue()).find((item) => item.card.id === card)!.card;
  await page.goto(`${DEMO}/desk`);
  await page.getByLabel('Admin token').fill('e2e');
  await page.getByRole('button', { name: 'Open' }).click();
  const item = page.locator('.desk-reports > li').filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(item.getByText('Reported as privacy')).toBeVisible();
  await item.getByRole('button', { name: 'Put it back' }).click();
  await expect(item).toHaveCount(0);
  expect((await queue()).map((entry) => entry.card.id)).not.toContain(card);
});
