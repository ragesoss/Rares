/** Keeping the box full: insert cards, notice which themes are running low, fetch more. */
import { THEMES, type ThemeId } from '../shared/themes.ts';
import { CommonsBusy, type FetchOptions, type NewCard, type Search, fetchBatch, toNewCard } from './commons.ts';
import { type Context, sample } from './context.ts';
import { transaction } from './db.ts';
import { VEINS } from './veins.ts';

export function addCards(ctx: Context, cards: readonly NewCard[]): number {
  return transaction(ctx.db, () => {
    let added = 0;
    for (const card of cards) {
      added += ctx.db.run(
        `INSERT OR IGNORE INTO cards
           (id, title, name, description, author, license, license_url, made, original, thumb, width, height,
            theme, vein, categories, used, used_on, badge, uploaded_at, launch, state, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        card.id, card.title, card.name, card.description, card.author, card.license, card.licenseUrl, card.made,
        card.original, card.thumb, card.width, card.height, card.theme, card.vein, JSON.stringify(card.categories),
        card.used, JSON.stringify(card.usedOn), card.badge, card.uploadedAt, card.launch ?? 0,
        // Featured Pictures are already found. They play as hidden benchmarks instead.
        card.badge === 'featured' ? 'control' : 'pool', ctx.now(),
      ).changes;
    }
    return added;
  });
}

const BASE = 'filemime:image/jpeg fileres:>1400';

/** Wild really is wild: a random draw from every large JPEG on Commons. */
export const WILD: Search = { theme: 'wild', vein: '', query: BASE };
/** Q63348049 is Wikidata's item for "Wikimedia Commons featured picture". */
export const FEATURED: Search = { theme: 'wild', vein: '', query: 'filemime:image/jpeg haswbstatement:P6731=Q63348049', badge: 'featured' };

export const veinSearch = (theme: ThemeId, vein: string, deep: boolean): Search => ({
  theme, vein, query: `${deep ? 'deepcategory' : 'incategory'}:"${vein}" ${BASE}`,
});

export interface StockLevels {
  /** Keep at least this many unseen cards ready in every theme. */
  fresh: number;
  /** And this many hidden Featured Pictures overall. */
  controls: number;
}

export const DEFAULT_LEVELS: StockLevels = { fresh: 400, controls: 300 };

/** The most urgent thing to fetch next and the shelf it is for, or null when there is nothing to do. */
export function nextSearch(ctx: Context, levels: StockLevels, resting: (shelf: string) => boolean = () => false): (Search & { shelf: string }) | null {
  const counts = new Map(
    ctx.db
      .all<{ theme: string; cards: number }>(
        `SELECT theme, COUNT(*) AS cards FROM cards WHERE state = 'pool' AND tier = 0 AND held_by IS NULL GROUP BY theme`,
      )
      .map((row) => [row.theme, row.cards]),
  );
  const { controls } = ctx.db.get<{ controls: number }>(`SELECT COUNT(*) AS controls FROM cards WHERE state = 'control'`)!;
  const shelves = THEMES.map((theme) => ({
    shelf: theme.id as string,
    level: (counts.get(theme.id) ?? 0) / levels.fresh,
    search: (): Search => {
      if (theme.id === 'wild') return WILD;
      const [vein, deep] = sample(VEINS[theme.id], ctx.random);
      return veinSearch(theme.id, vein, deep);
    },
  }));
  shelves.push({ shelf: 'featured', level: controls / levels.controls, search: () => FEATURED });
  const [lowest] = shelves.filter(({ shelf, level }) => level < 1 && !resting(shelf)).sort((a, b) => a.level - b.level);
  return lowest ? { ...lowest.search(), shelf: lowest.shelf } : null;
}

/**
 * Remembers which shelves came up empty. One bad haul means little, but a theme that has run out of new
 * pictures must not keep all the others waiting, so each miss in a row rests it twice as long.
 */
export function createRests(now: () => number) {
  const rests = new Map<string, { misses: number; until: number }>();
  return {
    resting: (shelf: string): boolean => (rests.get(shelf)?.until ?? 0) > now(),
    record(shelf: string, added: number): void {
      if (added > 0) return void rests.delete(shelf);
      const misses = (rests.get(shelf)?.misses ?? 0) + 1;
      rests.set(shelf, { misses, until: now() + Math.min(60, 2 ** (misses - 1)) * 60_000 });
    },
  };
}

export interface Batch {
  search: Search;
  fetched: number;
  accepted: NewCard[];
}

export async function runSearch(search: Search, options: FetchOptions): Promise<Batch> {
  const pages = await fetchBatch(search.query, options);
  const accepted = pages
    .map((page) => toNewCard(page, search.theme, search.vein))
    .filter((card): card is NewCard => typeof card !== 'string')
    .map((card) => (search.badge ? { ...card, badge: search.badge } : card));
  return { search, fetched: pages.length, accepted };
}

/** One request to Commons per tick, never two at once, backing off whenever Commons asks. */
export function startRestocking(
  ctx: Context, options: FetchOptions & { levels?: StockLevels; log?: (line: string) => void },
): { stop(): void } {
  const levels = options.levels ?? DEFAULT_LEVELS;
  const log = options.log ?? (() => {});
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  let failures = 0;
  const rests = createRests(ctx.now);
  const tick = async () => {
    let wait = 5_000;
    try {
      const search = nextSearch(ctx, levels, rests.resting);
      if (search) {
        const batch = await runSearch(search, options);
        const added = addCards(ctx, batch.accepted);
        rests.record(search.shelf, added);
        log(`stocked ${added} of ${batch.fetched} from ${search.vein || search.theme}`);
      } else {
        wait = 60_000;
      }
      failures = 0;
    } catch (error) {
      failures++;
      wait = error instanceof CommonsBusy ? error.retryAfter * 1_000 + 1_000 : Math.min(600_000, 15_000 * 2 ** failures);
      log(`restock paused for ${Math.round(wait / 1_000)}s: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!stopped) timer = setTimeout(tick, wait);
  };
  timer = setTimeout(tick, 2_000);
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
