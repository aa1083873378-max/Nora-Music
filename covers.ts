import type { Track } from "./recommendations";

export type Dimensions = [number, number];

// NetEase's requested thumbnail size is only an upper bound. Inspect the
// original header, without downloading or decoding every full-size cover.
export function dimensions(data: Uint8Array): Dimensions | undefined {
  if (data.length < 24) return;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(0) === 0x89504e47)
    return [view.getUint32(16), view.getUint32(20)];
  if (view.getUint16(0) !== 0xffd8) return;
  for (let i = 2; i + 9 < data.length && data[i] === 255;) {
    const marker = data[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3)
      return [view.getUint16(i + 7), view.getUint16(i + 5)];
    const length = view.getUint16(i + 2);
    if (length < 2) return;
    i += 2 + length;
  }
}

export function coverURL(pic: string) {
  const src = pic.split("?")[0].replace(/^http:/, "https:");
  if (/^https:\/\/p\d+\.music\.126\.net\/[^#]+$/.test(src)) return src;
}

export async function measureCover(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    headers: { Range: "bytes=0-4095" },
    credentials: "omit",
    redirect: "error",
    signal,
  });
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    if (response.status !== 206) return;
    const head = new Uint8Array(4096);
    let offset = 0;
    while (offset < head.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value.subarray(0, head.length - offset);
      head.set(bytes, offset);
      offset += bytes.length;
      const size = dimensions(head.subarray(0, offset));
      if (size?.[0] && size[1]) return size;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

// Keep recommendations in their original order within each quality tier.
// The large slot benefits most from very high resolution. Other slots only
// need enough pixels for a sharp small cover. Never reorder playback.
export function chooseCovers(
  candidates: Track[],
  sizes: (t: Track) => Dimensions | undefined,
) {
  const entries = candidates.map((track) => {
    const size = sizes(track);
    const short = size && Math.min(...size);
    const square = size && short && short / Math.max(...size) >= 0.9;
    const score = short ? (square ? short : Math.min(short, 480)) : 560;
    return { track, score };
  });
  if (entries.length < 5) return candidates;
  const hero = entries.reduce((best, item) =>
    Math.min(item.score, 2000) > Math.min(best.score, 2000) ? item : best,
  );
  const rest = entries
    .filter((item) => item !== hero)
    .sort((a, b) => Math.min(b.score, 800) - Math.min(a.score, 800));
  return [hero, ...rest.slice(0, 4)].map(({ track }) => track);
}

export function coverPixels(width: number, scale: number, hero: boolean) {
  const target = width * scale;
  const sizes = hero ? [1280, 1600, 1920] : [512, 640, 800, 1024];
  return sizes.find((size) => size >= target * 1.2) ?? sizes[sizes.length - 1];
}
