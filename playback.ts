import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Track } from "./recommendations";

export type Preferences = {
  prefetch: boolean;
  fade: number;
  normalize: boolean;
};
export function loadPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem("nora.playback") || "{}");
    return {
      prefetch: value.prefetch !== false,
      fade: [2, 4, 6].includes(value.fade) ? value.fade : 0,
      normalize: !!value.normalize,
    };
  } catch {
    return { prefetch: true, fade: 0, normalize: false };
  }
}

type AudioSource = { url: string; gain?: number; trial: boolean };
export function gainFactor(gain?: number) {
  // Replay gain in dB. Leave headroom, never amplify above the volume control.
  return Number.isFinite(gain)
    ? Math.min(1, 10 ** (Math.max(-24, gain!) / 20))
    : 1;
}
function clear(player: HTMLAudioElement) {
  player.pause();
  player.removeAttribute("src");
  player.load();
}

// The attached element is always the active deck. Keep only a single short-lived
// standby in memory, so signed addresses never go into saved queues.
export function useDeck<S extends AudioSource>(prefs: Preferences) {
  const [player, select] = useState(() => new Audio());
  const host = useRef<HTMLDivElement>(null);
  const media = useMemo(() => ({ current: player }), [player]);
  const standby = useRef<{
    key: string;
    audio: HTMLAudioElement;
    source: S;
    until: number;
  } | null>(null);
  const fading = useRef<(() => void) | null>(null);
  const base = useRef(1);
  useLayoutEffect(() => {
    // Removing a playing media element from the document pauses it in Chromium.
    // Keep the outgoing element attached until its fade has completed.
    if (fading.current) host.current!.prepend(player);
    else host.current!.replaceChildren(player);
  }, [player]);

  function stopFade() {
    fading.current?.();
    fading.current = null;
  }
  function reset() {
    stopFade();
    clear(player);
    if (standby.current) clear(standby.current.audio);
    standby.current = null;
  }
  function gain(volume: number, source?: { gain?: number }) {
    return volume * (prefs.normalize ? gainFactor(source?.gain) : 1);
  }
  function volume(value: number, source?: { gain?: number }) {
    base.current = gain(value, source);
    if (!fading.current) player.volume = base.current;
  }
  function take(key: string, seconds: number, level: number) {
    stopFade();
    const cached = standby.current;
    standby.current = null;
    if (
      !cached ||
      cached.key !== key ||
      cached.until < Date.now() ||
      cached.audio.error
    ) {
      if (cached) clear(cached.audio);
      clear(player);
      return;
    }
    const next = cached.audio;
    select(next);
    base.current = gain(level, cached.source);
    if (!seconds || player.paused || player.ended || next.readyState < 2) {
      clear(player);
      next.volume = base.current;
    } else {
      const initial = player.volume;
      next.volume = 0;
      // A timer also advances when the desktop window is minimized.
      const finish = () => {
        clearInterval(timer);
        next.removeEventListener("pause", finish);
        next.removeEventListener("seeking", finish);
        clear(player);
        player.remove();
        next.volume = base.current;
        fading.current = null;
      };
      const timer = setInterval(() => {
        const f = Math.min(1, next.currentTime / seconds);
        player.volume = base.current === 0 ? 0 : initial * (1 - f);
        next.volume = base.current * f;
        if (f >= 1 || next.error || player.ended) finish();
      }, 25);
      next.addEventListener("pause", finish);
      next.addEventListener("seeking", finish);
      fading.current = finish;
    }
    return cached;
  }
  useEffect(
    () => () => {
      stopFade();
      if (standby.current) clear(standby.current.audio);
    },
    [],
  );
  return { media, host, standby, reset, take, volume, stopFade };
}

export function useStandby<S extends AudioSource>(
  deck: ReturnType<typeof useDeck<S>>,
  key: string | undefined,
  prefs: Preferences,
  fetchSource: () => Promise<S>,
  transition: (seconds: number) => void,
) {
  const current = useRef({ fetchSource, transition });
  useLayoutEffect(() => {
    current.current = { fetchSource, transition };
  });
  const audio = deck.media.current;
  const standby = deck.standby;
  useEffect(() => {
    if (!key || !prefs.prefetch) return;
    let live = true,
      requested = false,
      transitioning = false;
    function prepare() {
      const left = audio.duration - audio.currentTime;
      if (
        !live ||
        audio.paused ||
        audio.seeking ||
        !Number.isFinite(left) ||
        left <= 0 ||
        left > 22
      )
        return;
      if (standby.current && standby.current.until < Date.now()) {
        clear(standby.current.audio);
        standby.current = null;
        requested = false;
      }
      if (!requested) {
        requested = true;
        void current.current
          .fetchSource()
          .then((source) => {
            if (!live || source.trial || !source.url) return;
            const next = new Audio();
            next.preload = "auto";
            next.src = source.url;
            standby.current = {
              key: key!,
              audio: next,
              source,
              until: Date.now() + 90000,
            };
          })
          .catch(() => {});
      }
      if (
        !transitioning &&
        prefs.fade &&
        left <= prefs.fade &&
        audio.currentTime > prefs.fade &&
        standby.current?.key === key &&
        standby.current!.audio.readyState >= 3
      ) {
        transitioning = true;
        current.current.transition(left);
      }
    }
    audio.addEventListener("timeupdate", prepare);
    prepare();
    return () => {
      live = false;
      audio.removeEventListener("timeupdate", prepare);
      if (standby.current?.key === key) {
        clear(standby.current.audio);
        standby.current = null;
      }
    };
  }, [audio, key, prefs.prefetch, prefs.fade, standby]);
}

export function useMediaKeys(
  track: Track | undefined,
  playing: boolean,
  actions: {
    play: () => void;
    pause: () => void;
    previoustrack: () => void;
    nexttrack: () => void;
    seek: (s: number) => void;
  },
) {
  const handlers = useRef(actions);
  useLayoutEffect(() => {
    handlers.current = actions;
  });
  useEffect(() => {
    if (!navigator.mediaSession) return;
    navigator.mediaSession.metadata = track
      ? new MediaMetadata({
          title: track.name,
          artist: track.artist,
          album: track.album,
          artwork: /^https?:/.test(track.pic)
            ? [{ src: track.pic.replace("http:", "https:") + "?param=512y512" }]
            : [],
        })
      : null;
  }, [track]);
  useEffect(() => {
    if (navigator.mediaSession)
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }, [playing]);
  useEffect(() => {
    if (!navigator.mediaSession) return;
    for (const action of [
      "play",
      "pause",
      "previoustrack",
      "nexttrack",
      "seekto",
    ] as const) {
      try {
        navigator.mediaSession.setActionHandler(action, (event) => {
          if (action === "seekto") {
            if (event.seekTime != null) handlers.current.seek(event.seekTime);
          } else handlers.current[action]();
        });
      } catch {}
    }
  }, []);
}
