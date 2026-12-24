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
  const opening = indexedDB.open('rares', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('world');
  return (await request(opening)).transaction('world', mode).objectStore('world');
}

export async function recall(): Promise<Saved | undefined> {
  try {
    return await request<Saved | undefined>((await shelf('readonly')).get('saved'));
  } catch {
    return undefined;
  }
}

export async function remember(saved: Saved): Promise<void> {
  try {
    await request((await shelf('readwrite')).put(saved, 'saved'));
  } catch {
    // It lasts until the tab closes, then.
  }
}
