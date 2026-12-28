/** Link previews and the daily feed: the parts of the site that other software reads. */
import { dayStart, imageUrl, tierName } from '../shared/rules.ts';
import type { Card } from '../shared/types.ts';
import { loadCards, toCard } from './cards.ts';
import type { Context } from './context.ts';
import { crowned, hostOf, numberOf } from './daily.ts';
import { groupNames } from './groups.ts';
import { faceOf, playerAt } from './players.ts';
import { peek } from './rounds.ts';

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export interface PageMeta {
  title: string;
  description: string;
  /** A full address, or a path on this site. */
  image: string | null;
  path: string;
  /** For pages that are meant for whoever was sent the link, and not for search engines. */
  unlisted?: boolean;
}

const HOME: PageMeta = {
  title: 'Rare Commons',
  description: 'One round a day. Keep the picture you like best, then guess what your friends kept.',
  image: null,
  path: '/',
};

/** What a link should look like when somebody pastes it into a chat. */
export function metaFor(ctx: Context, path: string): PageMeta {
  const five = path === '/' ? 'today' : /^\/(?:guess|day)\/([\w-]+)$/.exec(path)?.[1];
  if (five) {
    const found = peek(ctx, five);
    if (!found) return { ...HOME, path };
    const { day, from } = found;
    const who = from ? faceOf(from).name : day && (hostOf(day).name || (hostOf(day).kind === 'house' ? 'We' : ''));
    const number = day ? `No. ${numberOf(ctx, day.day)}. ` : '';
    return {
      title: who ? `Five pictures. ${who} kept one. Guess which.` : 'Five pictures. Which one do most people keep?',
      description: `${number}${from ? 'Keep one yourself first. Then you get to guess.' : HOME.description}`,
      image: `/five/${day?.day ?? five}.jpg`,
      path,
      unlisted: path.startsWith('/guess/'),
    };
  }
  const group = /^\/g\/([\w-]+)$/.exec(path);
  if (group) {
    const found = groupNames(ctx, group[1]!);
    if (!found) return { ...HOME, path, unlisted: true };
    const [first, second, ...others] = found.people;
    const rest = others.length + (second ? 1 : 0);
    const names = rest === 0 ? first : rest === 1 ? `${first} and ${second}` : `${first}, ${second} and ${rest - 1} more`;
    return {
      title: `Join ${found.name} on Rare Commons`,
      description: `Five pictures a day. Everyone keeps one, and guesses who kept what. ${names} ${rest === 0 ? 'is' : 'are'} in.`,
      image: `/five/${peek(ctx, 'today')?.day?.day ?? ''}.jpg`,
      path,
      unlisted: true,
    };
  }
  if (/^\/(host|desk)/.test(path)) return { ...HOME, title: 'A day to host on Rare Commons', path, unlisted: true };
  const card = /^\/card\/(\d+)$/.exec(path);
  if (card) {
    const row = loadCards(ctx, [Number(card[1])])[0];
    if (row && row.tier > 0 && !['pulled', 'daily'].includes(row.state)) {
      const found = toCard(ctx, row);
      return {
        title: `${found.name} — ${tierName(found.tier)} on Rare Commons`,
        description: `By ${found.author}. ${credit(found)}`,
        image: imageUrl({ ...found, thumb: found.thumb }, 1280),
        path,
      };
    }
  }
  const player = /^\/p\/(\w+)$/.exec(path);
  if (player) {
    const row = playerAt(ctx, player[1]!);
    if (row) return { ...HOME, title: `${row.name} on Rare Commons`, description: 'A binder of pictures worth keeping, dug out of Wikimedia Commons.', path };
  }
  return { ...HOME, path };
}

const credit = (card: Card) => (card.finder ? `Found by ${card.finder.name} in Wikimedia Commons.` : 'From Wikimedia Commons.');

export function renderShell(shell: string, meta: PageMeta, origin: string): string {
  const image = new URL(meta.image ?? '/og.jpg', origin || 'http://localhost').href;
  const tags = [
    ...(meta.unlisted ? ['<meta name="robots" content="noindex">'] : []),
    `<meta name="description" content="${escapeHtml(meta.description)}">`,
    `<link rel="canonical" href="${escapeHtml(origin + meta.path)}">`,
    `<meta property="og:site_name" content="Rare Commons">`,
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

/** Every day's favourite, for feed readers. */
export function dailyFeed(ctx: Context, origin: string): string {
  const days = crowned(ctx, 30);
  const updated = days[0] ? new Date(dayStart(days[0].day) + 86_400_000).toISOString() : new Date(ctx.now()).toISOString();
  const entries = days.map(({ day, card, share, plays }) => {
    const image = imageUrl(card, 960);
    const html = `<p><a href="${escapeHtml(card.page)}"><img src="${escapeHtml(image)}" alt="${escapeHtml(card.name)}"></a></p>
<p>${escapeHtml(card.author)}, ${escapeHtml(card.license)}. ${escapeHtml(credit(card))} Kept by ${Math.round(share * 100)}% of ${plays} players.</p>`;
    return `  <entry>
    <id>${origin}/day/${day}</id>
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
  <title>Rare Commons: everyone’s favorite</title>
  <subtitle>One picture a day: the one of Today’s five that most people kept.</subtitle>
  <link rel="self" href="${origin}/daily.xml"/>
  <link href="${origin}/"/>
  <updated>${updated}</updated>
${entries.join('\n')}
</feed>
`;
}
