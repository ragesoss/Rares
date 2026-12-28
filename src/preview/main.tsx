import '@fontsource/shrikhand/latin-400.css';
import '@fontsource/shrikhand/latin-ext-400.css';
import '@fontsource-variable/archivo/wdth.css';
import '../web/styles/base.css';
import '../web/styles/cards.css';
import '../web/styles/play.css';
import '../web/styles/pages.css';
import '../web/styles/round.css';
import '../web/styles/friends.css';
import '../web/styles/desk.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createApp } from '../server/app.ts';
import type { Context } from '../server/context.ts';
import { createCrowd } from '../server/crowd.ts';
import type { Db } from '../server/db.ts';
import { dayOf } from '../shared/rules.ts';
import { App, Notice } from '../web/App.tsx';
import { setTransport } from '../web/api.ts';
import { useHashes } from '../web/router.ts';
import { createFriends } from './friends.ts';
import { loadSqlite, openInBrowser } from './sqlite.ts';
import { recall, remember } from './storage.ts';
import { CROWD_SIZE, type PreviewCard, type Snapshot, catchUp, clearOut, passTime, restore, tastes, topUp } from './world.ts';

type Taste = Pick<PreviewCard, 'id' | 'appeal' | 'suit'>;

/** The real server, minus the network. */
async function openServer() {
  const [sqlite, saved, world] = await Promise.all([
    loadSqlite(),
    recall(),
    fetch('./world.json').then((response) => response.json() as Promise<{ snapshot: Snapshot; tastes: Taste[] }>),
  ]);
  let clock: number | null = null;
  const contextFor = (db: Db): Context => ({
    db,
    now: () => clock ?? Date.now(),
    random: Math.random,
    demo: true,
    image: ({ id }) => ({ thumb: null, original: `./img/${id}.jpg` }),
  });

  let token = saved?.token;
  let db: ReturnType<typeof openInBrowser>;
  try {
    if (!saved) throw new Error('First visit');
    db = openInBrowser(sqlite, saved.file);
    topUp(db, world.snapshot);
  } catch {
    token = undefined;
    db = openInBrowser(sqlite);
    restore(db, world.snapshot, dayOf(Date.now()));
  }
  const ctx = contextFor(db);
  const taste = tastes(world.tastes);
  const crowd = createCrowd(ctx, CROWD_SIZE, taste);
  const friends = createFriends(ctx, taste.appeal);
  if (token) {
    catchUp(ctx, crowd, friends, saved!.at, (time) => (clock = time));
    clearOut(ctx, world.snapshot);
  }

  const app = createApp({
    ctx,
    publicUrl: null,
    welcome: friends.welcome,
    sessions: { read: () => token, write: (_, next) => (token = next), clear: () => (token = undefined) },
  });
  let saving: ReturnType<typeof setTimeout> | undefined;
  let savedAt = saved?.at ?? 0;
  const save = () => {
    clearTimeout(saving);
    saving = setTimeout(() => void remember({ token, at: (savedAt = Date.now()), file: db.save() }), 400);
  };
  // Every tab has a world of its own, so pick up what another one has saved since, or this one would write over it.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && ((await recall())?.at ?? 0) > savedAt) location.reload();
  });
  // The others keep playing while somebody is looking.
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    passTime(ctx, crowd, 1);
    friends.visit();
  }, 15_000);
  return {
    async handle(request: Request, changes: boolean): Promise<Response> {
      const response = await app.fetch(request);
      if (changes) {
        setTimeout(() => passTime(ctx, crowd, 3), 60);
        save();
      }
      return response;
    },
  };
}

let opening: ReturnType<typeof openServer> | null = null;
/** Once it's open it stays open. If something didn't load, whoever asks next gets another try. */
const server = () => (opening ??= openServer().catch((error: unknown) => {
  opening = null;
  throw error;
}));
useHashes();
setTransport(async (path, init) => (await server()).handle(new Request(new URL(path, 'http://rare-commons.local'), init), init.method !== 'GET'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App notice={<Notice>A preview: everyone else here is simulated.</Notice>} />
  </StrictMode>,
);
