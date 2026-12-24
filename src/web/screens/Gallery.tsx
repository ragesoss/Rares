import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { THEMES } from '../../shared/themes.ts';
import type { Card } from '../../shared/types.ts';
import { type GalleryFilter, api } from '../api.ts';
import { Chips, Link, Problem, SuitChips, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { plural } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { messageOf } from '../store.ts';

/** Survives a trip to a card page and back. */
let remembered: GalleryFilter = { gems: true };

export function Gallery() {
  useTitle('Gallery');
  const [filter, setFilter] = useState(remembered);
  const [cards, setCards] = useState<Card[] | null>(null);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const change = (patch: Partial<GalleryFilter>) => setFilter((remembered = { ...filter, ...patch }));

  const load = useCallback(async (offset: number) => {
    const mine = offset === 0 ? ++turn.current : turn.current;
    setProblem(null);
    try {
      const page = await api.gallery(filter, offset);
      if (mine !== turn.current) return;
      // Cards climb while somebody scrolls, which pushes the ones on screen into the next page.
      setCards((before) => (offset === 0 || !before ? page.cards : [...before, ...page.cards.filter(({ id }) => !before.some((card) => card.id === id))]));
      setTotal(page.total);
      setNext(page.next);
    } catch (error) {
      if (mine === turn.current) setProblem(messageOf(error));
    }
  }, [filter]);
  useEffect(() => void load(0), [load]);

  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (next === null || !more.current) return;
    const watcher = new IntersectionObserver(([entry]) => entry?.isIntersecting && load(next), { rootMargin: '600px' });
    watcher.observe(more.current);
    return () => watcher.disconnect();
  }, [next, load]);

  return (
    <main className="page gallery">
      <header>
        <h1>Found so far</h1>
        <p>Pictures that at least two strangers picked out of a pack, without knowing what they were.</p>
      </header>
      <div className="filters">
        <label className="switch">
          <input type="checkbox" checked={filter.gems} onChange={(event) => change({ gems: event.target.checked })} />
          <span>Only hidden gems</span>
        </label>
        <SuitChips value={filter.suit ?? null} onChange={(suit) => change({ suit: suit ?? undefined })} />
        <label className="select">
          <span className="sr-only">Theme</span>
          <select value={filter.theme ?? ''} onChange={(event) => change({ theme: event.target.value || undefined })}>
            <option value="">Every theme</option>
            {THEMES.map((theme) => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
          </select>
        </label>
        <Chips label="Order" value={filter.sort ?? 'rare'} onChange={(sort) => change({ sort: sort === 'new' ? 'new' : undefined })} options={[{ id: 'rare', name: 'Rarest' }, { id: 'new', name: 'Newest' }]} />
      </div>
      {problem && <Problem message={problem} onRetry={() => load(0)} />}
      {!cards && !problem && <Waiting />}
      {cards && cards.length === 0 && (
        <div className="empty">
          <p>{filter.gems ? 'No hidden gems like that yet. Somebody has to dig them up.' : 'Nothing like that has been found yet.'}</p>
          <Link to="/packs" className="button button-big">Open a pack</Link>
        </div>
      )}
      {cards && cards.length > 0 && (
        <>
          <p className="fine">
            {plural(total, 'picture')}
            {filter.gems && '. None has an award on Commons, and no wiki article uses any of them'}.
          </p>
          <ul className="wall">
            {cards.map((card) => (
              <li key={card.id} style={{ '--r': (card.width / card.height).toFixed(3) } as CSSProperties}><MiniCard card={card} fit want={500} /></li>
            ))}
          </ul>
          {next !== null && <button ref={more} type="button" className="button" onClick={() => load(next)}>Show more</button>}
        </>
      )}
    </main>
  );
}
