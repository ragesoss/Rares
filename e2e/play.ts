import { type Page, test as base, expect } from '@playwright/test';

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

export const test = base.extend({
  page: async ({ page }, use) => {
    await standIn(page);
    await use(page);
  },
});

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
  await page.goto('/');
  await page.getByRole('button', { name: /^Open the .+ pack$/ }).first().click();
}

export { expect };
