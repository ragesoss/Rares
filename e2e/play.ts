import { type Browser, type Page, test as base, expect } from '@playwright/test';

/** The copy that has a past: days that are over, a simulated crowd, and four pretend friends for every visitor. */
export const DEMO = 'http://localhost:8898';

/** Commons stays out of it: every picture is a flat color picked from its address. */
export async function standIn(page: Page): Promise<void> {
  await page.route(/https:\/\/(thumb|upload)\.wikimedia\.org\//, (route) => {
    const hue = [...route.request().url()].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7);
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="hsl(${hue} 60% 45%)"/></svg>`,
    });
  });
}

/** So many new players from one address would look like a script, so everybody comes from a network of their own. */
const elsewhere = () => ({ 'X-Forwarded-For': [10, ...Array.from({ length: 3 }, () => Math.floor(Math.random() * 256))].join('.') });

export const test = base.extend({
  extraHTTPHeaders: async ({}, use) => use(elsewhere()),
  page: async ({ page }, use) => {
    await standIn(page);
    await use(page);
  },
});

/** Whatever makes a page scroll sideways. Measured without `innerWidth`, which grows along with the page on a phone. */
export const sticksOut = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    if (scrollWidth <= clientWidth) return [];
    const wide = (node: Element) => node.getBoundingClientRect().right > clientWidth + 0.5;
    return [...document.querySelectorAll('body *')]
      .filter((node) => wide(node) && ![...node.children].some(wide))
      .map((node) => [node.parentElement!, node].map(({ localName, classList }) => [localName, ...classList].join('.')).join(' > '));
  });

/** Ordinary words cut in two. That's meant for names without end, and happens to others when something beside them takes too much room. */
export const brokenWords = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const broken: string[] = [];
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      if (text.parentElement!.closest('.sr-only, .link-box')) continue;
      for (const { 0: word, index } of text.data.matchAll(/[^\s\-–—/]+/g)) {
        // Other scripts come in whatever font the device has for them, and some break wherever a line ends anyway.
        if (word.length > 14 || /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(word)) continue;
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const lines = new Set([...range.getClientRects()].map((box) => Math.round(box.top)));
        if (lines.size > 1) broken.push(`${text.parentElement!.localName}.${text.parentElement!.className}: ${word}`);
      }
    }
    return broken;
  });

/** Somebody else, with a browser of their own. */
export async function somebody(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ extraHTTPHeaders: elsewhere() })).newPage();
  await standIn(page);
  return page;
}

/** A short message. While a dialog is closing it's there twice: in the dialog, and on the page behind it. */
export const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text }).last();

/** What the next tap on something that sends or copies would hand over. */
export const handedOver = (page: Page): Promise<string> =>
  page.evaluate(() => new Promise<string>((done) => {
    navigator.share = async (data) => done([data!.text, data!.url].join('\n'));
    navigator.clipboard.writeText = async (text) => done(text);
  }));

/** Nobody can read something new and answer it in less than this, so the game takes a tap that comes sooner for an echo of the last one. */
export const read = (page: Page) => page.waitForTimeout(500);

// ── Today's five ────────────────────────────────────────────────────────────

/** One of the five on the table, by the number that lies on it. */
export const tile = (page: Page, number: number) => page.locator('.tile').nth(number - 1);

/** Have a closer look at one of them, and keep it. */
export async function keep(page: Page, number: number): Promise<void> {
  await expect(page.locator('.tile')).toHaveCount(5);
  await tile(page, number).click();
  await page.getByRole('dialog', { name: `Picture ${number} of 5` }).getByRole('button', { name: 'Keep this one' }).click();
  await expect(page.locator('.round')).not.toHaveAttribute('data-phase', 'choosing');
}

/** Answer whoever is being asked about. */
export async function say(page: Page, question: string, answer: number | 'no idea'): Promise<void> {
  await expect(page.getByRole('heading', { name: question })).toBeVisible();
  await read(page);
  if (answer === 'no idea') await page.getByRole('button', { name: 'No idea' }).click();
  else await tile(page, answer).click();
}

/** Go through everybody there is to ask about. With `idea`, by putting them on one picture after the other. */
export async function sayAnything(page: Page, idea = true): Promise<void> {
  const sure = page.getByRole('heading', { name: 'That’s everybody. Sure?' });
  const question = page.getByRole('heading', { name: /^Which one (did|will) .+ keep\?$/ });
  for (let number = 1; !(await sure.isVisible()); number = (number % 5) + 1) {
    const answer = idea ? tile(page, number) : page.getByRole('button', { name: 'No idea' });
    // The last question may be gone by the time this gets there.
    if (await question.isVisible()) await answer.click({ position: { x: 12, y: 30 }, timeout: 1_000 }).catch(() => {});
    await page.waitForTimeout(80);
  }
}

export async function showMe(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'That’s everybody. Sure?' })).toBeVisible();
  await read(page);
  await page.getByRole('button', { name: 'Show me', exact: true }).click();
}

// ── Packs ───────────────────────────────────────────────────────────────────

export const picture = (page: Page, side: 'left' | 'right') =>
  page.locator(`.slot[data-slot="${side === 'left' ? 0 : 1}"]`).getByRole('button', { name: /^Keep picture/ });

/** From an open duel to a kept card, slowly enough for the picks to count. */
export async function choose(page: Page, sides: ('left' | 'right')[], suit: string): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Which one do you keep?' })).toBeVisible();
  for (const [round, side] of sides.entries()) {
    await expect(page.getByRole('img', { name: `Choice ${round + 1} of 4` })).toBeVisible();
    await page.waitForTimeout(850);
    await picture(page, side).click();
  }
  await page.getByRole('button', { name: suit, exact: true }).click();
}

/** What the reveal says, depending on whether somebody else had kept the card before. */
export const KEPT = /^(You found an Uncommon|Your pick made it Rare|Your pick made it Epic|You just made a Legendary)$/;

export async function openPack(page: Page): Promise<void> {
  await page.goto('/packs');
  await page.getByRole('button', { name: /^Open the .+ pack$/ }).first().click();
}

export { expect };
