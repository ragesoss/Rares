import type { APIRequestContext } from '@playwright/test';
import { DEMO, expect, test } from './play.ts';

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
  await row.getByRole('button', { name: 'Take it back' }).click();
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
  await expect(page.getByText('That picture is out of play')).toBeVisible();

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
