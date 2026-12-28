import type { Page } from '@playwright/test';
import { DEMO, expect, handedOver, keep, read, say, sayAnything, showMe, somebody, test, toast } from './play.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

/** Ann starts a group and gets its link. */
async function startGroup(page: Page): Promise<string> {
  await page.goto('/friends');
  await button(page, 'Start a group').click();
  const dialog = page.getByRole('dialog', { name: 'Start a group' });
  await dialog.getByLabel('What do they call you?').fill('Ann');
  await dialog.getByLabel('And the group?').fill('Thursday crew');
  await dialog.getByRole('button', { name: 'Get the link' }).click();
  await expect(page.getByRole('heading', { name: 'Thursday crew' })).toBeVisible();
  const message = handedOver(page);
  await button(page, 'Send the link').click();
  const [, words, link] = /^(.+)\n(\S+)$/.exec(await message)!;
  expect(words).toBe('Thursday crew on Rare Commons: five pictures a day. Everybody keeps one, and guesses who kept what. Are you in?');
  return link!;
}

async function join(page: Page, link: string, name: string): Promise<void> {
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Thursday crew' })).toBeVisible();
  await page.getByLabel('What do they call you?').fill(name);
  await button(page, 'I’m in').click();
  await expect(page.locator('.tile')).toHaveCount(5);
}

test('a group plays a day', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  const ben = await somebody(browser);
  await join(ben, link, 'Ben');

  // Ben goes first, and has to say what Ann is going to do.
  await keep(ben, 1);
  await say(ben, 'Which one did we keep?', 2);
  await expect(ben.getByText('They haven’t looked yet, so you’ll find out later.')).toBeVisible();
  await say(ben, 'Which one will Ann keep?', 5);
  await showMe(ben);
  await expect(ben.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  // In between, it says how many got that one, once enough of the other tests have played.
  await expect(ben.getByText(/^We kept number 2\. (\d+% of players got that one\. )?Ann hasn’t kept one yet\.$/)).toBeVisible();
  const first = handedOver(ben);
  await button(ben, 'Tell the group').click();
  expect(await first).toBe(`Rare Commons No. 1: five pictures, and I kept one. Guess which.\nStill missing: Ann\n${link}`);

  await ann.goto('/');
  await expect(ann.getByText('Ben kept theirs.')).toBeVisible();
  await keep(ann, 5);
  await say(ann, 'Which one did we keep?', 3);
  await say(ann, 'Which one did Ben keep?', 1);
  await showMe(ann);
  await expect(ann.getByRole('heading', { name: 'You read 1 of 2' })).toBeVisible();
  const row = ann.getByRole('row', { name: /Ben/ });
  await expect(row.getByAltText('number 1')).toBeVisible();
  await expect(row.getByAltText('number 5')).toBeVisible();
  await expect(row.getByRole('img', { name: 'Right' })).toHaveCount(2);
  const second = handedOver(ann);
  await button(ann, 'Tell the group').click();
  expect(await second).toBe(`Rare Commons No. 1: I read Ben right. 🟩\n${link}`);

  // Ben finds out by looking again.
  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'Ann kept number 5. You knew!' })).toBeVisible();
  await expect(ben.getByRole('heading', { name: 'You read them both' })).toBeVisible();

  await ann.getByRole('link', { name: 'Friends', exact: true }).locator('visible=true').click();
  await expect(ann.getByText('Everybody else has kept one.')).toBeVisible();
  await ann.getByRole('link', { name: /Thursday crew/ }).click();
  await expect(ann.getByRole('heading', { name: 'Who reads the others best' })).toBeVisible();
  await expect(ann.locator('.readers li')).toHaveCount(2);
});

test('somebody who comes later can still be guessed', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  await ann.goto('/');
  await keep(ann, 2);
  await say(ann, 'Which one did we keep?', 2);
  await showMe(ann);
  await expect(ann.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();

  const cat = await somebody(browser);
  await join(cat, link, 'Cat');
  await keep(cat, 4);
  await ann.reload();
  await button(ann, 'Guess Cat’s').click();
  await say(ann, 'Which one did Cat keep?', 4);
  await showMe(ann);
  await expect(ann.getByRole('heading', { name: 'You read them both' })).toBeVisible();
});

test('somebody who comes later is heard before the score counts them, and closes nothing', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  const ben = await somebody(browser);
  await join(ben, link, 'Ben');
  await ann.clock.install();
  await ann.goto('/');
  await keep(ann, 2);
  await say(ann, 'Which one did we keep?', 2);
  await say(ann, 'Which one will Ben keep?', 4);
  await showMe(ann);
  await expect(ann.getByRole('heading', { name: 'You read us like a book' })).toBeVisible();
  await button(ann, 'Post the five').click();
  const post = ann.getByRole('dialog', { name: 'Post the five' });
  await expect(post.getByAltText(/^Five numbered pictures/)).toBeVisible();

  // Every headline from here on, in the order they came.
  await ann.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const note = () => {
      const now = document.querySelector('.round-lead h1')?.textContent;
      if (now && now !== said.at(-1)) said.push(now);
    };
    note();
    new MutationObserver(note).observe(document.querySelector('.round-lead')!, { childList: true, characterData: true, subtree: true });
  });
  await keep(ben, 4);
  // Nobody looks for news while a dialog is open.
  await ann.clock.runFor(25_000);
  await expect(post).toBeVisible();
  await post.getByRole('button', { name: 'Close', exact: true }).click();
  await ann.clock.runFor(6_000);
  await expect(ann.getByRole('heading', { name: 'You read them both' })).toBeVisible();
  expect(await ann.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
    'You read us like a book', 'Ben kept number 4. You knew!', 'You read them both',
  ]);
});

test('somebody who turns up in a second browser is still the same person', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  const ben = await somebody(browser);
  await join(ben, link, 'Ben');
  await keep(ben, 3);

  // A chat app opens the link in a browser of its own, which has never seen Ben.
  const chat = await somebody(browser);
  await chat.goto(link);
  await button(chat, 'I’m one of them already').click();
  await expect(chat.getByRole('dialog', { name: 'This browser doesn’t know you' })).toContainText('go to Friends and choose “Play on another device”');

  await ben.goto('/friends');
  const made = ben.waitForResponse('**/api/me/link');
  await button(ben, 'Play on another device').click();
  const { url } = await (await made).json();
  await expect(ben.getByRole('dialog', { name: 'Play on another device' })).toContainText(url);

  await chat.goto(url);
  await expect(toast(chat, 'You’re Ben here, too.')).toBeVisible();
  // Ben has kept one, so what's left are the questions.
  await expect(chat.getByRole('heading', { name: 'Which one did we keep?' })).toBeVisible();
  await chat.goto(link);
  await expect(chat.locator('.members li')).toHaveText([/Ann.*not yet/, /You.*kept one/]);
});

test('nobody is waited for forever, but they can be asked back', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  await join(await somebody(browser), link, 'Ben');
  await ann.goto('/');
  await keep(ann, 2);
  // Days would have to go by for this, so the answer is changed on its way instead.
  await ann.route('**/api/groups/*', async (route) => {
    const response = await route.fetch();
    const group = await response.json();
    await route.fulfill({ response, json: { ...group, people: group.people.map((person: { name: string }) => ({ ...person, away: person.name === 'Ben' })) } });
  });
  await ann.goto(link);
  await expect(ann.locator('.members li')).toHaveText([/You.*kept one/, /Ben.*away/]);
  await expect(button(ann, /^Nudge/)).toBeHidden();
  const message = handedOver(ann);
  await button(ann, 'Ask Ben back').click();
  expect(await message).toBe(`Rare Commons No. 1: Ben, we miss you.\n${link}`);
});

test('whoever made a group looks after it', async ({ page: ann, browser }) => {
  const link = await startGroup(ann);
  const ben = await somebody(browser);
  await join(ben, link, 'Ben');

  await ann.reload();
  await button(ann, 'Settings').click();
  const dialog = ann.getByRole('dialog', { name: 'This group' });
  await dialog.getByLabel('Its name').fill('Friday crew');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(ann.getByRole('heading', { name: 'Friday crew' })).toBeVisible();

  // Neither happens by accident: the question appears right under the finger, so the second half of a double tap doesn't answer it.
  await dialog.getByRole('button', { name: 'Take out' }).dblclick();
  await read(ann);
  await dialog.getByRole('button', { name: 'Yes, take Ben out' }).click();
  await expect(dialog.getByText('Take somebody out')).toBeHidden();
  await dialog.getByRole('button', { name: 'It got around. Change it' }).dblclick();
  await read(ann);
  await dialog.getByRole('button', { name: 'Yes, make a new one' }).click();
  await expect(ann.getByText('The old link has stopped working.')).toBeVisible();
  await expect(ann).not.toHaveURL(link);

  await ben.goto(link);
  await expect(ben.getByText('This link doesn’t lead to a group.')).toBeVisible();
  await ben.goto('/friends');
  await expect(ben.getByText('Got a link from somebody?')).toBeVisible();
  await button(ben, 'They call you Ben. Change that').click();
  await ben.getByLabel('What do they call you?').fill('Benny');
  await button(ben, 'Save').click();
  await expect(button(ben, 'They call you Benny. Change that')).toBeVisible();
});

test('a demo brings some friends along', async ({ page }) => {
  await page.goto(DEMO);
  await expect(page.getByText('A demo: everyone else here is simulated.')).toBeVisible();
  await expect(page.getByText(/(Pip|Juno|Moss|Wren) and (Pip|Juno|Moss|Wren) kept theirs\.$/)).toBeVisible();
  await page.goto(`${DEMO}/friends`);
  await page.getByRole('link', { name: /Pretend friends/ }).click();
  // They have some days behind them, so there is something to know.
  await expect(page.getByRole('heading', { name: 'What we know so far' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lately' })).toBeVisible();

  // Who kept what on a day comes out once you've played it, and not a moment before.
  const days = page.locator('.group-days ol > li');
  await expect(days.first()).toContainText('Play it');
  await expect(page.locator('.group-days .crew')).toHaveCount(0);
  await days.first().getByRole('link').click();
  await keep(page, 1);
  await sayAnything(page, false);
  await showMe(page);
  await page.getByRole('button', { name: 'All at once' }).click();
  await expect(page.getByRole('heading', { name: 'Who kept what', exact: true })).toBeVisible();
  await page.goBack();
  await expect(days.first()).not.toContainText('Play it');
  await expect(days.first().getByRole('img', { name: /^Kept by .*you/i })).toHaveCount(1);
  await expect(days.nth(1).locator('.crew')).toHaveCount(0);
});
