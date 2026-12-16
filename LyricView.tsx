import { useLayoutEffect, useRef, useState, memo } from "react";
import type { syncLyrics } from "./lyrics";

type Lines = ReturnType<typeof syncLyrics>;
export const followDelay = 3000;
type Props = {
  lines: Lines;
  media: React.RefObject<HTMLAudioElement | null>;
  zh: boolean;
  rom: boolean;
  jump: (seconds: number) => void;
  onBrowse: () => void;
  language: (s: string) => string | undefined;
};

// Find the last timestamp reached, including after a backward seek.
function atTime(items: { at: number }[], ms: number) {
  let low = 0,
    high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (items[mid].at <= ms) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function useLyricClock(lines: Lines, media: Props["media"]) {
  const [line, setLine] = useState(-1);
  useLayoutEffect(() => {
    const audio = media.current!;
    let frame = 0,
      previousLine = -2;
    function tick() {
      const next = atTime(lines, audio.currentTime * 1000);
      if (next !== previousLine) {
        previousLine = next;
        setLine(next);
      }
      if (!audio.paused && !audio.ended) frame = requestAnimationFrame(tick);
    }
    function restart() {
      cancelAnimationFrame(frame);
      tick();
    }
    const events = [
      "playing",
      "pause",
      "seeked",
      "seeking",
      "ended",
      "emptied",
    ];
    events.forEach((event) => audio.addEventListener(event, restart));
    restart();
    return () => {
      cancelAnimationFrame(frame);
      events.forEach((event) => audio.removeEventListener(event, restart));
    };
  }, [media, lines]);
  return line;
}

export const LyricView = memo(function LyricView({
  lines,
  media,
  zh,
  rom,
  jump,
  onBrowse,
  language,
}: Props) {
  const line = useLyricClock(lines, media);
  const viewport = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | null>(null);
  const lastLine = useRef(-1);
  const browsing = useRef(false);
  const autoTop = useRef(0);
  const resumeTimer = useRef<number | undefined>(undefined);
  const recenter = useRef<() => void>(() => {});

  function follow() {
    clearTimeout(resumeTimer.current);
    browsing.current = false;
    recenter.current();
  }

  useLayoutEffect(() => {
    const box = viewport.current!,
      strip = track.current!,
      audio = media.current!;
    let touching = false;
    function browse() {
      onBrowse();
      browsing.current = true;
      clearTimeout(resumeTimer.current);
      // Transfer an unfinished slide into the native scroll position.
      if (motion.current?.playState === "running") {
        const before = strip.getBoundingClientRect().top;
        motion.current.cancel();
        box.scrollTop += strip.getBoundingClientRect().top - before;
      }
      if (!touching && !audio.paused) {
        resumeTimer.current = window.setTimeout(follow, followDelay);
      }
    }
    function scroll() {
      // Programmatic centering also emits scroll events. Only extend the
      // idle timeout for actual user movement, including inertial scrolling.
      if (browsing.current || Math.abs(box.scrollTop - autoTop.current) > 0.5)
        browse();
    }
    function touch(event: TouchEvent) {
      touching = event.touches.length > 0;
      browse();
    }
    function playbackChanged() {
      if (browsing.current) browse();
    }
    box.addEventListener("wheel", browse, { passive: true });
    box.addEventListener("scroll", scroll);
    const touches = ["touchstart", "touchend", "touchcancel"] as const;
    touches.forEach((name) =>
      box.addEventListener(name, touch, { passive: true }),
    );
    audio.addEventListener("playing", playbackChanged);
    audio.addEventListener("pause", playbackChanged);
    return () => {
      clearTimeout(resumeTimer.current);
      box.removeEventListener("wheel", browse);
      box.removeEventListener("scroll", scroll);
      touches.forEach((name) => box.removeEventListener(name, touch));
      audio.removeEventListener("playing", playbackChanged);
      audio.removeEventListener("pause", playbackChanged);
    };
  }, [media, onBrowse]);

  useLayoutEffect(() => {
    const box = viewport.current!,
      strip = track.current!;
    const row = strip.children[Math.max(0, line)] as HTMLElement;
    if (!row) return;
    function center(animate: boolean, returning = false) {
      if (browsing.current) return;
      // Preserve the visible position of an interrupted transition.
      const before = strip.getBoundingClientRect().top;
      const continuing = motion.current?.playState === "running";
      motion.current?.cancel();
      box.scrollTop =
        strip.offsetTop +
        row.offsetTop +
        (row.offsetHeight - box.clientHeight) / 2;
      autoTop.current = box.scrollTop;
      const delta = before - strip.getBoundingClientRect().top;
      if (
        !animate ||
        Math.abs(delta) < 1 ||
        (!returning && !continuing && Math.abs(delta) > box.clientHeight) ||
        matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        return;
      const gap =
        line < 0
          ? 0
          : (lines[line + 1]?.at - lines[line].at) /
            media.current!.playbackRate;
      const duration = Math.min(680, Math.max(180, (gap || 900) * 0.82));
      motion.current = strip.animate(
        [
          { transform: "translateY(" + delta + "px)" },
          { transform: "translateY(0)" },
        ],
        { duration, easing: "cubic-bezier(.32,0,.18,1)" },
      );
    }
    recenter.current = () => center(true, true);
    center(lastLine.current >= 0 && line >= 0);
    lastLine.current = line;
    // Font loading, wrapping and translation toggles can change row heights.
    let height = strip.offsetHeight,
      width = box.clientWidth,
      viewHeight = box.clientHeight;
    const observer = new ResizeObserver(() => {
      if (
        height === strip.offsetHeight &&
        width === box.clientWidth &&
        viewHeight === box.clientHeight
      )
        return;
      height = strip.offsetHeight;
      width = box.clientWidth;
      viewHeight = box.clientHeight;
      center(false);
    });
    observer.observe(strip);
    observer.observe(box);
    return () => observer.disconnect();
  }, [line, lines, zh, rom, media]);
  return (
    <div ref={viewport} className="lyrics">
      <div className="lyric-track" ref={track}>
        {lines.map((l, i) => (
          <button
            key={i}
            lang={language(l.text)}
            className={i === line ? "active" : ""}
            onClick={() => {
              clearTimeout(resumeTimer.current);
              browsing.current = false;
              autoTop.current = viewport.current!.scrollTop;
              jump(l.at / 1000);
              if (i === line) follow();
            }}
          >
            {l.text}
            {rom && l.roma && <small lang="ja-Latn">{l.roma}</small>}
            {zh && l.trans && <small lang="zh-CN">{l.trans}</small>}
          </button>
        ))}
      </div>
    </div>
  );
});
