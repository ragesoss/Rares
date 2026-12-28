import { describe, expect, it } from 'vitest';
import {
  CommonsBusy, type CommonsPage, type NewCard, authorName, cardName, fetchBatch, fetchFile, fileTitle, isGone, isText, plain, readableDate, toNewCard, yearOf,
} from '../src/server/commons.ts';
import { addCards } from '../src/server/cards.ts';
import { DEFAULT_LEVELS, FEATURED, createRests, nextSearch, runSearch, veinSearch } from '../src/server/stock.ts';
import { THEMES } from '../src/shared/themes.ts';
import { VEINS } from '../src/server/veins.ts';
import { card, createWorld, stockWorld } from './helpers.ts';

function page(extra: Omit<Partial<CommonsPage>, 'categories'> & { meta?: Record<string, string>; categories?: string[] } = {}): CommonsPage {
  const { meta, categories, ...rest } = extra;
  return {
    pageid: 33302009,
    title: 'File:Victoria Park, Berlin, Germany-LCCN2002713625.jpg',
    imageinfo: [{
      timestamp: '2014-06-22T16:49:31Z', width: 3654, height: 2748, mime: 'image/jpeg',
      url: 'https://upload.wikimedia.org/wikipedia/commons/b/be/Victoria_Park.jpg?utm_source=x',
      thumburl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/Victoria_Park.jpg/960px-Victoria_Park.jpg?utm_source=x',
      extmetadata: Object.fromEntries(Object.entries({
        ObjectName: '<div class="fn">\nVictoria Park, Berlin, Germany</div>',
        Artist: '<div class="fn value">\nPhotochrom Print Collection</div>',
        DateTimeOriginal: 'between 1890 and 1900<div style="display: none;">date QS:P571,+1500-00-00T00:00:00Z/6</div>',
        LicenseShortName: 'Public domain', Assessments: '', Restrictions: '', ...meta,
      }).map(([key, value]) => [key, { value }])),
    }],
    categories: (categories ?? ['Berlin in the 19th century']).map((name) => ({ title: `Category:${name}` })),
    ...rest,
  };
}
const parsed = (extra: Parameters<typeof page>[0] = {}) => toNewCard(page(extra), 'longago', 'Photochrom pictures');
const accepted = (extra: Parameters<typeof page>[0] = {}) => {
  const result = parsed(extra);
  if (typeof result === 'string') throw new Error(`rejected: ${result}`);
  return result;
};

describe('reading Commons metadata', () => {
  it('drops markup, hidden parts and entities', () => {
    expect(plain('Unknown author<span style="display: none;">Unknown author</span>')).toBe('Unknown author');
    expect(plain('<a href="x">William Murphy</a> from Dublin &amp; &#8220;elsewhere&#8221;')).toBe('William Murphy from Dublin & “elsewhere”');
    expect(plain('17<sup>th</sup> century')).toBe('17th century');
  });
  it('never lets markup through', () => {
    expect(plain('<script>alert(1)</script>Fox<img src=x onerror=alert(1)>')).toBe('Fox');
  });
  it('makes dates readable', () => {
    expect(readableDate('2018-08-18 16:03:30')).toBe('18 August 2018');
    expect(readableDate('2011-07')).toBe('July 2011');
    expect(readableDate('Taken on 19 August 2018, 08:00:56')).toBe('19 August 2018');
    expect(readableDate('between 1890 and 1900')).toBe('between 1890 and 1900');
    expect(readableDate('Unknown date')).toBe('');
    expect(readableDate('6 May 2003 (according to Exif data)')).toBe('6 May 2003');
    expect(readableDate('c. 1900 (date created)')).toBe('c. 1900');
    expect(readableDate('10 July 2010 (original upload date)')).toBe('');
    expect(readableDate('Created: 1871. Coverage: 1871. Source Imprint: Washington')).toBe('1871');
    expect(readableDate('19th century Photograph: 18 July 2012 (according to Exif data)')).toBe('19th century');
    expect(readableDate('04.11.2013')).toBe('4 November 2013');
    expect(readableDate('0000-00-00')).toBe('');
  });
  it('finds the latest year mentioned', () => {
    expect(yearOf('between 1890 and 1900')).toBe(1900);
    expect(yearOf('17th century')).toBe(1700);
    expect(yearOf('Unknown')).toBeNull();
  });
  it.each([
    ['File:Victoria Park, Berlin, Germany-LCCN2002713625.jpg', '', '', 'Victoria Park, Berlin, Germany'],
    ['File:Noctilucent clouds 2 (14458421521).jpg', 'Noctilucent clouds 2 (14458421521)', '', 'Noctilucent clouds 2'],
    ['File:Daugų sen., Lithuania - panoramio (21).jpg', '', '', 'Daugų sen., Lithuania'],
    ['File:005 Rufescent tiger heron.jpg', '', '', 'Rufescent tiger heron'],
    ['File:DSC 0935.jpg', '', 'A fox asleep on a roof. Taken at dawn.', 'A fox asleep on a roof.'],
    ['File:Barnum & Bailey clowns and geese2.jpg', '', '', 'Barnum & Bailey clowns and geese2'],
    ['File:Flickr - …trialsanderrors - Public garden ^ Casino, Nice, France, ca. 1899.jpg', '', '', 'Public garden & Casino, Nice, France, ca. 1899'],
    ['File:2020.09.05 Frog Tsna Minsk Belarus.jpg', '', '', 'Frog Tsna Minsk Belarus'],
    ['File:20210605 Hortus botanicus Leiden - Vlinderpoppen.jpg', '', '', 'Hortus botanicus Leiden - Vlinderpoppen'],
    ['File:20180721 063 franeker.jpg', '', '', 'Franeker'],
    ['File:ADAC Deutschland Klassik 2025, Heddesheim (P1048657).jpg', '', '', 'ADAC Deutschland Klassik 2025, Heddesheim'],
    ['File:Boerderij met uilenbord aan het dak - Akmarijp - 20005397 - RCE.jpg', '', '', 'Boerderij met uilenbord aan het dak - Akmarijp'],
    ['File:Details Of Steps-Carriers - NARA - 87202317.jpg', '', '', 'Details Of Steps-Carriers'],
    ['File:ISS065-E-261992 - View of Earth.jpg', '', '', 'View of Earth'],
    ['File:Atlas der Diatomaceen-Kunde (1874) (14591626479).jpg', '', '', 'Atlas der Diatomaceen-Kunde (1874)'],
    ['File:Midshipmen PROTRAMID 140609-N-VC236-004.jpg', '', '', 'Midshipmen PROTRAMID'],
  ])('prints %s as a title', (title, object, description, expected) => {
    expect(cardName(title, object, description)).toBe(expected);
  });
  it('cleans up author names', () => {
    expect(authorName('Unknown author Unknown author')).toBe('Unknown author');
    expect(authorName('Profberger at English Wikipedia')).toBe('Profberger');
    expect(authorName('')).toBe('Unknown author');
  });
});

describe('turning a file into a card', () => {
  it('keeps what a card needs', () => {
    expect(accepted()).toMatchObject({
      id: 33302009, name: 'Victoria Park, Berlin, Germany', author: 'Photochrom Print Collection', made: 'between 1890 and 1900',
      original: 'https://upload.wikimedia.org/wikipedia/commons/b/be/Victoria_Park.jpg',
      thumb: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/Victoria_Park.jpg/{w}px-Victoria_Park.jpg',
      used: 0, badge: null,
    });
  });
  it('knows recognition when it sees it', () => {
    expect(accepted({ meta: { Assessments: 'quality|featured|potd' } }).badge).toBe('featured');
    expect(accepted({ meta: { Assessments: 'valued' } }).badge).toBe('valued');
    // Only Featured Pictures get to be picture of the day.
    expect(accepted({ meta: { Assessments: 'quality|potd' } }).badge).toBe('featured');
  });
  it('counts use in articles, not on talk or user pages', () => {
    const use = (title: string, ns: string) => ({ title, wiki: 'en.wikipedia.org', url: 'https://en.wikipedia.org/', ns });
    expect(accepted({ globalusage: [use('Berlin', '0'), use('User:Somebody/Sandbox', '2'), use('Talk:Berlin', '1')] }).used).toBe(1);
  });
  it('drops link targets that are not web addresses', () => {
    expect(accepted({ meta: { LicenseUrl: 'javascript:alert(1)' } }).licenseUrl).toBeNull();
  });
  it('turns away small files, thin strips and other formats', () => {
    const info = page().imageinfo![0]!;
    expect(parsed({ imageinfo: [{ ...info, width: 800, height: 600 }] })).toBe('small');
    expect(parsed({ imageinfo: [{ ...info, width: 9000, height: 2000 }] })).toBe('shape');
    expect(parsed({ imageinfo: [{ ...info, mime: 'image/tiff' }] })).toBe('format');
    expect(parsed({ imageinfo: [] })).toBe('incomplete');
  });
});

describe('keeping text out', () => {
  it.each([
    'File:Delavan Dr - DPLA - 9e171a2ee820d2e53670e7f4887af76b (page 57).jpg',
    'File:Guillaume Tell - btv1b9057975p (40 of 90).jpg',
    'File:The Houston Post. (Houston, Tex.) newspaper.jpg',
  ])('%s', (title) => expect(isText(title, [])).toBe(true));
  it.each(['File:Leuchtende Nachtwolke.P1300640.jpg', 'File:Cray-1-p1010219.jpg', 'File:Page boy at the Ritz.jpg'])(
    'but not %s', (title) => expect(isText(title, [])).toBe(false),
  );
  it('uses categories too', () => expect(isText('File:X.jpg', ['Newspapers of Texas'])).toBe(true));
});

describe('keeping sensitive subjects out', () => {
  const inCategory = (category: string, meta: Record<string, string> = {}) => parsed({ categories: [category], meta });
  it.each(['Nude women standing', 'Executions in art', 'Nazi architecture', 'Slavery in Brazil', 'Human skulls', 'Mummies'])(
    'rejects %s', (category) => expect(inCategory(category)).toBe('sensitive'),
  );
  it.each(['Essex', 'Nudibranchia', 'Parus major (great tits)', 'Cockatoos', 'Killer whales', 'Hanging gardens', 'Skeletons of birds', 'Bodies of water', 'Sussex'])(
    'allows %s', (category) => expect(inCategory(category)).toBeTypeOf('object'),
  );
  it('leaves living private people alone', () => {
    const modern = { DateTimeOriginal: '2014-05-01' };
    expect(inCategory('Portrait photographs of women', modern)).toBe('person');
    expect(inCategory('Children playing', modern)).toBe('person');
    expect(inCategory('Things', { ...modern, Restrictions: 'personality' })).toBe('person');
    expect(inCategory('Portrait photographs of women')).toBeTypeOf('object');
  });
});

describe('a file somebody picked by hand', () => {
  it.each([
    ['https://commons.wikimedia.org/wiki/File:Great_Wave_off_Kanagawa2.jpg', 'File:Great Wave off Kanagawa2.jpg'],
    ['https://commons.wikimedia.org/wiki/File:Caf%C3%A9.jpg?uselang=de', 'File:Café.jpg'],
    ['https://commons.m.wikimedia.org/wiki/File:Fox.jpg', 'File:Fox.jpg'],
    ['https://de.wikipedia.org/wiki/Datei:Fuchs.jpg', 'File:Fuchs.jpg'],
    ['https://en.wikipedia.org/wiki/Fox#/media/File:Red_Fox.jpg', 'File:Red Fox.jpg'],
    ['https://upload.wikimedia.org/wikipedia/commons/a/ab/Red_Fox.jpg', 'File:Red Fox.jpg'],
    ['https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Red_Fox.jpg/960px-Red_Fox.jpg', 'File:Red Fox.jpg'],
    ['  File:red fox.jpg ', 'File:Red fox.jpg'],
    ['Red fox.jpg', 'File:Red fox.jpg'],
    ['https://commons.wikimedia.org/wiki/Category:Foxes', null],
    ['https://example.org/wiki/File:Fox.jpg', null],
    ['https://notwikipedia.org.evil.test/File:Fox.jpg', null],
    ['https://commons.wikimedia.org/wiki/File:%E0%A4%A.jpg', 'File:%E0%A4%A.jpg'],
    ['one|two', null],
    ['', null],
  ])('is found whatever was copied: %s', (text, title) => {
    expect(fileTitle(text)).toBe(title);
  });

  it('has a name that ends somewhere', () => {
    expect(fileTitle(`https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${'%C3%A9'.repeat(118)}.jpg/960px-${'%C3%A9'.repeat(118)}.jpg`)).toBe(`File:É${'é'.repeat(117)}.jpg`);
    expect(fileTitle('File:a'.repeat(10_000))).toBeNull();
  });

  const answer = (body: unknown) => {
    const asked: URL[] = [];
    const get = (async (url: string) => (asked.push(new URL(url)), Response.json(body))) as unknown as typeof fetch;
    return { asked, get };
  };
  it('is asked for by name, wherever it has moved to', async () => {
    const { asked, get } = answer({ query: { pages: [page()] } });
    expect(await fetchFile('File:Victoria Park.jpg', { userAgent: 'test', fetch: get })).toMatchObject({ pageid: 33302009 });
    expect(Object.fromEntries(asked[0]!.searchParams)).toMatchObject({ titles: 'File:Victoria Park.jpg', redirects: '1', prop: 'imageinfo|globalusage|categories' });
  });
  it('is nothing when Commons has no such file', async () => {
    for (const missing of [{ query: { pages: [{ title: 'File:Nope.jpg', missing: true }] } }, { query: {} }]) {
      expect(await fetchFile('File:Nope.jpg', { userAgent: 'test', fetch: answer(missing).get })).toBeNull();
    }
  });
  it('may be smaller, and the filters can be overruled, but not by much', () => {
    const [small, war] = [page(), page({ categories: ['Bombing of Dresden'], title: 'File:Corpses.jpg' })];
    Object.assign(small.imageinfo![0]!, { width: 900, height: 700 });
    expect(toNewCard(small, 'wild', '')).toBe('small');
    expect(toNewCard(small, 'wild', '', { small: true })).toMatchObject({ width: 900 });
    expect(toNewCard(war, 'wild', '', { small: true })).toBe('sensitive');
    expect(toNewCard(war, 'wild', '', { vouched: true })).toMatchObject({ id: 33302009 });
    Object.assign(war.imageinfo![0]!, { mime: 'image/png' });
    expect(toNewCard(war, 'wild', '', { vouched: true })).toBe('format');
  });
});

describe('restocking', () => {
  it('has places to dig for every theme', () => {
    for (const theme of THEMES) if (theme.id !== 'wild') expect(VEINS[theme.id].length).toBeGreaterThan(10);
    const all = Object.values(VEINS).flat().map(([vein]) => vein);
    expect(all.filter((vein) => /["|\\]/.test(vein))).toEqual([]);
  });
  it('goes for whatever is running lowest, then rests', () => {
    const world = createWorld();
    stockWorld(world, 30, 30);
    const levels = { fresh: 30, controls: 30 };
    expect(nextSearch(world, levels)).toBeNull();
    world.db.run(`UPDATE cards SET state = 'out' WHERE theme = 'sky' AND id % 2 = 0`);
    expect(nextSearch(world, levels)?.theme).toBe('sky');
    expect(nextSearch(createWorld(), DEFAULT_LEVELS)).not.toBeNull();
  });
  it('lets a shelf rest when digging turns up nothing new, longer each time', () => {
    const world = createWorld();
    stockWorld(world, 30, 30);
    const levels = { fresh: 30, controls: 30 };
    world.db.run(`UPDATE cards SET state = 'out' WHERE theme = 'sky' OR (theme = 'paper' AND id % 2 = 0)`);
    const { resting, record } = createRests(world.now);
    const next = () => nextSearch(world, levels, resting)?.shelf ?? null;
    expect(next()).toBe('sky');
    record('sky', 0);
    expect(next()).toBe('paper');
    record('paper', 12);
    expect(next()).toBe('paper');
    record('paper', 0);
    // Everything that needs filling has just come up empty, so leave Commons alone.
    expect(next()).toBeNull();

    world.advance(60_000);
    expect(next()).toBe('sky');
    const rest = () => {
      let minutes = 0;
      for (record('sky', 0); resting('sky'); minutes++) world.advance(60_000);
      return minutes;
    };
    expect([rest(), rest(), rest(), rest(), rest(), rest(), rest()]).toEqual([2, 4, 8, 16, 32, 60, 60]);
    record('sky', 1);
    expect(resting('sky')).toBe(false);
    expect(rest()).toBe(1);
  });
  it('hides Featured Pictures as benchmarks and never adds a file twice', () => {
    const world = createWorld();
    const found: NewCard = accepted();
    expect(addCards(world, [found, { ...found, id: 2, badge: 'featured' }])).toBe(2);
    expect(addCards(world, [found])).toBe(0);
    expect(card(world, 2).state).toBe('control');
  });

  const answer = (body: unknown, init?: ResponseInit) => (async () => Response.json(body, init)) as unknown as typeof fetch;
  it('reads a batch and drops pages whose categories were cut off', async () => {
    const pages = [page({ pageid: 10 }), page({ pageid: 20 }), page({ pageid: 30 })];
    const batch = await runSearch(veinSearch('longago', 'Autochromes', true), {
      userAgent: 'test', fetch: answer({ query: { pages }, continue: { clcontinue: '20|Berlin' } }),
    });
    expect(batch.accepted.map((entry) => entry.id)).toEqual([10]);
  });
  it('takes the search’s word for it that a picture is Featured', async () => {
    const batch = await runSearch(FEATURED, { userAgent: 'test', fetch: answer({ query: { pages: [page()] } }) });
    expect(batch.accepted).toMatchObject([{ badge: 'featured' }]);
  });
  it('drops pages that only look unused because the list of uses was cut off', async () => {
    // Uses come in order of file name, so everything from the cut on is unknown.
    const pages = ['File:B two.jpg', 'File:A one.jpg', 'File:B zoo.jpg', 'File:B_two hundred.jpg', 'File:É.jpg'].map((title, id) => page({ pageid: id + 1, title }));
    const batch = await runSearch(veinSearch('longago', 'Autochromes', true), {
      userAgent: 'test', fetch: answer({ query: { pages }, continue: { gucontinue: 'B_two.jpg|enwiki|1234' } }),
    });
    expect(batch.accepted.map((entry) => entry.title)).toEqual(['File:A one.jpg']);
  });
  it('identifies itself, varies the request, and backs off when told to', async () => {
    const urls: string[] = [];
    const agents: (string | null)[] = [];
    const spy = (async (url: string, init: RequestInit) => {
      urls.push(url);
      agents.push(new Headers(init.headers).get('user-agent'));
      return Response.json({ query: { pages: [] } });
    }) as unknown as typeof fetch;
    await fetchBatch('x', { userAgent: 'RareCommons/test', fetch: spy });
    await fetchBatch('x', { userAgent: 'RareCommons/test', fetch: spy });
    expect(new Set(urls).size).toBe(2);
    expect(agents).toEqual(['RareCommons/test', 'RareCommons/test']);
    await expect(
      fetchBatch('x', { userAgent: 'test', fetch: answer({}, { status: 429, headers: { 'retry-after': '42' } }) }),
    ).rejects.toMatchObject({ retryAfter: 42 } satisfies Partial<CommonsBusy>);
  });
  it('believes a file is gone only when Commons says so', async () => {
    const source = { original: 'https://upload.wikimedia.org/x.jpg', thumb: null, width: 3000 };
    const ask = (status: number) => isGone(source, { userAgent: 'test', fetch: answer(null, { status }) });
    expect(await Promise.all([404, 410, 200, 429, 500].map(ask))).toEqual([true, true, false, false, false]);
    const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    expect(await isGone(source, { userAgent: 'test', fetch: offline })).toBe(false);
  });
});
