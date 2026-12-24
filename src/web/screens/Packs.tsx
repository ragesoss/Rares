import { motion } from 'motion/react';
import { type CSSProperties, useEffect, useState } from 'react';
import { themeName, THEMES } from '../../shared/themes.ts';
import type { FeedEvent, Me, SealedPack } from '../../shared/types.ts';
import { tierName } from '../../shared/rules.ts';
import { api } from '../api.ts';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link, Player, Problem, RankMeter, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { count, plural } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { getPrefs } from '../prefs.ts';
import { complain, loadTable, refreshIfOld, setMe, setTable } from '../store.ts';
import { preload } from './Session.tsx';

export function Packs({ me, packs, problem, onOpen }: { me: Me; packs: SealedPack[] | null; problem: string | null; onOpen: (pack: SealedPack) => void }) {
  useTitle('Packs');
  const newcomer = getPrefs().opened === 0 && me.packs === 0;

  // Dealing takes cards out of the box, so it waits until somebody comes for them.
  useEffect(() => void (packs ? refreshIfOld() : loadTable()), [me.id]);
  // The first two pictures of each pack are all anyone needs to start playing at once.
  useEffect(() => preload((packs ?? []).flatMap((pack) => pack.cards.slice(0, 2))), [packs]);

  // Until the new ones are here the old ones stay shut, or somebody could play a pack that is already back in the box.
  const [dealing, setDealing] = useState(false);
  const redeal = async () => {
    if (dealing) return;
    setDealing(true);
    try {
      setTable(await api.redeal());
    } catch (error) {
      complain(error);
    }
    setDealing(false);
  };

  if (!packs) return <main className="page">{problem ? <Problem message={problem} onRetry={() => void loadTable()} /> : <Waiting label="Dealing" />}</main>;
  return (
    <main className="packs-screen">
      {newcomer ? (
        <header className="welcome">
          <h1>Open a pack.<br />Keep one picture.</h1>
          <p>Two pictures at a time, from the millions on Wikimedia Commons that hardly anyone has looked at. The more people keep a card, the rarer it gets.</p>
        </header>
      ) : (
        <header className="hello">
          <h1 className="sr-only">Packs</h1>
          <RankMeter points={me.points} />
          {me.unseen > 0 && <Away unseen={me.unseen} friends={me.friends} />}
        </header>
      )}

      {packs.length === 0 ? (
        <Problem message="The box is empty for a moment. New pictures are on their way from Commons." onRetry={loadTable} />
      ) : (
        <>
        <ul className="fan" inert={dealing}>
          {packs.map((pack, index) => (
            <motion.li
              key={pack.id}
              style={{ '--i': index - (packs.length - 1) / 2 } as CSSProperties}
              initial={{ opacity: 0, y: 60 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 24, delay: index * 0.06 }}
            >
              <button type="button" className="fan-pack" onClick={() => onOpen(pack)} aria-label={`Open the ${themeName(pack.theme)} pack`}>
                <Wrapper theme={pack.theme} />
              </button>
              <p>{THEMES.find((theme) => theme.id === pack.theme)?.line}</p>
            </motion.li>
          ))}
        </ul>
        {!newcomer && <button type="button" className="quiet" onClick={redeal} aria-disabled={dealing}>Deal me different packs</button>}
        </>
      )}

      <p className="packs-more">
        {!me.playedToday && <Link to="/">Today’s five</Link>}
        <Link to="/finders">Best finders</Link>
        <Link to="/about#rare">What rare means here</Link>
      </p>
    </main>
  );
}

/** What your cards got up to since you were last here. */
function Away({ unseen, friends }: { unseen: number; friends: number }) {
  const [events, setEvents] = useState<FeedEvent[] | null>(null);
  const [open, setOpen] = useState(false);
  const look = async () => {
    setOpen(true);
    try {
      setEvents(await api.feed());
    } catch (error) {
      complain(error);
      setOpen(false);
    }
  };
  // Following a link out of here doesn't count as having seen the rest.
  const close = () => {
    setOpen(false);
    if (!events?.length) return;
    void api.readFeed(Math.max(...events.map((event) => event.id))).catch(() => {});
    setMe({ unseen: 0, friends: 0 });
  };
  return (
    <>
      <button type="button" className="button away" onClick={look}>
        {friends === 0
          ? `${plural(unseen, 'card')} climbed while you were away`
          : friends === unseen ? `${plural(friends, 'friend')} opened your pack` : `${count(unseen)} things happened while you were away`}
      </button>
      {open && (
        <Dialog title="While you were away" onClose={close} wide>
          {!events ? <Waiting /> : (
            <ul className="away-list">
              {events.map((event) => (
                <li key={event.id}>
                  <MiniCard card={event.card} />
                  {event.kind === 'friend' ? (
                    <p>
                      <strong>{event.by ? <Player player={event.by} /> : 'A friend'} kept this one</strong>
                      {event.pack && <Link to={`/guess/${event.pack}`}>See the five</Link>}
                    </p>
                  ) : <p>
                    <strong>
                      {event.kind === 'daily' ? 'You kept everyone’s favorite' : event.kind === 'crown' ? 'Everyone’s favorite of the day' : `Now ${tierName(event.tier)}`}
                    </strong>
                    <span>+{count(event.points)} points</span>
                  </p>}
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
    </>
  );
}
