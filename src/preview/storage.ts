/** Keeps one player's copy of the world between visits. Everything still works where storage is blocked. */
export interface Saved {
  token: string | undefined;
  at: number;
  file: Uint8Array;
}

const request = <T>(asked: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });

async function shelf(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const opening = indexedDB.open('rares', 2);
  opening.onupgradeneeded = () => {
    // Worlds from before there were friends in them have no days for those to look back on.
    if (opening.result.objectStoreNames.contains('world')) opening.result.deleteObjectStore('world');
    opening.result.createObjectStore('world');
  };
  return (await request(opening)).transaction('world', mode).objectStore('world');
}

/** Now and then a browser never answers at all, and nobody should have to wait for that. */
const giveUp = () => new Promise<never>((_, fail) => setTimeout(fail, 4_000));
let usable = true;

export async function recall(): Promise<Saved | undefined> {
  if (!usable) return undefined;
  try {
    const asked = shelf('readonly').then((store) => request<Saved | undefined>(store.get('saved')));
    return await Promise.race([asked, giveUp()]);
  } catch {
    // There may be a binder in there that we can't see, so this visit must not write over it.
    usable = false;
    return undefined;
  }
}

export async function remember(saved: Saved): Promise<void> {
  if (!usable) return;
  try {
    await request((await shelf('readwrite')).put(saved, 'saved'));
  } catch {
    // It lasts until the tab closes, then.
  }
}
