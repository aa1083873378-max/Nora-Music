import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
  PictureInPicture2,
  Captions,
} from "lucide-react";
import type { Track } from "./recommendations";
import type { syncLyrics } from "./lyrics";
import { Artwork } from "./Artwork";

type Mode = "mini" | "lyrics";
type CompactWindow = { mode: Mode; win: Window };
type Props = {
  audio: HTMLAudioElement;
  track?: Track;
  playing: boolean;
  lines: ReturnType<typeof syncLyrics>;
  toggle: () => void;
  step: (dir: number) => void;
  cover: string;
  notify: (message: string) => void;
  translated: boolean;
};
export function Compact({
  audio,
  track,
  playing,
  lines,
  toggle,
  step,
  cover,
  notify,
  translated,
}: Props) {
  const [target, setTarget] = useState<CompactWindow>();
  const [line, setLine] = useState(-1);
  useEffect(() => {
    if (!target) return;
    const { win } = target;
    const release = () => setTarget(undefined);
    const close = () => win.close();
    win.addEventListener("pagehide", release);
    window.addEventListener("pagehide", close);
    function update() {
      const time = audio.currentTime * 1000;
      setLine(lines.findLastIndex((l) => l.at <= time));
    }
    audio.addEventListener("timeupdate", update);
    update();
    return () => {
      audio.removeEventListener("timeupdate", update);
      window.removeEventListener("pagehide", close);
      win.removeEventListener("pagehide", release);
    };
  }, [target, audio, lines]);
  async function open(mode: Mode) {
    if (target) {
      target.win.close();
      setTarget(undefined);
      if (target.mode === mode) return;
    }
    const width = mode === "mini" ? 410 : 720;
    const height = mode === "mini" ? 100 : 124;
    const pip = (
      window as Window & {
        documentPictureInPicture?: {
          requestWindow(options: {
            width: number;
            height: number;
          }): Promise<Window>;
        };
      }
    ).documentPictureInPicture;
    try {
      const win =
        !navigator.userAgent.includes("Electron/") && pip
          ? await pip.requestWindow({ width, height })
          : window.open(
              "about:blank",
              "nora-" + mode,
              "popup,width=" + width + ",height=" + height,
            );
      if (!win) throw Error();
      win.document.title =
        mode === "mini" ? "Nora · 迷你播放器" : "Nora · 桌面歌词";
      win.document.documentElement.lang = "zh-CN";
      win.document.body.className = "floating";
      for (const link of document.querySelectorAll<HTMLLinkElement>(
        'link[rel="stylesheet"]',
      )) {
        const css = win.document.createElement("link");
        css.rel = "stylesheet";
        css.href = link.href;
        win.document.head.appendChild(css);
      }
      setTarget({ mode, win });
    } catch {
      notify("无法打开小窗，请允许此站点弹出窗口");
    }
  }
  const current = lines[line];
  return (
    <>
      <button
        title="迷你播放器"
        aria-pressed={target?.mode === "mini"}
        onClick={() => open("mini")}
      >
        <PictureInPicture2 />
      </button>
      <button
        title="桌面歌词"
        aria-pressed={target?.mode === "lyrics"}
        onClick={() => open("lyrics")}
      >
        <Captions />
      </button>
      {target &&
        !target.win.closed &&
        createPortal(
          <div className={"compact " + target.mode}>
            {target.mode === "mini" ? (
              <>
                {track && <Artwork src={cover} />}
                <span>
                  <b>{track?.name || "Nora"}</b>
                  <small>{track?.artist || "未在播放"}</small>
                </span>
                <button title="上一首" onClick={() => step(-1)}>
                  <SkipBack fill="currentColor" />
                </button>
                <button title={playing ? "暂停" : "播放"} onClick={toggle}>
                  {playing ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </button>
                <button title="下一首" onClick={() => step(1)}>
                  <SkipForward fill="currentColor" />
                </button>
              </>
            ) : (
              <div>
                <b>{current?.text || track?.name || "Nora"}</b>
                <small>
                  {(translated && current?.trans) ||
                    lines[line + 1]?.text ||
                    track?.artist}
                </small>
              </div>
            )}
            <button
              className="dismiss"
              title="关闭"
              onClick={() => {
                target.win.close();
                setTarget(undefined);
              }}
            >
              <X />
            </button>
          </div>,
          target.win.document.body,
        )}
    </>
  );
}
