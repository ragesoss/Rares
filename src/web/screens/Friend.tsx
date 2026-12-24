import type { FriendPack } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Icons } from '../art/Marks.tsx';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link, Player, Problem, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { plural } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { passOn } from '../share.ts';

/** Where a passed-on pack lands: sealed at first, then who kept what. */
export function Friend({ id, me, shareUrl, onPlay }: { id: string; me: string; shareUrl: string | null; onPlay: (shared: FriendPack) => void }) {
  useTitle('Which one would you keep?');
  const { data, problem, retry } = useLoad(() => api.shared(id), [id]);
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  if (data.pack) {
    return (
      <main className="page">
        <section className="daily-invite">
          <button type="button" className="fan-pack" onClick={() => onPlay(data)} aria-label="Open the pack">
            <Wrapper theme={data.theme} note={`From ${data.from.name}`} />
          </button>
          <div>
            <h1>Which one would you keep?</h1>
            <p>{data.from.name} opened this pack of five pictures and kept one. Open the same pack and see if you agree.</p>
            <button type="button" className="button button-big" onClick={() => onPlay(data)}>Open it</button>
          </div>
        </section>
      </main>
    );
  }
  const { cards, mine } = data.result!;
  const opened = cards.reduce((sum, entry) => sum + entry.keepers.length, 0);
  const own = data.from.id === me;
  return (
    <main className="page">
      <section className="results">
        <header>
          <h1>Who kept what</h1>
          <p>{own ? 'Your pack' : <><Player player={data.from} />’s pack</>}, opened by {plural(opened, 'person', 'people')}{opened === 1 && ' so far'}.</p>
        </header>
        <ol className="standings">
          {cards.toSorted((a, b) => b.keepers.length - a.keepers.length).map(({ card, keepers }) => (
            <li key={card.id} data-mine={card.id === mine || undefined}>
              <MiniCard card={card} />
              <div>
                <h3>{card.name}</h3>
                <p>{[card.author, card.made].filter(Boolean).join(', ')}</p>
                {keepers.length > 0 && (
                  <ul className="keepers">
                    {keepers.map((keeper) => <li key={keeper.id}>{keeper.id === me ? <strong>You</strong> : <Player player={keeper} />}</li>)}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="buttons">
          <Link to="/" className="button button-big">Open a pack of your own</Link>
          {shareUrl && <button type="button" className="button" onClick={() => passOn(data.id, shareUrl)}><Icons.Send size={18} /> Ask someone else</button>}
        </div>
      </section>
    </main>
  );
}
