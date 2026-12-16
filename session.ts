import { createStore, get, set } from "idb-keyval";
import type { Track } from "./recommendations";

export type Resume = {
  queue: Track[];
  song?: Track;
  radio: boolean;
  original?: Track[];
  nextIds: number[];
  repeatOne: boolean;
  previous?: { tracks: Track[]; original?: Track[]; anchor: Track } | null;
};
const store = createStore("nora-playback", "queues");
export async function loadQueue(scope: string) {
  const saved = await get<Resume>(scope, store).catch(() => undefined);
  if (
    !saved ||
    !Array.isArray(saved.queue) ||
    !Array.isArray(saved.nextIds) ||
    (saved.queue.length && !saved.queue.some((t) => t.id === saved.song?.id))
  )
    return;
  let position = 0;
  try {
    const mark = JSON.parse(
      localStorage.getItem("nora.time:" + scope) || "null",
    );
    if (
      mark &&
      mark.id === saved.song?.id &&
      Number.isFinite(mark.time) &&
      mark.time > 0
    )
      position = mark.time;
  } catch {}
  return { ...saved, position };
}
export function saveQueue(scope: string, state: Resume) {
  // Track metadata only. Obtain a fresh stream once the user resumes.
  return set(scope, state, store).catch(() => console.warn("无法保存播放队列"));
}
export function savePosition(scope: string, id: number, time: number) {
  try {
    localStorage.setItem("nora.time:" + scope, JSON.stringify({ id, time }));
  } catch {}
}

export type Exclusions = {
  songs: Record<string, string>;
  artists: Record<string, string>;
};
export function exclusions(scope: string | null): Exclusions {
  try {
    const rules = JSON.parse(
      localStorage.getItem("nora.filter:" + scope) || "null",
    );
    if (rules?.songs && rules?.artists) return rules;
  } catch {}
  return { songs: {}, artists: {} };
}
export const artistTag = (t: Track) =>
  String(t.artists?.[0]?.id || "name:" + t.artist.split(" / ")[0]);
export function allowed(rules: Exclusions, t: Track) {
  return (
    !rules.songs[t.id] &&
    !rules.artists[artistTag(t)] &&
    !(t.artists ?? []).some((a) => rules.artists[a.id || "name:" + a.name])
  );
}
