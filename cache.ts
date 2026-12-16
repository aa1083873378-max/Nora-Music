import { createStore, get, keys, set, update } from "idb-keyval";
const store = createStore("nidal-v1", "music");
type Snapshot<T> = { saved: number; data: T };
export const playlistAge = 5 * 60_000;
export const lyricAge = 24 * 60 * 60_000;
export const clientId = crypto.randomUUID();

async function webCache<T>(request: object): Promise<T> {
  const res = await fetch("/api/cache", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Nora": "1",
      "X-Nora-Client": clientId,
    },
    body: JSON.stringify(request),
  });
  if (!res.ok) throw Error("Shared cache unavailable");
  return res.json();
}

async function shared<T>(
  key: string,
  op: string,
  data?: unknown,
  saved?: number,
): Promise<Snapshot<T> | null> {
  return webCache<Snapshot<T> | null>({
    key,
    op,
    data,
    saved,
    ackOnly: op === "write",
  });
}

// Import only the current account. Existing shared data wins over stale snapshots.
async function migrate(scope: string, active: () => boolean) {
  const marker = scope + ":shared-v2";
  try {
    if (await get(marker, store)) return;
    for (const key of await keys(store)) {
      if (!active()) return;
      if (
        typeof key !== "string" ||
        !key.startsWith(scope + ":") ||
        key.endsWith(":order")
      )
        continue;
      const old = await get<Snapshot<unknown>>(key, store);
      if (old?.saved) await shared(key, "import", old.data, old.saved);
    }
    if (active()) await set(marker, true, store);
  } catch {
    /* Retry on the next launch. */
  }
}

type CacheRow = Snapshot<unknown> & { key: string };
type CachedLibrary = Snapshot<{ id: number }[]> | null;
let memory = new Map<string, Snapshot<unknown> | null>();
let warming: Promise<void> | undefined;

async function preload(scope: string, target: typeof memory) {
  const prefix = scope + ":";
  const active = () => memory === target;
  await migrate(scope, active);
  if (!active()) return;
  const key = prefix + "library";
  const result = await webCache<{ entries: CacheRow[] } | CachedLibrary>({
    key,
    op: "read",
    preload: true,
  });
  if (result && "entries" in result) {
    for (const row of result.entries)
      if (row.key.startsWith(prefix)) target.set(row.key, row);
    for (const kind of ["library", "history", "quality"])
      if (!target.has(prefix + kind)) target.set(prefix + kind, null);
    return;
  }

  // Already-running services ignore preload and return just the library.
  // Read known local keys with bounded concurrency; never download missing lists.
  const [history, quality] = await Promise.all([
    shared<{ id: number }[]>(prefix + "history", "read"),
    shared<string>(prefix + "quality", "read"),
  ]);
  target.set(key, result);
  target.set(prefix + "history", history);
  target.set(prefix + "quality", quality);
  const work = [
    ...(result?.data ?? [])
      .slice(0, 60)
      .map((l) => prefix + "playlist:" + l.id),
    ...(history?.data ?? []).map((t) => prefix + "lyrics:" + t.id),
  ];
  async function worker() {
    while (active() && work.length) {
      const id = work.shift()!;
      const cached = await shared(id, "read");
      if (cached) target.set(id, cached);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}

export function startCache(scope: string) {
  const target = new Map<string, Snapshot<unknown> | null>();
  memory = target;
  // If storage stalls, keep completed reads and ignore late responses.
  let timer: number;
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(() => {
      if (memory === target) memory = new Map(target);
      resolve();
    }, 1800);
  });
  warming = Promise.race([
    preload(scope, target).catch(() => undefined),
    timeout,
  ]).finally(() => clearTimeout(timer));
  return () => {
    memory = new Map();
    warming = undefined;
    clearTimeout(timer);
  };
}

export function invalidateCache(key?: string) {
  if (key) memory.delete(key);
  else memory.clear();
}

export async function expirePlaylist(key: string) {
  invalidateCache(key);
  await shared(key, "expire").catch(() => undefined);
}

export async function readCache<T>(key: string) {
  await warming;
  const target = memory;
  if (memory.has(key)) {
    const value = memory.get(key) as Snapshot<T> | null;
    if (!/:(playlist|lyrics):/.test(key)) memory.delete(key);
    return value;
  }
  try {
    const cached = await shared<T>(key, "read");
    if (cached) {
      if (
        target === memory &&
        target.size < 64 &&
        /:(playlist|lyrics):/.test(key) &&
        !target.has(key)
      )
        target.set(key, cached);
      return cached;
    }
    if (await get(key.split(":")[0] + ":shared-v2", store)) return null;
    const old = await get<Snapshot<T>>(key, store);
    if (old) return await shared<T>(key, "import", old.data, old.saved);
  } catch {
    return get<Snapshot<T>>(key, store).catch(() => undefined);
  }
}
export async function saveCache<T>(key: string, data: T) {
  const current = memory;
  invalidateCache(key);
  try {
    await shared(key, "write", data);
  } catch {
    await set(key, { saved: Date.now(), data }, store).catch(() =>
      console.warn("无法保存本地音乐缓存"),
    );
  }
  if (current !== memory) return;
  const [scope, kind] = key.split(":");
  if (kind !== "playlist" && kind !== "lyrics") return;
  current.set(key, { saved: Date.now(), data });
  const limit = kind === "playlist" ? 60 : 200;
  const prefix = scope + ":" + kind + ":";
  const ids = [...current.keys()].filter((id) => id.startsWith(prefix));
  if (ids.length > limit) current.delete(ids[0]);
}
export function prepend<T extends { id: number }>(track: T, items: T[]) {
  return [track, ...items.filter((item) => item.id !== track.id)].slice(0, 100);
}
export async function recordPlay<T extends { id: number }>(
  scope: string,
  track: T,
) {
  const key = scope + ":history";
  invalidateCache(key);
  try {
    await shared(key, "play", track);
  } catch {
    await update<Snapshot<T[]>>(
      key,
      (old) => ({ saved: Date.now(), data: prepend(track, old?.data ?? []) }),
      store,
    ).catch(() => console.warn("无法保存最近播放"));
  }
}
