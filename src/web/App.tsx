import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Config, Me, Reveal as Result, SealedPack } from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { Icons } from './art/Marks.tsx';
import { Link, Problem, Waiting } from './components/Bits.tsx';
import { Dialog } from './components/Dialog.tsx';
import { Toast } from './components/Toast.tsx';
import { setPrefs, usePrefs } from './prefs.ts';
import { isHolding, navigate, pickUp, usePath } from './router.ts';
import { About } from './screens/About.tsx';
import { Binder } from './screens/Binder.tsx';
import { CardPage } from './screens/CardPage.tsx';
import { Days } from './screens/Days.tsx';
import { Desk } from './screens/Desk.tsx';
import { Friends, GroupPage } from './screens/Friends.tsx';
import { Gallery } from './screens/Gallery.tsx';
import { HostPage } from './screens/Host.tsx';
import { Packs } from './screens/Packs.tsx';
import { Finders, ProfilePage } from './screens/People.tsx';
import { Reveal } from './screens/Reveal.tsx';
import { RoundScreen } from './screens/Round.tsx';
import { type Finish, Session } from './screens/Session.tsx';
import { keepSteady } from './steady.ts';
import { complain, loadHello, loadTable, messageOf, refreshIfOld, setHello, setTable, stillHere, toast, useStore } from './store.ts';

keepSteady();

interface Play {
  pack: SealedPack;
  finish?: Finish;
  result?: Result;
  /** Why the picks haven't reached the server yet. They're kept, so the player can try again. */
  stuck?: string;
}

const isOutage = (error: unknown): error is ApiError => error instanceof ApiError && (error.status === 0 || error.status >= 500);

const TABS = [
  { path: '/', name: 'Today', Icon: Icons.Five, also: ['day', 'days', 'guess'] },
  { path: '/friends', name: 'Friends', Icon: Icons.Friends, also: ['g'] },
  { path: '/packs', name: 'Packs', Icon: Icons.Pack, also: ['finders'] },
  { path: '/binder', name: 'Binder', Icon: Icons.Binder, also: [] },
  { path: '/gallery', name: 'Gallery', Icon: Icons.Gallery, also: ['card', 'p'] },
] satisfies { path: string; name: string; Icon: typeof Icons.Five; also: string[] }[];

/** Something to know wherever you are, just below the top. */
export const Notice = ({ children }: { children: ReactNode }) => <aside className="notice" aria-label="Good to know">{children}</aside>;

export function App({ notice }: { notice?: ReactNode }) {
  const { me, config, packs, problem } = useStore();
  const path = usePath();
  const [play, setPlay] = useState<Play | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);

  useEffect(() => void (arrival ??= arrive()).then(setOffer), []);

  /** What had the keyboard's attention before a pack took over. */
  const cameFrom = useRef<HTMLElement | null>(null);
  // The back button puts the pack down instead of leaving the site.
  const start = (pack: SealedPack) => {
    if (!play) {
      cameFrom.current = document.activeElement as HTMLElement | null;
      pickUp('pack');
    }
    setPlay({ pack });
  };
  const stop = useCallback(() => {
    if (isHolding('pack')) history.back();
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
    void loadTable();
  };

  const finishPlay = async (pack: SealedPack, finish: Finish) => {
    setPlay({ pack, finish });
    try {
      const { choices, ms, reaction } = finish;
      const result = await api.play(pack.id, { choices, ms, reaction });
      setTable(result.table);
      setPlay((now) => (now?.pack.id === pack.id ? { pack, finish, result } : now));
    } catch (error) {
      if (!isOutage(error)) abandon(pack, error);
      else if (inHand.current !== pack.id) complain(error);
      else setPlay((now) => (now?.pack.id === pack.id ? { pack, finish, stuck: error.message } : now));
    }
  };

  const swapBroken = async (pack: SealedPack, card: { id: number }) => {
    try {
      const { table } = await api.broken(card.id, pack.id);
      if (table) setTable(table);
      toast('One of those pictures wouldn’t load, so here’s a different pack.');
      putDown(pack);
    } catch (error) {
      if (isOutage(error)) complain(error);
      else abandon(pack, error);
    }
  };

  const openFromTable = async (pack: SealedPack) => {
    const here = await stillHere(pack);
    if (here) return start(here);
    toast('That pack lay around so long that its cards went to somebody else. Here’s a fresh one.');
    if (play) stop();
  };

  return (
    <>
      <div className="site" inert={play !== null}>
        <Header path={path} />
        {notice}
        {config?.demo && !notice && <Notice>A demo: everyone else here is simulated.</Notice>}
        {problem && !me ? (
          <main className="page"><Problem message={problem} onRetry={() => void loadHello()} /></main>
        ) : !me || !config ? (
          <main className="page"><Waiting label="Dealing" /></main>
        ) : (
          <Safe key={path}>
            <Screen path={path} me={me} config={config} packs={packs} problem={problem} onOpen={(pack) => void openFromTable(pack)} />
          </Safe>
        )}
        <nav className="tabs" aria-label="Main">
          {TABS.map(({ path: to, name, Icon, also }) => (
            <Link key={to} to={to} aria-current={isCurrent(path, to, also) ? 'page' : undefined}><Icon size={24} /><span>{name}</span></Link>
          ))}
        </nav>
      </div>

      {play && !play.finish && (
        <Session
          key={play.pack.id}
          pack={play.pack}
          onQuit={stop}
          onFinish={(finish) => void finishPlay(play.pack, finish)}
          onBroken={(card) => void swapBroken(play.pack, card)}
          onReported={(table) => {
            if (table) setTable(table);
            putDown(play.pack);
          }}
        />
      )}
      {play?.finish && (
        <Reveal
          key={`${play.pack.id}-reveal`}
          finish={play.finish}
          result={play.result ?? null}
          stuck={play.stuck}
          onRetry={() => play.finish && void finishPlay(play.pack, play.finish)}
          onOpen={(pack) => void openFromTable(pack)}
          onClose={stop}
        />
      )}
      {offer && (
        <Dialog title="Is this you?" onClose={() => setOffer(null)}>
          <p>{offer.question} Only say yes if you made the link yourself.</p>
          <div className="buttons">
            <button type="button" className="button" onClick={() => { setOffer(null); void open(offer.token, true).catch(complain); }}>Yes, that’s me</button>
            <button type="button" className="quiet" onClick={() => setOffer(null)}>No, keep what’s here</button>
          </div>
        </Dialog>
      )}
      <Toast />
    </>
  );
}

/** When a page can't be drawn, the rest of the game is still there. */
class Safe extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return <main className="page"><Problem message="Something went wrong on this page." onRetry={() => location.reload()} /></main>;
  }
}

/** A link that would change who this browser is. That takes a yes. */
interface Offer {
  token: string;
  question: string;
}

async function open(token: string, sure = false): Promise<void> {
  const hello = await api.redeem(token, sure);
  setHello(hello);
  toast(`You’re ${hello.me.nickname ?? hello.me.name} here, too.`);
}

const LINK = /^#link=(\w+)$/;
// Pasted into a tab that is already on this page, a link changes nothing but the hash.
addEventListener('hashchange', () => LINK.test(location.hash) && location.reload());

/** Once per page: two first visits at the same moment would be two players. */
let arrival: Promise<Offer | null> | undefined;

/** First load: become somebody who plays elsewhere, or explain a sign-in that didn't work. */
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
  await loadHello();
  if (failed) toast('Signing in with Wikimedia didn’t work. Nothing has changed.');
  return offer;
}

const isCurrent = (path: string, to: string, also: readonly string[]) => path === to || (to !== '/' && path.startsWith(`${to}/`)) || also.includes(path.split('/')[1]!);

function Header({ path }: { path: string }) {
  const { sound } = usePrefs();
  return (
    <header className="top">
      <Link to="/" className="wordmark" aria-label="Rare Commons, home">Rare Commons</Link>
      <nav aria-label="Main, wide">
        {TABS.map((tab) => <Link key={tab.path} to={tab.path} aria-current={isCurrent(path, tab.path, tab.also) ? 'page' : undefined}>{tab.name}</Link>)}
      </nav>
      <Link to="/about" aria-current={path === '/about' ? 'page' : undefined}>About</Link>
      <button type="button" className="icon-button" aria-pressed={sound} aria-label="Sound" onClick={() => setPrefs({ sound: !sound })}>
        {sound ? <Icons.SoundOn /> : <Icons.SoundOff />}
      </button>
    </header>
  );
}

function Screen({ path, me, config, packs, problem, onOpen }: {
  path: string;
  me: Me;
  config: Config;
  packs: SealedPack[] | null;
  problem: string | null;
  onOpen: (pack: SealedPack) => void;
}) {
  const [, section, id = ''] = path.split('/');
  switch (section) {
    case '':
      return <RoundScreen key={me.id} id="today" me={me} config={config} />;
    case 'day':
    case 'guess':
      return <RoundScreen key={`${me.id} ${id}`} id={id} me={me} config={config} />;
    case 'days':
      return <Days />;
    case 'friends':
      return <Friends me={me} config={config} />;
    case 'g':
      return <GroupPage key={id} code={id} me={me} config={config} />;
    case 'packs':
      return <Packs me={me} packs={packs} problem={problem} onOpen={onOpen} />;
    case 'binder':
      return <Binder me={me} config={config} />;
    case 'gallery':
      return <Gallery />;
    case 'finders':
      return <Finders mine={me.page} />;
    case 'p':
      return <ProfilePage id={id} />;
    case 'card':
      return <CardPage id={Number(id)} />;
    case 'about':
      return <About config={config} />;
    case 'host':
      return <HostPage token={id} config={config} />;
    case 'desk':
      return <Desk config={config} />;
    default:
      return (
        <main className="page">
          <div className="empty">
            <h1>There’s nothing here</h1>
            <button type="button" className="button button-big" onClick={() => navigate('/')}>Today’s five</button>
          </div>
        </main>
      );
  }
}
