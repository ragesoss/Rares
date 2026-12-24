import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { DailyState, FriendPack, Reveal as Result, SealedPack } from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Icons } from './art/Marks.tsx';
import { Link, Problem, Waiting } from './components/Bits.tsx';
import { Dialog } from './components/Dialog.tsx';
import { Toast } from './components/Toast.tsx';
import { setPrefs, usePrefs } from './prefs.ts';
import { isPlaying, navigate, openPack, usePath } from './router.ts';
import { About } from './screens/About.tsx';
import { Binder } from './screens/Binder.tsx';
import { CardPage } from './screens/CardPage.tsx';
import { Daily, DailyOn } from './screens/Daily.tsx';
import { Friend } from './screens/Friend.tsx';
import { Gallery } from './screens/Gallery.tsx';
import { Packs } from './screens/Packs.tsx';
import { Finders, ProfilePage } from './screens/People.tsx';
import { Reveal } from './screens/Reveal.tsx';
import { Review } from './screens/Review.tsx';
import { type Finish, Session } from './screens/Session.tsx';
import { complain, loadTable, messageOf, refreshIfOld, setMe, setTable, stillHere, toast, useStore } from './store.ts';

type Play = {
  pack: SealedPack;
  finish?: Finish;
  /** Why the picks haven't reached the server yet. They're kept, so the player can try again. */
  stuck?: string;
} & (
  | { kind: 'pack' | 'friend'; note?: string; result?: Result }
  | { kind: 'daily'; day: string }
);

const isOutage = (error: unknown): error is ApiError => error instanceof ApiError && (error.status === 0 || error.status >= 500);

const TABS = [
  { path: '/', name: 'Packs', Icon: Icons.Pack },
  { path: '/daily', name: 'Daily', Icon: Icons.Five },
  { path: '/binder', name: 'Binder', Icon: Icons.Binder },
  { path: '/gallery', name: 'Gallery', Icon: Icons.Gallery },
  { path: '/finders', name: 'Finders', Icon: Icons.Trophy },
];

export function App({ notice }: { notice?: ReactNode }) {
  const { table, problem } = useStore();
  const path = usePath();
  const [play, setPlay] = useState<Play | null>(null);
  /** Bumped when a play changes what the page underneath should show. */
  const [turn, setTurn] = useState(0);
  const [offer, setOffer] = useState<Offer | null>(null);

  useEffect(() => void (arrival ??= arrive()).then(setOffer), []);

  /** What had the keyboard's attention before a pack took over. */
  const cameFrom = useRef<HTMLElement | null>(null);
  // The back button puts the pack down instead of leaving the site.
  const start = (next: Play) => {
    if (!play) {
      cameFrom.current = document.activeElement as HTMLElement | null;
      openPack();
    }
    setPlay(next);
  };
  const stop = useCallback(() => {
    if (isPlaying()) history.back();
    else setPlay(null);
  }, []);
  useEffect(() => {
    const onPop = () => setPlay(null);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  // Leaving through a link inside the reveal ends the session too.
  useEffect(() => setPlay(null), [path]);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-playing', play !== null);
    if (play || !cameFrom.current) return;
    // Back to where they were. A pack that has been played is gone, though, and then Tab carries on from the top of the page.
    const main = document.querySelector('main')!;
    main.tabIndex = -1;
    (main.contains(cameFrom.current) ? cameFrom.current : main).focus({ preventScroll: true });
    cameFrom.current = null;
  }, [play !== null]);

  useEffect(() => {
    const onShow = () => document.visibilityState === 'visible' && !play && refreshIfOld();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [play]);

  // Answers can come in after the player has put that pack down and opened another, which has to stay open.
  const inHand = useRef<string | null>(null);
  inHand.current = play?.pack.id ?? null;
  const putDown = (pack: SealedPack) => {
    if (inHand.current === pack.id) stop();
  };

  const abandon = (pack: SealedPack, error: unknown) => {
    toast(messageOf(error));
    putDown(pack);
    setTurn((count) => count + 1);
    void loadTable();
  };

  const hold = (current: Play, finish: Finish, error: ApiError) => {
    if (inHand.current !== current.pack.id) return complain(error);
    setPlay((now) => (now?.pack.id === current.pack.id ? { ...current, finish, stuck: error.message } : now));
  };

  const finishPack = async (current: Exclude<Play, { kind: 'daily' }>, finish: Finish) => {
    setPlay({ ...current, finish, stuck: undefined });
    try {
      const { choices, ms, reaction } = finish;
      const result = await (current.kind === 'friend' ? api.playShared : api.play)(current.pack.id, { choices, ms, reaction });
      setTable(result.table);
      setPlay((now) => (now?.pack.id === current.pack.id ? { ...current, finish, result, stuck: undefined } : now));
      setTurn((count) => count + 1);
    } catch (error) {
      if (isOutage(error)) hold(current, finish, error);
      else abandon(current.pack, error);
    }
  };

  const finishDaily = async (current: Play & { kind: 'daily' }, finish: Finish) => {
    setPlay({ ...current, finish, stuck: undefined });
    try {
      const { choices, ms, reaction } = finish;
      const cards = current.pack.cards.map((card) => card.id);
      const [result] = await Promise.all([api.playDaily(current.day, { choices, ms, reaction, cards }), new Promise((done) => setTimeout(done, 700))]);
      setMe({ dailyPlayed: true, streak: result.streak });
      setTurn((count) => count + 1);
      putDown(current.pack);
      void loadTable();
    } catch (error) {
      if (isOutage(error)) hold(current, finish, error);
      else abandon(current.pack, error);
    }
  };

  const finishPlay = (current: Play, finish: Finish) =>
    void (current.kind === 'daily' ? finishDaily(current, finish) : finishPack(current, finish));

  const swapBroken = async (pack: SealedPack, card: { id: number }) => {
    try {
      const { table: next } = await api.broken(card.id, pack.id);
      setTable(next);
      toast('One of those pictures wouldn’t load, so here’s a different pack.');
      putDown(pack);
    } catch (error) {
      if (isOutage(error)) complain(error);
      else abandon(pack, error);
    }
  };

  /** Today's five are the same for everyone, so they only change if the file is really gone. */
  const checkDaily = async (pack: SealedPack, card: { id: number }) => {
    const { pulled } = await api.broken(card.id).catch(() => ({ pulled: false }));
    if (!pulled) return;
    toast('One of those pictures no longer exists, so today’s five has changed.');
    putDown(pack);
    setTurn((count) => count + 1);
  };

  const openFromTable = async (pack: SealedPack) => {
    const here = await stillHere(pack);
    if (here) return start({ kind: 'pack', pack: here });
    toast('That pack lay around so long that its cards went to somebody else. Here’s a fresh one.');
    if (play) stop();
  };
  const openDaily = (state: DailyState) => state.pack && start({ kind: 'daily', day: state.day, pack: state.pack });
  const openFriend = (shared: FriendPack) => shared.pack && start({ kind: 'friend', pack: shared.pack, note: `From ${shared.from.name}` });

  return (
    <>
      <div className="site" inert={play !== null}>
        <Header path={path} />
        {notice}
        {table?.config.demo && !notice && <p className="notice">This is a demo. The other players are simulated.</p>}
        {problem && !table ? (
          <main className="page"><Problem message={problem} onRetry={loadTable} /></main>
        ) : !table ? (
          <main className="page"><Waiting label="Dealing" /></main>
        ) : (
          <Screen path={path} table={table} turn={turn} onOpen={(pack) => void openFromTable(pack)} onDaily={openDaily} onFriend={openFriend} />
        )}
        <nav className="tabs" aria-label="Main">
          {TABS.map(({ path: to, name, Icon }) => (
            <Link key={to} to={to} aria-current={isCurrent(path, to) ? 'page' : undefined}><Icon size={24} /><span>{name}</span></Link>
          ))}
        </nav>
      </div>

      {play && !play.finish && (
        <Session
          key={play.pack.id}
          pack={play.pack}
          cover={play.kind === 'daily' ? 'daily' : play.pack.theme}
          note={play.kind === 'friend' ? play.note : undefined}
          canToss={play.kind === 'pack'}
          onQuit={stop}
          onFinish={(finish) => finishPlay(play, finish)}
          onBroken={(card) => void (play.kind === 'pack' ? swapBroken(play.pack, card) : play.kind === 'daily' && checkDaily(play.pack, card))}
          onReported={play.kind === 'pack' ? (next) => { setTable(next); putDown(play.pack); } : undefined}
        />
      )}
      {play?.finish && (
        <Reveal
          key={`${play.pack.id}-reveal`}
          finish={play.finish}
          result={play.kind === 'daily' ? null : (play.result ?? null)}
          stuck={play.stuck}
          onRetry={() => play.finish && finishPlay(play, play.finish)}
          onOpen={(pack) => void openFromTable(pack)}
          onClose={stop}
        />
      )}
      {offer && (
        <Dialog title="Open this binder here?" onClose={() => setOffer(null)}>
          <p>{offer.question} Only say yes if you made the link yourself.</p>
          <div className="buttons">
            <button type="button" className="button" onClick={() => { setOffer(null); void open(offer.token, true).catch(complain); }}>Yes, open it</button>
            <button type="button" className="quiet" onClick={() => setOffer(null)}>No, keep what’s here</button>
          </div>
        </Dialog>
      )}
      <Toast />
    </>
  );
}

/** A link that would change whose binder this browser has. That takes a yes. */
interface Offer {
  token: string;
  question: string;
}

async function open(token: string, sure = false): Promise<void> {
  setTable(await api.redeem(token, sure));
  toast('This device now shares your binder.');
}

const LINK = /^#link=(\w+)$/;
// Pasted into a tab that is already on this page, a link changes nothing but the hash.
addEventListener('hashchange', () => LINK.test(location.hash) && location.reload());

/** Once per page: two first visits at the same moment would be two players. */
let arrival: Promise<Offer | null> | undefined;

/** First load: pick up a binder sent from another device, or explain a sign-in that didn't work. */
async function arrive(): Promise<Offer | null> {
  const token = LINK.exec(location.hash)?.[1];
  const failed = location.hash === '#signin-failed';
  if (token || failed) history.replaceState(null, '', location.pathname);
  let offer: Offer | null = null;
  if (token) {
    try {
      await open(token);
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'confirm') offer = { token, question: error.message };
      else complain(error);
    }
  }
  await loadTable();
  if (failed) toast('Signing in with Wikimedia didn’t work. Nothing has changed.');
  return offer;
}

const isCurrent = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));

function Header({ path }: { path: string }) {
  const { sound } = usePrefs();
  return (
    <header className="top">
      <Link to="/" className="wordmark" aria-label="Rares, home">Rares</Link>
      <nav aria-label="Main, wide">
        {TABS.map((tab) => <Link key={tab.path} to={tab.path} aria-current={isCurrent(path, tab.path) ? 'page' : undefined}>{tab.name}</Link>)}
      </nav>
      <Link to="/about" aria-current={path === '/about' ? 'page' : undefined}>About</Link>
      <button type="button" className="icon-button" aria-pressed={sound} aria-label="Sound" onClick={() => setPrefs({ sound: !sound })}>
        {sound ? <Icons.SoundOn /> : <Icons.SoundOff />}
      </button>
    </header>
  );
}

function Screen({ path, table, turn, onOpen, onDaily, onFriend }: {
  path: string;
  table: NonNullable<ReturnType<typeof useStore>['table']>;
  turn: number;
  onOpen: (pack: SealedPack) => void;
  onDaily: (state: DailyState) => void;
  onFriend: (shared: FriendPack) => void;
}) {
  const [, section, id] = path.split('/');
  switch (section) {
    case '':
      return <Packs table={table} onOpen={onOpen} />;
    case 'daily':
      return id ? <DailyOn day={id} shareUrl={table.config.shareUrl} /> : <Daily key={turn} shareUrl={table.config.shareUrl} onPlay={onDaily} />;
    case 'pack':
      return <Friend key={turn} id={id ?? ''} me={table.me.id} shareUrl={table.config.shareUrl} onPlay={onFriend} />;
    case 'binder':
      return <Binder table={table} />;
    case 'gallery':
      return <Gallery />;
    case 'finders':
      return <Finders mine={table.me.id} />;
    case 'p':
      return <ProfilePage id={id ?? ''} />;
    case 'card':
      return <CardPage id={Number(id)} />;
    case 'about':
      return <About config={table.config} />;
    case 'review':
      return <Review />;
    default:
      return (
        <main className="page">
          <div className="empty">
            <h1>There’s nothing in this pocket</h1>
            <button type="button" className="button button-big" onClick={() => navigate('/')}>Back to the packs</button>
          </div>
        </main>
      );
  }
}
