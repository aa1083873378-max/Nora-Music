import { createStore, get, promisifyRequest, update } from "idb-keyval";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Track } from "./recommendations";
import {
  chooseCovers,
  coverPixels,
  coverURL,
  measureCover,
  type Dimensions,
} from "./covers";

// Keep image bytes out of the account cache and its startup snapshot.
const store = createStore("nora-artwork", "images");
const maxBytes = 256 * 1024 * 1024;
type Entry = { key: string; size: number; bytes: number };
type Saved = { size: number; image: Blob };

type CoverIndex = Map<string, Dimensions>;
const sizeKey = "cover-dimensions";

// Select once before exposing the album buttons. A stalled image server or
// unavailable IndexedDB must never hold up a user's first interaction.
export function useAlbumWall(candidates: Track[]) {
  const [selection, setSelection] = useState<{
    input: Track[];
    albums: Track[];
  }>();
  const check =
    candidates.length >= 5 && candidates.some((t) => coverURL(t.pic));
  useEffect(() => {
    if (!check) return;
    const controller = new AbortController();
    const { signal } = controller;
    const path = (url: string) => new URL(url).pathname;
    const sizes: CoverIndex = new Map();
    const fresh: CoverIndex = new Map();
    function finish() {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(deadline);
      const albums = chooseCovers(candidates, (t) => {
        const url = coverURL(t.pic);
        return url ? sizes.get(path(url)) : undefined;
      });
      setSelection({ input: candidates, albums });
      if (!fresh.size) return;
      void update<CoverIndex>(
        sizeKey,
        (stored) => {
          const next = new Map(stored);
          for (const [key, size] of fresh) next.set(key, size);
          while (next.size > 512) next.delete(next.keys().next().value!);
          return next;
        },
        store,
      ).catch(() => {});
    }
    const deadline = window.setTimeout(finish, 300);
    async function select() {
      const cached = await get<CoverIndex>(sizeKey, store).catch(
        () => undefined,
      );
      if (signal.aborted) return;
      const sources = new Map<string, string>();
      for (const t of candidates) {
        const url = coverURL(t.pic);
        if (url) sources.set(path(url), url);
      }
      await Promise.all(
        [...sources].map(async ([key, url]) => {
          const hit = cached?.get(key);
          if (hit) sizes.set(key, hit);
          else if (navigator.onLine) {
            const size = await measureCover(url, signal).catch(() => undefined);
            if (!signal.aborted && size) {
              sizes.set(key, size);
              fresh.set(key, size);
            }
          }
        }),
      );
    }
    void select().then(finish, finish);
    return () => {
      controller.abort();
      clearTimeout(deadline);
    };
  }, [check, candidates]);
  if (!check) return candidates.slice(0, 5);
  return selection?.input === candidates ? selection.albums : [];
}

function save(key: string, size: number, image: Blob) {
  return store("readwrite", (db) => {
    const request = db.get("index");
    request.onsuccess = () => {
      const index: Entry[] = request.result ?? [];
      const previous = index.findIndex((entry) => entry.key === key);
      if (previous >= 0) {
        if (index[previous].size > size) return;
        index.splice(previous, 1);
      }
      index.push({ key, size, bytes: image.size });
      let bytes = index.reduce((sum, entry) => sum + entry.bytes, 0);
      while (bytes > maxBytes || index.length > 3000) {
        const oldest = index.shift()!;
        db.delete(oldest.key);
        bytes -= oldest.bytes;
      }
      db.put({ size, image }, key);
      db.put(index, "index");
    };
    return promisifyRequest(db.transaction);
  });
}

// Read only visible thumbnails, even in playlists with thousands of rows.
const pending = new WeakMap<HTMLImageElement, () => void>();
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      pending.get(target as HTMLImageElement)?.();
      pending.delete(target as HTMLImageElement);
    }
  },
  { rootMargin: "300px" },
);

const writing = new Set<string>();
function remember(img: HTMLImageElement, key: string, size: number) {
  const id = key + ":" + size;
  if (writing.has(id) || img.naturalWidth * img.naturalHeight > 4_000_000)
    return;
  // Use the already decoded CDN image. PNG keeps its pixels without a second
  // download or a lossy recompression, including on clients with img-only CSP.
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  try {
    ctx.drawImage(img, 0, 0);
    writing.add(id);
    canvas.toBlob(async (blob) => {
      try {
        if (blob) await save(key, size, blob);
      } catch {
        // A full or unavailable store must not interrupt playback.
      } finally {
        writing.delete(id);
      }
    });
  } catch {
    writing.delete(id);
  }
}

type Props = {
  src: string;
  alt?: string;
  className?: string;
  loading?: "lazy";
  wall?: "hero" | "tile";
  onReady?: () => void;
};

export const Artwork = memo(function Artwork({
  src: requested,
  loading,
  onReady,
  wall,
  ...props
}: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const [pixels, setPixels] = useState(0);
  useLayoutEffect(() => {
    if (!wall) return;
    const img = ref.current!;
    const measure = () => {
      const edge = coverPixels(
        img.clientWidth,
        devicePixelRatio,
        wall === "hero",
      );
      setPixels((previous) => Math.max(edge, previous));
    };
    measure();
    let timer: number;
    function resize() {
      clearTimeout(timer);
      timer = window.setTimeout(measure, 150);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(img);
    window.addEventListener("resize", resize);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [wall]);
  const src = wall
    ? requested.split("?")[0] + "?param=" + pixels + "y" + pixels
    : requested;
  const waiting = wall && !pixels;
  useEffect(() => {
    if (waiting) return;
    const img = ref.current!;
    let active = true;
    function settled() {
      if (active) onReady?.();
    }
    function decoded() {
      if (onReady) void img.decode().then(settled, settled);
    }
    function direct() {
      img.onload = decoded;
      img.onerror = settled;
      img.src = src;
    }
    const match =
      /^https:\/\/p\d+\.music\.126\.net(\/[^?]+)\?param=(\d+)y\d+$/.exec(src);
    if (!match) {
      direct();
      return () => {
        active = false;
        img.onload = img.onerror = null;
      };
    }
    const size = Number(match[2]);
    // The numbered CDN mirrors share paths. Keep thumbnails separate so a
    // small row never needs to decode a full album cover.
    const key = (size <= 150 ? "thumb:" : "cover:") + match[1];
    let url: string | undefined;
    const request = wall ? new AbortController() : undefined;

    function remote(fallback?: Blob) {
      // Keep the CDN's compressed bytes for the large wall, avoiding a
      // multi-megapixel canvas allocation and PNG encode on the UI thread.
      if (request) {
        void fetch(src, {
          signal: request.signal,
          credentials: "omit",
          priority: wall === "hero" ? "high" : "auto",
        })
          .then(async (response) => {
            if (!response.ok) throw Error("cover");
            const image = await response.blob();
            if (!active) return;
            local(image, false);
            img.onload = () => {
              if (image.size <= 8 * 1024 * 1024)
                void save(key, size, image).catch(() => {});
              decoded();
            };
            img.onerror = fallback ? () => local(fallback, false) : direct;
          })
          .catch(() => {
            if (!active) return;
            if (fallback) local(fallback, false);
            else direct();
          });
        return;
      }
      img.crossOrigin = "anonymous";
      img.onload = () => {
        remember(img, key, size);
        decoded();
      };
      img.onerror = () => {
        img.onload = img.onerror = null;
        img.removeAttribute("crossorigin");
        if (fallback) local(fallback, false);
        else if (navigator.onLine) direct();
        else settled();
      };
      img.src = src;
    }
    function local(blob: Blob, retry: boolean) {
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      img.onload = decoded;
      img.onerror = retry ? () => remote() : settled;
      img.src = url;
    }
    async function load() {
      let cached: Saved | undefined;
      try {
        cached = await get<Saved>(key, store);
      } catch {
        if (active) direct();
        return;
      }
      if (!active) return;
      if (!(cached?.image instanceof Blob)) remote();
      else if (cached.size >= size || !navigator.onLine)
        local(cached.image, true);
      else remote(cached.image);
    }
    if (loading === "lazy") {
      pending.set(img, load);
      observer.observe(img);
    } else void load();
    return () => {
      active = false;
      request?.abort();
      observer.unobserve(img);
      pending.delete(img);
      if (url) URL.revokeObjectURL(url);
      img.onload = img.onerror = null;
      img.removeAttribute("src");
      img.removeAttribute("crossorigin");
    };
  }, [src, loading, onReady, waiting, wall]);
  return (
    <img
      ref={ref}
      alt=""
      fetchPriority={wall === "hero" ? "high" : "auto"}
      {...props}
    />
  );
});
