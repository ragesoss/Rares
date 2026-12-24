import AxeBuilder from '@axe-core/playwright';
import { KEPT, choose, expect, openPack, test } from './play.ts';

const PAGES = ['/', '/daily', '/binder', '/gallery', '/finders', '/about', '/nowhere'];

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page is accessible and fits the screen, ${colorScheme}`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openPack(page);
    await choose(page, ['left', 'right', 'left', 'right'], 'Moving');
    await expect(page.getByRole('heading', { name: KEPT })).toBeVisible();
    await check('reveal');
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await check(path);
    }

    async function check(where: string) {
      await page.waitForTimeout(400);
      const { violations } = await new AxeBuilder({ page }).analyze();
      const problems = violations.flatMap(({ id, nodes }) =>
        nodes
          // The words printed on a pack are artwork. Its button says "Open the Wild pack", which is better.
          .filter((node) => !(id === 'label-content-name-mismatch' && node.html.includes('Open ')))
          .map((node) => `${where} ${id}: ${node.target.join(' ')} ${node.any[0]?.message ?? ''}`));
      expect.soft(problems).toEqual([]);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${where} scrolls sideways`).toBeLessThanOrEqual(0);
    }
  });
}

test('no name is too long for a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/daily');
  await page.getByRole('button', { name: 'Open today’s five' }).last().click();
  await choose(page, ['left', 'right', 'left', 'right'], 'Moving');
  await expect(page.getByRole('heading', { name: 'The Daily Five so far' })).toBeVisible();
  const { id } = await (await page.request.get('/api/me')).json();
  const [{ card }] = await (await page.request.get('/api/binder')).json();

  const long = 'Lichtbildwerkstättenverzeichnis'.repeat(3);
  await page.route('**/api/**', async (route) => {
    const response = await route.fetch();
    // The gallery may still be empty, depending on what the other tests have kept so far.
    const text = route.request().url().includes('/api/gallery') ? JSON.stringify({ cards: [card], total: 1, next: null }) : await response.text();
    await route.fulfill({ response, body: text.replace(/"(name|author|description|made)":"(?:[^"\\]|\\.)*"/g, `"$1":"${long}"`) });
  });
  for (const path of ['/daily', '/binder', '/gallery', '/finders', `/p/${id}`, `/card/${card.id}`]) {
    await page.goto(path);
    await expect(page.getByText(long).or(page.getByAltText(long)).first()).toBeAttached();
    await page.waitForTimeout(300);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} scrolls sideways`).toBeLessThanOrEqual(0);
  }
});

test('links shared elsewhere come with a title and a picture', async ({ request }) => {
  const home = await (await request.get('/')).text();
  expect(home).toContain('<meta property="og:image"');
  expect((await request.get('/og.png')).headers()['content-type']).toBe('image/png');
  expect((await request.get('/daily.xml')).headers()['content-type']).toContain('atom');
});
