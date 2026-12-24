/** Link previews and the daily feed: the parts of the site that other software reads. */
import { dayStart, imageUrl, tierName } from '../shared/rules.ts';
import type { Card } from '../shared/types.ts';
import { loadCards, toCard } from './cards.ts';
import type { Context } from './context.ts';
import { crowned } from './daily.ts';
import { playerById } from './players.ts';

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export interface PageMeta {
  title: string;
  description: string;
  image: string | null;
  path: string;
}

const HOME: PageMeta = {
  title: 'Rares',
  description: 'Open packs of forgotten pictures from Wikimedia Commons. Keep the good one. The more people keep it, the rarer it gets.',
  image: null,
  path: '/',
};

/** What a link should look like when somebody pastes it into a chat. */
export function metaFor(ctx: Context, path: string): PageMeta {
  const card = /^\/card\/(\d+)$/.exec(path);
  if (card) {
    const row = loadCards(ctx, [Number(card[1])])[0];
    if (row && row.tier > 0 && !['pulled', 'daily'].includes(row.state)) {
      const found = toCard(ctx, row);
      return {
        title: `${found.name} — ${tierName(found.tier)} on Rares`,
        description: `By ${found.author}. ${credit(found)}`,
        image: imageUrl({ ...found, thumb: found.thumb }, 1280),
        path,
      };
    }
  }
  const player = /^\/p\/(\w+)$/.exec(path);
  if (player) {
    const row = playerById(ctx, player[1]!);
    if (row && !row.gone) return { ...HOME, title: `${row.name} on Rares`, description: 'A binder of pictures worth keeping, dug out of Wikimedia Commons.', path };
  }
  if (path.startsWith('/pack/')) {
    return { ...HOME, title: 'Which one would you keep?', description: 'A friend opened this pack of five pictures and kept one. Open the same pack and see if you agree.', path };
  }
  if (path.startsWith('/daily')) {
    return { ...HOME, title: 'The Daily Five — Rares', description: 'Five pictures, the same five for everyone. Which one would you keep?', path };
  }
  return { ...HOME, path };
}

const credit = (card: Card) => (card.finder ? `Found by ${card.finder.name} in Wikimedia Commons.` : 'From Wikimedia Commons.');

export function renderShell(shell: string, meta: PageMeta, origin: string): string {
  const image = meta.image ?? `${origin}/og.png`;
  const tags = [
    `<meta name="description" content="${escapeHtml(meta.description)}">`,
    `<link rel="canonical" href="${escapeHtml(origin + meta.path)}">`,
    `<meta property="og:site_name" content="Rares">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:url" content="${escapeHtml(origin + meta.path)}">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join('\n    ');
  return shell
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(meta.title)}</title>`)
    .replace('<!--meta-->', () => tags);
}

/** Every Daily Five winner, for feed readers. */
export function dailyFeed(ctx: Context, origin: string): string {
  const days = crowned(ctx, 30);
  const updated = days[0] ? new Date(dayStart(days[0].day) + 86_400_000).toISOString() : new Date(ctx.now()).toISOString();
  const entries = days.map(({ day, card, share, plays }) => {
    const image = imageUrl(card, 960);
    const html = `<p><a href="${escapeHtml(card.page)}"><img src="${escapeHtml(image)}" alt="${escapeHtml(card.name)}"></a></p>
<p>${escapeHtml(card.author)}, ${escapeHtml(card.license)}. ${escapeHtml(credit(card))} Kept by ${Math.round(share * 100)}% of ${plays} players.</p>`;
    return `  <entry>
    <id>${origin}/daily/${day}</id>
    <title>${escapeHtml(card.name)}</title>
    <link href="${origin}/card/${card.id}"/>
    <updated>${new Date(dayStart(day) + 86_400_000).toISOString()}</updated>
    <author><name>${escapeHtml(card.author)}</name></author>
    <content type="html">${escapeHtml(html)}</content>
  </entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${origin}/daily.xml</id>
  <title>Rares: the Daily Five</title>
  <subtitle>One picture a day, chosen by everyone, from the unseen parts of Wikimedia Commons.</subtitle>
  <link rel="self" href="${origin}/daily.xml"/>
  <link href="${origin}/daily"/>
  <updated>${updated}</updated>
${entries.join('\n')}
</feed>
`;
}
