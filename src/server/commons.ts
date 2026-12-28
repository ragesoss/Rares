/**
 * Talking to Wikimedia Commons: which files to ask for, how to read what comes back,
 * and which files have no business in a game.
 */
import { type ImageSource, imageUrl } from '../shared/rules.ts';
import type { Badge } from '../shared/types.ts';
import type { ThemeId } from '../shared/themes.ts';

const API = 'https://commons.wikimedia.org/w/api.php';

/** Big enough to be nominated as a Featured Picture (two megapixels). */
const MIN_PIXELS = 2_000_000;
/** Panoramas beyond this shape turn into a thin stripe on a card. */
const MAX_RATIO = 2.4;

export interface NewCard {
  id: number;
  title: string;
  name: string;
  description: string;
  author: string;
  license: string;
  licenseUrl: string | null;
  made: string;
  original: string;
  thumb: string | null;
  width: number;
  height: number;
  theme: ThemeId;
  vein: string;
  categories: string[];
  used: number;
  usedOn: { wiki: string; title: string; url: string }[];
  badge: Badge | null;
  uploadedAt: string;
  /** Set for a card that waits for a day somebody has planned: the number of a day from the house, or -1 for a guest's. */
  launch?: number;
}

export interface CommonsPage {
  pageid: number;
  title: string;
  imageinfo?: {
    timestamp: string;
    width: number;
    height: number;
    mime?: string;
    url: string;
    thumburl?: string;
    extmetadata?: Record<string, { value: unknown }>;
  }[];
  categories?: { title: string }[];
  globalusage?: { title: string; wiki: string; url: string; ns?: string }[];
}

export interface Search {
  theme: ThemeId;
  vein: string;
  query: string;
  /** What everything this finds has been awarded, whether or not its own page says so. */
  badge?: Badge;
}

/** Everything the parser needs to know about a file. */
const DETAILS = {
  action: 'query',
  format: 'json',
  formatversion: '2',
  prop: 'imageinfo|globalusage|categories',
  iiprop: 'url|size|mime|timestamp|extmetadata',
  iiurlwidth: '960',
  iiextmetadatalanguage: 'en',
  iiextmetadatafilter:
    'Artist|LicenseShortName|LicenseUrl|ImageDescription|Assessments|Restrictions|ObjectName|DateTimeOriginal|Credit',
  gulimit: '500',
  guprop: 'url|namespace',
  cllimit: '500',
  clshow: '!hidden',
};

/** Query parameters for one random batch of files. */
export const batchParams = (query: string, size = 50): Record<string, string> => ({
  ...DETAILS,
  generator: 'search',
  gsrsearch: query,
  gsrnamespace: '6',
  gsrsort: 'random',
  gsrlimit: String(size),
  maxlag: '5',
});

export interface FetchOptions {
  userAgent: string;
  fetch?: typeof fetch;
}

export class CommonsBusy extends Error {
  readonly retryAfter: number;
  constructor(retryAfter: number) {
    super(`Commons asked us to wait ${retryAfter}s`);
    this.retryAfter = retryAfter;
  }
}

interface Answer {
  error?: { code: string; info: string };
  query?: { pages?: CommonsPage[] };
  continue?: { clcontinue?: string; gucontinue?: string };
}

/** One request. Throws CommonsBusy when Commons wants us to slow down. */
async function ask(params: Record<string, string>, options: FetchOptions): Promise<Answer> {
  const response = await (options.fetch ?? fetch)(`${API}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': options.userAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 429 || response.status === 503) {
    throw new CommonsBusy(Number(response.headers.get('retry-after')) || 30);
  }
  if (!response.ok) throw new Error(`Commons answered ${response.status}`);
  const body = (await response.json()) as Answer;
  if (body.error) {
    if (body.error.code === 'maxlag') throw new CommonsBusy(Number(response.headers.get('retry-after')) || 5);
    throw new Error(`Commons: ${body.error.info}`);
  }
  return body;
}

/** One request, one batch. */
export async function fetchBatch(query: string, options: FetchOptions): Promise<CommonsPage[]> {
  // Identical "random" searches are cached at the edge; a unique id gets a new draw.
  const body = await ask({ ...batchParams(query), requestid: crypto.randomUUID() }, options);
  const pages = body.query?.pages ?? [];
  // Long answers get cut short. After the cut, files lack the categories the filters rely on, or look as
  // if no article used them when plenty do. Leave those for another day. Categories come in order of page
  // id, and uses in order of file name.
  const { clcontinue, gucontinue } = body.continue ?? {};
  const lastId = clcontinue ? Number(clcontinue.split('|')[0]) : Infinity;
  const lastName = gucontinue?.split('|')[0];
  return pages.filter((page) => page.pageid < lastId && (lastName === undefined || fileKey(page.title) < lastName));
}

/**
 * The file somebody means, from whatever they copied: a page on Commons or Wikipedia, the picture itself,
 * a thumbnail, or just its name.
 */
export function fileTitle(text: string): string | null {
  // No address on Commons is this long, not even one that has a long name in it twice.
  if (text.length > 4_000) return null;
  let name = text.trim();
  if (/^https?:/i.test(name)) {
    const { hostname, pathname, hash } = URL.canParse(name) ? new URL(name) : { hostname: '', pathname: '', hash: '' };
    if (!/(^|\.)wiki(m|p)edia\.org$/i.test(hostname)) return null;
    const decoded = safeDecode(pathname + hash);
    name =
      // The media viewer keeps the file in the last part of the address, and a thumbnail has it in the last part but one.
      /(?:File|Fichier|Datei|Archivo|Bestand|Image):[^#?]+$/i.exec(decoded)?.[0].replace(/^[^:]+:/, '') ??
      /\/thumb\/\w\/\w\w\/([^/]+)\/[^/]+$/.exec(decoded)?.[1] ??
      /\/\w\/\w\w\/([^/]+)$/.exec(decoded)?.[1] ?? '';
  }
  name = name.replace(/^(File|Image):/i, '').replaceAll('_', ' ').trim();
  return name && !/[#<>[\]|{}\n]/.test(name) ? `File:${name[0]!.toUpperCase()}${name.slice(1)}` : null;
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** One file by its title, or null if Commons has no such thing. */
export async function fetchFile(title: string, options: FetchOptions): Promise<CommonsPage | null> {
  const body = await ask({ ...DETAILS, titles: title, redirects: '1' }, options);
  const page = body.query?.pages?.[0];
  return page?.pageid && page.imageinfo ? page : null;
}

/** A file's name the way Commons' database writes it. */
const fileKey = (title: string) => title.replace(/^File:/, '').replaceAll(' ', '_');

/**
 * Has a picture's file been deleted or moved since we wrote it down? Only a clear "not found" counts:
 * when a picture won't load for a player, the trouble is usually at their end.
 */
export async function isGone(card: ImageSource, options: FetchOptions): Promise<boolean> {
  try {
    const { status } = await (options.fetch ?? fetch)(imageUrl(card, 330), {
      method: 'HEAD', headers: { 'User-Agent': options.userAgent }, signal: AbortSignal.timeout(8_000),
    });
    return status === 404 || status === 410;
  } catch {
    return false;
  }
}

export type Rejection =
  | 'incomplete' | 'format' | 'small' | 'shape' | 'text' | 'sensitive' | 'person';

export interface Leniency {
  /** It was picked by hand, so a quarter of the usual pixels will do. */
  small?: boolean;
  /** Somebody has looked at the picture and says that it's fine, whatever the words around it suggest. */
  vouched?: boolean;
}

/** Turn an API page into a card, or say why it can't be one. */
export function toNewCard(page: CommonsPage, theme: ThemeId, vein: string, { small, vouched }: Leniency = {}): NewCard | Rejection {
  const info = page.imageinfo?.[0];
  if (!info?.url || !page.title) return 'incomplete';
  if (info.mime !== 'image/jpeg') return 'format';
  const { width, height } = info;
  if (width * height < (small ? MIN_PIXELS / 4 : MIN_PIXELS)) return 'small';
  if (width / height > MAX_RATIO || height / width > MAX_RATIO) return 'shape';

  const field = (key: string) => plain(String(info.extmetadata?.[key]?.value ?? ''));
  const categories = (page.categories ?? []).map((category) => category.title.replace(/^Category:/, ''));
  const description = shorten(field('ImageDescription'), 420);
  const made = readableDate(field('DateTimeOriginal'));
  const words = [page.title, field('ObjectName'), description, ...categories].join(' \n ');

  const year = yearOf(made) ?? yearOf(info.timestamp)!;
  if (!vouched) {
    if (isText(page.title, categories)) return 'text';
    if (SENSITIVE.test(words) || SENSITIVE_CATEGORY.test(categories.join('\n'))) return 'sensitive';
    if (/nazi|insignia/i.test(field('Restrictions'))) return 'sensitive';
    if (isPrivatePerson(field('Restrictions'), categories, `${page.title} ${description}`, year)) return 'person';
  }

  const usedOn = (page.globalusage ?? [])
    .filter((use) => (use.ns === undefined ? !use.title.includes(':') : use.ns === '0'))
    .map((use) => ({ wiki: use.wiki, title: use.title.replaceAll('_', ' '), url: use.url }));
  return {
    id: page.pageid,
    title: page.title,
    name: cardName(page.title, field('ObjectName'), description),
    description,
    author: authorName(field('Artist')),
    license: field('LicenseShortName') || 'See Commons',
    licenseUrl: safeUrl(field('LicenseUrl')),
    made,
    original: withoutQuery(info.url),
    thumb: thumbTemplate(info.thumburl, info.url),
    width,
    height,
    theme,
    vein,
    categories: categories.slice(0, 16),
    used: usedOn.length,
    usedOn: usedOn.slice(0, 6),
    badge: badgeOf(field('Assessments')),
    uploadedAt: info.timestamp,
  };
}

// ── Reading Commons metadata ────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', shy: '',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', deg: '°', middot: '·', times: '×', copy: '©',
};

/** Commons metadata is HTML, some of it deliberately hidden. Return what a reader would see. */
export function plain(html: string): string {
  return html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(\w+)[^>]*display:\s*none[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(sup|sub|b|i|em|strong|a|span|bdi|small)\b[^>]*>|<\/(sup|sub|b|i|em|strong|a|span|bdi|small)>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, digits: string) => codePoint(Number(digits)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.;:)])/g, '$1')
    .trim();
}

const codePoint = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');

export function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentence > limit * 0.6) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > limit * 0.6 ? cut.lastIndexOf(' ') : limit).replace(/[\s,;:.–—-]+$/, '')}…`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2018-08-18 16:03:30" → "18 August 2018". Anything less tidy is left as the archive wrote it. */
export function readableDate(text: string): string {
  // The day somebody uploaded a file says nothing about when it was made.
  if (/upload(ed)? date|^uploaded/i.test(text)) return '';
  const date = text
    .replace(/^(taken on|taken in|circa|c\.)\s+/i, (lead) => (/^c/i.test(lead) ? 'c. ' : ''))
    .replace(/^(?:Created|Coverage): *\[?([^.;\]]+).*$/i, '$1')
    .replace(/\s*\([^)]*\b(according to|date created)\b.*$/i, '')
    .replace(/(?<=\S)\s*\bPhotograph: .*$/i, '')
    .replace(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, (_, day, month, year) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?\b/.exec(date);
  if (iso) {
    const month = MONTHS[Number(iso[2]) - 1];
    if (!month || iso[1] === '0000') return '';
    return iso[3] && iso[3] !== '00' ? `${Number(iso[3])} ${month} ${iso[1]}` : `${month} ${iso[1]}`;
  }
  const tidy = date.replace(/date QS:.*$/i, '').replace(/,? \d{1,2}:\d{2}(:\d{2})?\b.*$/, '').trim();
  if (/^(unknown|undated|n\.?d\.?|not (specified|provided))/i.test(tidy)) return '';
  return shorten(tidy, 60);
}

export function yearOf(text: string): number | null {
  const years = text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/g);
  if (years) return Math.max(...years.map(Number));
  const century = /\b(\d{1,2})(st|nd|rd|th) century/i.exec(text);
  return century ? Number(century[1]) * 100 : null;
}

const CAMERA = /\b(dscn?|dscf|img|imgp|p\d{6,}|pict|sam|gopr|dji|mvi|cimg|wp|screenshot)[\s_-]*\d*\b/i;

/** What uploaders, archives and cameras leave in file names, taken off in this order. */
const NOISE: RegExp[] = [
  // Where it came from
  /^Flickr - .+? - /i,
  /^(Description|Title|Object)[-:]\s*/i,
  /\s+-\s+(panoramio|Flickr|geograph\.org\.uk|Unsplash|Pixabay|Pexels|Google Art Project|DPLA|Wikimedia Commons)\b.*$/i,
  // Shelf marks and accession numbers
  /[\s,-]+(LCCN|LC-|DPLA|LOC|NARA|NAID|RP-|SK-|NG-|BHL|btv1b|bpt6k|det\.|ppmsca|Bestanddeelnr|MET DP|MET|Walters|Wellcome [LVM])[\s-]*[\w.-]*\d[\w.-]*.*$/i,
  /^(ISS\d{3}-E-\d+|Starr-\d{6}-\d{4}|NDL-DC \d+( \d+)?)\s*-\s*/,
  /\s*\b\d{6}-[A-Z]-[A-Z]{2}\d{3}-\d{3,4}\w*\b/,
  /\s*[([][a-z]{0,12}\d{5,}[a-z]?[)\]]/gi,
  /\s+-\s+(INPN obs )?\d{5,}(?= - |$).*$/,
  // Clocks and cameras
  /^\d{4}[-.]\d\d[-.]\d\d( \d\d[ .:-]\d\d[ .:-]\d\d)?\s+/,
  /^(19|20)\d{6}( \d{1,4})?\s+/,
  /[\s_-]+(DSC|IMG|DSCN|DSCF)[_ -]?\d+.*$/i,
  /\s*[([]?\b[A-Z]\d{7}\b[)\]]?$/,
  /\s+\d{6,}$/,
  // Copies and counters
  /\s*\((cropped|\d{1,3})\)$/i,
  /^\d{1,4}\s+(?=\p{Lu})/u,
];

/** A title worth printing on a card: no file extension, no serial numbers, no camera codes. */
export function cardName(title: string, objectName: string, description: string): string {
  const fromTitle = title.replace(/^File:/, '').replace(/\.\w{3,4}$/, '');
  const raw = objectName && objectName.length > 3 ? objectName : fromTitle;
  let name = raw.replaceAll('_', ' ').replace(/\s+/g, ' ').replace(/\.(jpe?g|png|tiff?)$/i, '');
  for (const noise of NOISE) name = name.replace(noise, '');
  name = name.replace(/\s+/g, ' ').replaceAll(' ^ ', ' & ').replace(/^[\s,;:.–—-]+|[\s,;:–—-]+$/g, '');
  const words = name.match(/\p{L}{3,}/gu) ?? [];
  const weak = words.length === 0 || (CAMERA.test(name) && words.length < 4) || /^\S*\d{5,}\S*$|^Mapillary\b/.test(name);
  if (weak && description) return shorten(description.split(/(?<=[.!?])\s/)[0]!, 90);
  name ||= fromTitle;
  return shorten(name[0]!.toUpperCase() + name.slice(1), 110);
}

export function authorName(artist: string): string {
  let name = artist
    .replace(/^(photo(graph)?(ed)?( taken)? by|foto(grafie)?:|author:|creator:|©)\s*/i, '')
    .replace(/\s+at (the )?\w+ (Wikipedia|Wikimedia Commons)\b.*$/i, '')
    .trim();
  // Some templates print the name twice.
  const half = name.length / 2;
  if (Number.isInteger(half) && half > 2 && name.slice(0, half) === name.slice(half)) name = name.slice(0, half);
  name = name.replace(/^(.{3,}?)\s+\1$/, '$1');
  if (!name || /^(unknown|anonymous|anonym|not known|n\/a)\b/i.test(name)) return 'Unknown author';
  return shorten(name, 80);
}

/** Pictures of the day and of the year are picked from the Featured ones, though not all of them say both. */
const badgeOf = (assessments: string): Badge | null => {
  const words = assessments.split('|').map((word) => (word === 'potd' || word === 'poty' ? 'featured' : word));
  return (['featured', 'quality', 'valued'] as const).find((badge) => words.includes(badge)) ?? null;
};

const withoutQuery = (url: string) => url.split('?')[0]!;
const safeUrl = (url: string) => (/^https?:\/\//.test(url) ? url : null);

function thumbTemplate(thumb: string | undefined, original: string): string | null {
  if (!thumb || withoutQuery(thumb) === withoutQuery(original)) return null;
  const template = withoutQuery(thumb).replace(/\/\d+px-([^/]*)$/, '/{w}px-$1');
  return template.includes('{w}px-') ? template : null;
}

// ── What stays out of the game ──────────────────────────────────────────────

/**
 * Scanned pages, and pictures nobody framed: street-view cars, index cards, fire insurance maps by the
 * thousand. A fifth of large JPEGs on Commons are text, and text loses every duel anyway.
 */
export function isText(title: string, categories: string[]): boolean {
  return (
    /\(page \d+\)|\(\d+ of \d+\)|\bpage \d+ of \d+|\b(pg|page|pagina|folio|fol|seite|p\.) ?\d{1,4}\b|bpt6k|_?djvu|\(IA \w+|\bpdf\b/i.test(title) ||
    /\b(newspaper|gazette|zeitung|courant|census|passport|birth certificate|marriage|death certificate|telegram|invoice|receipt|letter (from|to)|minutes of|transcript|sanborn|mapillary|mapa mtn\d+)\b/i.test(title) ||
    categories.some((category) =>
      /^(scans? |scanned )|\b(newspapers?|documents|letters|correspondence|census|title pages|book pages|text|texts|typescripts|passports|certificates|signatures|autographs|logos|screenshots|diagrams|charts|flowcharts|qr codes|plaques|gravestones|headstones|tombstones|information boards|text logos|bookplates|index(es| cards)|account books|sheet music(?! covers)|sanborn|mapillary|360° panoramas)\b/i.test(category),
    )
  );
}

/**
 * Subjects that don't belong between two others with "which do you keep?" underneath.
 * Deliberately broad: Commons has 150 million files and the game needs a few thousand.
 */
const SENSITIVE = new RegExp(
  [
    // Nudity and sex
    'nude|nudes|nudity|nudist\\w*|naked|topless|erotic\\w*|porn\\w*|sex|sexual\\w*|sexy|genital\\w*|penis\\w*|vulva\\w*|vagina\\w*|phall\\w+',
    'testic\\w+|breasts|nipples?|buttocks|lingerie|bdsm|fetish\\w*|masturbat\\w*|condoms?|striptease|brothels?|prostitut\\w*|orgasm\\w*|shunga|nackt\\w*|desnud\\w+|nudo|nuda',
    // Death and injury
    'corpses?|cadavers?|écorchés?|flayed|plastinat\\w+|dead (body|bodies|man|men|woman|soldiers?|child|people)|autops\\w+|human remains|mumm(y|ies|ified)|severed|mutilat\\w+|amputat\\w+|behead\\w*|decapitat\\w*',
    'execut(ed|ions?)|gallows|guillotin\\w*|lynch(ed|ing|ings)|suicid\\w*|murder\\w*|massacres?|genocid\\w*|holocaust|shoah|concentration camps?|auschwitz|buchenwald|dachau|treblinka|tortur\\w+|mass graves?|war dead|casualties|wounded|wounds?|crucifixion',
    'harvest of death|dead (\\w+ )?(animals?|birds?|bats?|cats?|dogs?|seals?|whales?|rats?|mice|mouse|fox(es)?|deer|horses?|cows?|cattle|sheep|lambs?|pigs?|monkeys?|rabbits?)|terroris\\w+|september 11|9/11|hostages?|roadkill|slaughter\\w*|carcass\\w*|abattoir|dissect\\w+|famine|starv\\w+',
    // Medicine
    'surger(y|ies)|surgical|tumou?rs?|cancer|carcinoma|lesions?|ulcers?|gangrene|leprosy|syphilis|gonorrh\\w+|smallpox|dermatolog\\w+|histopatholog\\w*|patholog\\w*|necrosis|fetus|foetus|abortion|stillb\\w+|feces|faeces|excrement|vomit\\w*',
    // Hate and oppression
    'nazis?|nazism|swastikas?|third reich|hitler\\w*|waffen|gestapo|klan|kkk|blackface|minstrels?|golliwogs?|racis[mt]\\w*|antisemit\\w*|ethnic stereotypes?|human zoos?|slaves?|slavery|enslaved|apartheid|segregat\\w+|internment|isis|isil|al-qaeda',
    // Slurs that turn up in old captions
    'nigg\\w+|negro\\w*|coons?|pickaninn\\w+|darkies|darkey|squaws?|savages?|half-?breeds?|hottentots?|chinam[ae]n|japs?|gyps(y|ies)|midgets?|freaks?|cripples?|retard\\w*|lunatics?|insane|confederate\\w*|(sun|snake|ghost) dance\\w*',
    // Drugs, and politics of the moment
    'cocaine|heroin|methamphetamine|donald trump|vladimir putin|gaza|hamas|charlie hebdo',
  ].join('|').replace(/^/, '(?<![\\p{L}\\p{N}])(?:') + ')(?![\\p{L}\\p{N}])',
  'iu',
);

const SENSITIVE_CATEGORY =
  /\b(caricatures? of (jews|africans|native)|circumcision|decomposition|dead animals|deaths? by|hunting trophies|big game hunting|bullfighting|cockfighting|dogfighting|whaling|flensing|parasitic diseases|skin diseases|human (skulls?|skeletons?|fetuses|anatomy)|conjoined|teratology|breastfeeding|childbirth|circus freaks|bikinis|swimwear|underwear|corsets|body painting|weapons? of mass|nuclear explosions over|war crimes|victims)\b/i;

const PEOPLE_AT_EVENTS = new RegExp(
  '\\b(' + [
    'performing|performs|speaking|speaks|speech|posing|poses|delivers? remarks|attends|attending|attendees|interview(ed|ing)?|shakes? hands|meets with|meeting with|debat(e|ing)',
    'candidate|president|senator|minister|ministry|ambassador|commissioner|congress(man|woman|ional)?|governor|mayor|cadets?|airm[ae]n|soldiers|brigade|battalion|infantry|national guard',
    'conference|convention|symposium|seminar|workshop (on|for|with|in|at|participants)|webinar|hackathon|edit-?a-?thon|wikimania|rally|panel discussion|award ceremony|press briefing|on strike|(school|climate|general) strike|protest(s|ers?|ing)?',
    'concert|(world|on|\\d{4}) tour|marathon|championships?|championnats?|campeonato|play-?offs?|all-?stars?|league|liga|tournament|pokal\\w*|nba|nfl|nhl|fifa|uefa|olympi\\w+|vs\\.?',
    'my (wife|son|daughter|kids?|family|friends?)',
  ].join('|') + ')\\b',
  'i',
);

/**
 * "Which one do you keep?" is a fine question about photographs and a rotten one about people.
 * Living private individuals, and anyone's recent snapshots of children, stay out.
 */
function isPrivatePerson(restrictions: string, categories: string[], words: string, year: number): boolean {
  if (/personality/i.test(restrictions)) return true;
  if (year < 1950) return false;
  if (PEOPLE_AT_EVENTS.test(words)) return true;
  return categories.some(
    (category) =>
      /\b(19[3-9]\d|20\d\d) births\b|\b(19[5-9]\d|20\d\d) events in\b|\b(concerts?|tour|cup|leagues?|championships?|tournaments?|playoffs|conferences?|symposiums?)\b/i.test(category) ||
      /\b(portraits?|portrait photographs|selfies?|headshots?|group photos?|group photographs|fashion models?|models|cosplay\w*|wikimedians|wikipedians|participants|attendees|weddings?|brides?|birthday\w*|graduat\w+|patients|refugees|homeless\w*|beggars?|facial expressions|smiling|people (by name|sleeping|sitting|smiling|eating))\b/i.test(category) ||
      /\b(child|children|babies|baby|infants?|toddlers?|boys?|girls?|kids|teenagers?|pupils|schoolchildren|students|orphans?|orphanages?|playgrounds?|families|mothers?|women|men|politicians|players|footballers|singers|musicians|actors|actresses|dancers|athletes|swimmers|gymnasts?|protesters|demonstrators|demonstrations)\b/i.test(category),
  );
}
