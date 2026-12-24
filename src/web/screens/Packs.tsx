import { motion } from 'motion/react';
import { type CSSProperties, useEffect, useState } from 'react';
import { themeName, THEMES } from '../../shared/themes.ts';
import type { FeedEvent, SealedPack, Table } from '../../shared/types.ts';
import { dayOf, dayStart, addDays, tierName } from '../../shared/rules.ts';
import { api } from '../api.ts';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link, Player, Problem, RankMeter, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { count, countdown, longDay, plural } from '../format.ts';
import { useNow, useTitle } from '../hooks.ts';
import { getPrefs } from '../prefs.ts';
import { complain, loadTable, setMe, setTable } from '../store.ts';
import { preload } from './Session.tsx';

export function Packs({ table, onOpen }: { table: Table; onOpen: (pack: SealedPack) => void }) {
  useTitle('Rares');
  const { me, packs } = table;
  const newcomer = getPrefs().opened === 0 && me.packs === 0;

  // The first two pictures of each pack are all anyone needs to start playing at once.
  useEffect(() => preload(packs.flatMap((pack) => pack.cards.slice(0, 2))), [packs]);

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

  return (
    <main className="packs-screen">
      {newcomer ? (
        <header className="welcome">
          <h1>Open a pack.<br />Keep one picture.</h1>
          <p>Every card is a real file from Wikimedia Commons, and hardly anyone has looked at most of them. The more people keep a card, the rarer it gets.</p>
        </header>
      ) : (
        <header className="hello">
          <h1 className="sr-only">Pick a pack</h1>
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

      <DailyTeaser table={table} />
    </main>
  );
}

function DailyTeaser({ table }: { table: Table }) {
  const now = useNow();
  const today = dayOf(now);
  const left = countdown(dayStart(addDays(today, 1)) - now);
  const { streak } = table.me;
  // The day can turn while this is on the screen.
  const played = table.me.dailyPlayed && dayOf(table.at) === today;
  return (
    <Link to="/daily" className="teaser" data-played={played || undefined}>
      <Wrapper theme="daily" note={longDay(today)} />
      <span>
        <strong>The Daily Five</strong>
        <span>{played ? `You’ve played. Results close in ${left}.` : `The same five for everyone. Closes in ${left}.`}</span>
        {streak > 1 && <span className="streak">{streak} days in a row</span>}
      </span>
    </Link>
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
                      {event.pack && <Link to={`/pack/${event.pack}`}>Compare picks</Link>}
                    </p>
                  ) : <p>
                    <strong>
                      {event.kind === 'daily' ? 'You backed the winner' : event.kind === 'crown' ? 'Won a Daily Five' : `Now ${tierName(event.tier)}`}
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
