import { useLayoutEffect, useState } from "react";
import { savePosition } from "./session";

const time = (t: number) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");

// Keep the media clock local: updating the seek bar should not render a library.
export function Progress({
  media,
  total,
  jump,
  start,
  scope,
  id,
}: {
  media: React.RefObject<HTMLAudioElement | null>;
  total: number;
  jump: (position: number) => void;
  start: number;
  scope: string | null;
  id?: number;
}) {
  const [position, seek] = useState(start);
  useLayoutEffect(() => {
    const a = media.current!;
    let last = -1;
    function update(event?: Event) {
      if (!a.hasAttribute("src")) return;
      const value = a.currentTime;
      seek(value);
      const tick = Math.floor(value / 5);
      if (scope && id && (tick !== last || event?.type !== "timeupdate")) {
        savePosition(scope, id, a.ended ? 0 : value);
        last = tick;
      }
    }
    const events = ["timeupdate", "pause", "seeked", "playing", "ended"];
    for (const event of events) a.addEventListener(event, update);
    window.addEventListener("pagehide", update);
    seek(start);
    update();
    return () => {
      for (const event of events) a.removeEventListener(event, update);
      window.removeEventListener("pagehide", update);
    };
  }, [media, scope, id, start]);
  return (
    <div className="progress">
      {time(position)}
      <input
        aria-label="播放进度"
        type="range"
        min={0}
        max={total || 1}
        style={
          {
            "--fill": Math.min(100, (position / (total || 1)) * 100) + "%",
          } as React.CSSProperties
        }
        aria-valuetext={time(position) + " / " + time(total)}
        step=".1"
        value={position}
        onChange={(e) => jump(+e.target.value)}
      />
      {time(total)}
    </div>
  );
}
