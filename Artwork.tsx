import { createStore, get, promisifyRequest } from "idb-keyval";
import { memo, useEffect, useRef } from "react";

// Keep image bytes out of the account cache and its startup snapshot.
const store = createStore("nora-artwork", "images");
const maxBytes = 256 * 1024 * 1024;
type Entry = { key: string; size: number; bytes: number };
type Saved = { size: number; image: Blob };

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
  onReady?: () => void;
};

export const Artwork = memo(function Artwork({
  src,
  loading,
  onReady,
  ...props
}: Props) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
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

    function remote(fallback?: Blob) {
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
      observer.unobserve(img);
      pending.delete(img);
      if (url) URL.revokeObjectURL(url);
      img.onload = img.onerror = null;
      img.removeAttribute("src");
      img.removeAttribute("crossorigin");
    };
  }, [src, loading, onReady]);
  return <img ref={ref} alt="" {...props} />;
});
