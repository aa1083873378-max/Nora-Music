import {
  readCache,
  clientId,
  startCache,
  invalidateCache,
  expirePlaylist,
  saveCache,
  recordPlay,
  prepend,
  playlistAge,
  lyricAge,
} from "./cache";
import { followDelay, LyricView } from "./LyricView";
import { Artwork, useAlbumWall } from "./Artwork";
import { SearchBox } from "./SearchBox";
import { Popup } from "./Popup";
import { Discovery } from "./Discovery";
import { Compact } from "./Compact";
import { Progress } from "./Progress";
import { loadPreferences, useDeck, useMediaKeys, useStandby } from "./playback";
import {
  allowed,
  artistTag,
  exclusions,
  loadQueue,
  saveQueue,
  savePosition,
  type Exclusions,
} from "./session";
import {
  extendQueue,
  homePicks,
  recommend,
  shuffleTracks,
  similarCache,
  starterQueue,
  type Artist,
  type Track,
} from "./recommendations";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useCallback,
} from "react";
import { createRoot } from "react-dom/client";
import {
  House,
  Compass,
  Heart,
  ListPlus,
  Plus,
  Trash2,
  GripVertical,
  Ban,
  ThumbsDown,
  SlidersHorizontal,
  Library,
  History,
  PanelLeft,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  UserRound,
  Settings2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ListMusic,
  ListStart,
  Volume2,
  VolumeX,
  X,
  Repeat,
  Repeat1,
  Shuffle,
  Sparkles,
  AudioLines,
  Disc3,
  Check,
  Maximize2,
  LogOut,
  RefreshCw,
  Languages,
} from "lucide-react";
import { syncLyrics } from "./lyrics";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/noto-sans-sc/index.css";
import "@fontsource-variable/noto-sans-jp/index.css";
import "./style.css";
import "./features.css";

declare global {
  interface Window {
    openNoraUpdates?: () => void;
  }
}

const overlay = (
  navigator as Navigator & {
    windowControlsOverlay?: { visible: boolean };
  }
).windowControlsOverlay?.visible;

// Kana identify Japanese text even when the line also contains shared Han glyphs.
function language(text: string) {
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
    ? "ja"
    : undefined;
}
type Release = { id: number; name: string; pic: string; date?: number };
type MusicPage = Release & {
  description?: string;
  count?: number;
  albumCount?: number;
  albums?: Release[];
  artists?: Artist[];
  tracks: Track[];
};
type MusicView = {
  kind: "artist" | "album" | "artist-songs";
  returnTab?: "lyrics" | "recommendations";
  target: Artist;
  songId?: number;
  data?: MusicPage;
  error?: string;
  nextOffset?: number;
  scroll: number;
};
function homeAlbums(personal: Track[], featured: Track[]) {
  const albums: Track[] = [];
  for (const group of [personal, featured]) {
    for (const track of group) {
      if (!track.album || !track.pic) continue;
      // Older history entries have artwork and a name but no album ID.
      const duplicate = albums.some((other) =>
        track.albumId && other.albumId
          ? track.albumId === other.albumId
          : track.album === other.album && track.pic === other.pic,
      );
      if (!duplicate) albums.push(track);
      if (albums.length === 8) break;
    }
    if (albums.length >= 5) break;
  }
  return albums;
}
type List = {
  owned?: boolean;
  favorites?: boolean;
  id: number;
  name: string;
  pic: string;
  by: string;
  count: number;
};
type Playlist = { list: List; tracks: Track[] };
type User = { name: string; id: number; vip: number };
type Source = {
  gain?: number;
  br: number;
  level: string;
  format: string;
  sampleRate?: number;
  bitDepth?: number;
  trial: boolean;
  fallback: boolean;
};
type Stream = Source & { url: string; probe?: string };

async function inspectSource({
  url,
  probe,
  ...metadata
}: Stream): Promise<Source> {
  if (!probe) return metadata;
  const info = await api<{ bitDepth: number; sampleRate: number } | null>(
    "audio-info",
    { probe },
  ).catch(() => null);
  return { ...metadata, ...info };
}
function sourceFile(source: Source) {
  return {
    format: source.format?.toUpperCase() || "",
    bitrate: source.br > 0 ? Math.round(source.br / 1000) + " kbps" : "",
  };
}
function sourceLabel(source: Source, display: "badge" | "details" = "badge") {
  const { format, bitrate } = sourceFile(source);
  const rate = source.sampleRate ? source.sampleRate / 1000 + " kHz" : "";
  const bits = source.bitDepth ? source.bitDepth + "-bit" : "";
  const resolution = [bits, rate].filter(Boolean).join(" / ");
  if (display === "details")
    return [format, resolution, bitrate].filter(Boolean).join(" · ");
  if (bits) return resolution;
  return [format, format === "FLAC" && rate ? rate : bitrate]
    .filter(Boolean)
    .join(" · ");
}
const levels: Record<string, string> = {
  standard: "标准",
  exhigh: "极高",
  lossless: "无损",
  hires: "Hi-Res",
};
async function api<T>(action: string, params: object = {}): Promise<T> {
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "X-Nora": "1",
      "X-Nora-Client": clientId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });
  if (!res.headers.get("content-type")?.includes("json"))
    throw Error("本地服务不可用");
  const body = await res.json();
  if (!res.ok) throw Error(body.error);
  return body;
}
async function suggest(q: string) {
  const result = await api<{ suggestions: string[] } | Track[]>("search", {
    q,
    suggest: true,
  });
  if (!Array.isArray(result)) return result.suggestions;

  // Already-running Nora services ignore the flag and return ordinary tracks.
  const term = q.toLowerCase();
  const names = new Map<string, string>();
  const artists = result.flatMap((t) => t.artist.split(" / "));
  for (const name of [...artists, ...result.map((t) => t.name)]) {
    const key = name.toLowerCase();
    if (key !== term && key.includes(term) && !names.has(key))
      names.set(key, name);
  }
  const matches = [...names.keys()].sort(
    (a, b) => a.indexOf(term) - b.indexOf(term),
  );
  if (matches.length) return matches.slice(0, 6).map((key) => names.get(key)!);
  return [...new Set(result.map((t) => t.name + " " + t.artist))].slice(0, 6);
}
const picture = (item?: { pic: string }, size = 500) =>
  item?.pic?.split("?")[0].replace("http:", "https:") +
  "?param=" +
  size +
  "y" +
  size;
const time = (t: number) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");

async function fetchSimilar(id: number) {
  const tracks = await api<Track[]>("similar", { id });
  return Array.isArray(tracks) ? tracks : [];
}

async function explore(seed: Track, batch: number, limit: number) {
  const tracks = await api<Track[]>("explore", {
    title: seed.name,
    artist: seed.artists?.[0]?.name || seed.artist.split(" / ")[0],
    batch,
    limit,
  });
  return Array.isArray(tracks) ? tracks : [];
}

// Keep the actual thumbnails mounted while the rest of the batch arrives.
function useCoverBatch(count: number, fetching: boolean) {
  const [loaded, setLoaded] = useState(0);
  const onReady = useCallback(() => setLoaded((n) => n + 1), []);
  const waiting = !fetching && loaded < count;
  useEffect(() => {
    if (!waiting) return;
    // One slow CDN response shouldn't block an otherwise playable list.
    const timer = window.setTimeout(() => setLoaded(count), 1500);
    return () => clearTimeout(timer);
  }, [waiting, count]);
  return { loading: fetching || waiting, onReady, reset: () => setLoaded(0) };
}

function LoadingWave({
  loading,
  label = "正在加载推荐歌曲",
}: {
  loading: boolean;
  label?: string;
}) {
  return (
    <div
      className="rec-loading"
      role="status"
      aria-label={label}
      aria-hidden={!loading}
    >
      <div className="loading-wave" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}

// Reserve the full scroll range, but only mount nearby rows. Moving the
// window in blocks keeps ordinary wheel ticks out of React.
const playlistRowHeight = 64;
const blockSize = 12;
function PlaylistRows({
  count,
  children,
}: {
  count: number;
  children: (start: number, end: number) => React.ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState(() => ({
    start: 0,
    end: Math.ceil(window.innerHeight / playlistRowHeight) + blockSize,
  }));
  useLayoutEffect(() => {
    const rows = host.current!;
    const viewport = rows.closest<HTMLElement>(
      ".queue-list, .desktop .page-body, main",
    )!;
    const block = blockSize * playlistRowHeight;
    function update() {
      const top = viewport.classList.contains("queue-list")
        ? viewport.scrollTop
        : viewport.getBoundingClientRect().top -
          rows.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(top / block) - 1) * blockSize;
      const end =
        Math.max(1, Math.ceil((top + viewport.clientHeight) / block) + 1) *
        blockSize;
      setRange((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(rows.parentElement!);
    viewport.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  const end = Math.min(count, range.end);
  const start = Math.min(range.start, end);
  return (
    <div
      ref={host}
      className="playlist-rows"
      role="list"
      style={
        {
          paddingTop: start * playlistRowHeight,
          paddingBottom: (count - end) * playlistRowHeight,
          "--row-height": playlistRowHeight + "px",
        } as React.CSSProperties
      }
    >
      {children(start, end)}
    </div>
  );
}

function PlaylistTransition({
  waiting,
  count,
  children,
}: {
  waiting: boolean;
  count: number;
  children: (onReady: () => void, preview: number) => React.ReactNode;
}) {
  // Only the cover and first screen join the reveal. The rest stay lazy.
  const [preview] = useState(() =>
    Math.max(4, Math.ceil((window.innerHeight - 340) / playlistRowHeight)),
  );
  const needed = Math.min(count, preview) + 1;
  const decoded = useRef(0);
  const [ready, setReady] = useState(false);
  const [waveUntil, setWaveUntil] = useState(0);
  const onReady = useCallback(() => {
    if (++decoded.current === needed) setReady(true);
  }, [needed]);
  useEffect(() => {
    if (waiting || ready) return;
    const timer = window.setTimeout(() => setReady(true), 360);
    return () => clearTimeout(timer);
  }, [waiting, ready]);
  // Skip the wave for fast cache hits. Once visible, let it finish fading in.
  useEffect(() => {
    if (!ready) {
      if (waveUntil) return;
      const timer = window.setTimeout(
        () => setWaveUntil(performance.now() + 200),
        160,
      );
      return () => clearTimeout(timer);
    }
    if (!waveUntil) return;
    const delay = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : waveUntil - performance.now();
    const timer = window.setTimeout(() => setWaveUntil(0), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [ready, waveUntil]);
  const content = useMemo(
    () => !waiting && children(onReady, preview),
    [waiting, children, onReady, preview],
  );
  const loading = !ready || !!waveUntil;
  return (
    <div className="playlist-view" aria-busy={loading}>
      <LoadingWave loading={!!waveUntil} label="正在加载歌单" />
      <div className="rec-content" inert={loading}>
        {content}
      </div>
    </div>
  );
}

function HomeSingles({
  tracks,
  fetching,
  rows,
}: {
  tracks: Track[];
  fetching: boolean;
  rows: (items: Track[], onReady: () => void) => React.ReactNode;
}) {
  const { loading, onReady } = useCoverBatch(tracks.length, fetching);
  return (
    <div className="home-singles" aria-busy={loading}>
      <LoadingWave loading={loading} />
      <div className="rec-content" inert={loading}>
        {tracks.length ? rows(tracks, onReady) : <small>暂无推荐单曲</small>}
      </div>
    </div>
  );
}

function Recommendations({
  active,
  visible,
  current,
  history,
  similar,
  nextId,
  byline,
  playNow,
  playNext,
  message,
  menu,
  rules,
}: {
  menu: (event: React.MouseEvent<HTMLDivElement>, t: Track) => void;
  rules: Exclusions;
  active: boolean;
  visible: boolean;
  current: Track;
  history: Track[];
  similar: ReturnType<typeof similarCache>;
  nextId?: number;
  byline: (track: Track) => React.ReactNode;
  playNow: (track: Track) => void;
  playNext: (track: Track) => void;
  message: (text: string) => void;
}) {
  // This component is keyed by account and track. Keep the visible order and
  // scroll position when returning from lyrics, even if history has changed.
  const [items, setItems] = useState<Track[]>([]);
  const [batch, setBatch] = useState(0);
  const [fetching, setFetching] = useState(true);
  const [status, setStatus] = useState("");
  const request = useRef<AbortController | null>(null);
  const earlier = useRef<Track[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const returnPosition = useRef<number | null>(null);
  useLayoutEffect(() => {
    // The cover transition can finish and hide the player while the artist
    // page is open. Restore the list before the first frame on the way back.
    if (visible && returnPosition.current !== null && listRef.current) {
      listRef.current.scrollTop = returnPosition.current;
      returnPosition.current = null;
    }
  }, [visible]);
  const { loading, onReady, reset } = useCoverBatch(items.length, fetching);

  async function load() {
    const controller = new AbortController();
    request.current = controller;
    setFetching(true);
    setStatus("");
    try {
      // Start decoding the first matches early, without revealing a partial list.
      const accept = (t: Track) => allowed(rules, t);
      const tracks = (
        await recommend(
          current,
          history,
          similar,
          async (id) => (await api<MusicPage>("artist-songs", { id })).tracks,
          batch,
          items,
          (items) => setItems(items.filter(accept)),
          controller.signal,
          explore,
          earlier.current,
        )
      ).filter(accept);
      if (controller.signal.aborted) return;
      if (tracks.length) {
        earlier.current = [...items, ...earlier.current].slice(0, 60);
        if (batch) reset();
        setItems(tracks);
        setBatch(batch + 1);
      } else if (items.length) message("暂无更多推荐");
      else setStatus("暂无相似歌曲");
    } catch {
      if (controller.signal.aborted) return;
      if (items.length) message("推荐暂时无法加载");
      else setStatus("推荐暂时无法加载");
    } finally {
      if (!controller.signal.aborted) setFetching(false);
    }
  }
  useEffect(() => {
    if (active && !request.current) void load();
  }, [active]);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );
  return (
    <div className="recommendations" inert={!active} aria-busy={loading}>
      <button className="recs-refresh" disabled={loading} onClick={load}>
        <RefreshCw />
        换一批
      </button>
      <LoadingWave loading={loading} />
      {items.length > 0 && (
        <div
          className="recs-list rec-content"
          ref={listRef}
          onClickCapture={(event) => {
            if ((event.target as Element).closest(".artist-link"))
              returnPosition.current = event.currentTarget.scrollTop;
          }}
          key={Math.max(1, batch)}
          aria-label="推荐歌曲"
          inert={loading}
        >
          {items.map((t) => (
            <div
              className="rec-song"
              key={t.id}
              onContextMenu={(e) => menu(e, t)}
            >
              <div className="rec-play">
                <button
                  className="track-hit"
                  aria-label={"播放 " + t.name}
                  onClick={() => playNow(t)}
                />
                <Artwork src={picture(t, 128)} onReady={onReady} />
                <span>
                  <b lang={language(t.name)}>{t.name}</b>
                  <small>{byline(t)}</small>
                </span>
                <span className="rec-time">{time(t.dt / 1000)}</span>
              </div>
              <button
                className="rec-next"
                aria-label={"下一首播放 " + t.name}
                onClick={() => playNext(t)}
              >
                <ListStart />
                {nextId === t.id ? "已设为下一首" : "下一首播放"}
              </button>
            </div>
          ))}
        </div>
      )}
      {status && (
        <div className="recs-status" role="status">
          {status}
          <button onClick={load}>重试</button>
        </div>
      )}
    </div>
  );
}

function Login({
  open,
  close,
  done,
}: {
  open: boolean;
  close: () => void;
  done: (u: User, remembered: boolean) => void;
}) {
  const [img, setImg] = useState(""),
    [msg, setMsg] = useState(""),
    [version, reload] = useState(0),
    [expired, expire] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true,
      timer: number;
    async function start() {
      setImg("");
      expire(false);
      setMsg("正在获取二维码…");
      try {
        const q = await api<{ img: string; token: string }>("qr");
        if (!live) return;
        setImg(q.img);
        setMsg("请用网易云音乐 App 扫码");
        async function check() {
          try {
            const result = await api<{
              code: number;
              profile: User;
              remembered: boolean;
            }>("check", { token: q.token });
            if (!live) return;
            if (result.code === 803 && result.profile)
              return done(result.profile, result.remembered);
            if (result.code === 802) setMsg("已扫码，请在手机上确认");
            else if (result.code !== 801) throw Error();
            timer = window.setTimeout(check, 2000);
          } catch {
            if (live) {
              expire(true);
              setMsg("二维码失效或连接中断");
            }
          }
        }
        timer = window.setTimeout(check, 1800);
      } catch {
        if (live) {
          expire(true);
          setMsg("获取二维码失败");
        }
      }
    }
    start();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, version]);
  return (
    <Popup open={open} className="shade login" onClick={close}>
      <section className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={close}>
          <X />
        </button>
        <h2>登录网易云音乐</h2>
        <div className="qr">
          {expired ? (
            <button onClick={() => reload(version + 1)}>
              <RefreshCw />
              重新获取
            </button>
          ) : (
            img && <img src={img} />
          )}
        </div>
        <p>{msg}</p>
        <small>将在本机记住登录，退出登录时清除</small>
      </section>
    </Popup>
  );
}
function useLyricToggle(key: string) {
  const [enabled, setEnabled] = useState(
    () => localStorage.getItem(key) === "true",
  );
  function toggle() {
    localStorage.setItem(key, String(!enabled));
    setEnabled(!enabled);
  }
  return [enabled, toggle] as const;
}

function loadVolume(): { level: number; muted: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem("nora.volume") ?? "null");
    if (
      typeof saved?.level === "number" &&
      saved.level > 0 &&
      saved.level <= 1 &&
      typeof saved.muted === "boolean"
    ) {
      return saved;
    }
  } catch {
    // Unreadable settings should not prevent playback.
  }
  return { level: 1, muted: false };
}

function usePlayerIdle(enabled: boolean) {
  const [idle, setIdle] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const focus = document.activeElement;
      if (focus instanceof HTMLElement && focus.closest(".full, footer"))
        focus.blur();
      const selection = window.getSelection();
      if (selection?.anchorNode?.parentElement?.closest(".full, footer"))
        selection.removeAllRanges();
      setIdle(true);
    }, followDelay);
  }, []);
  // Manual scrolling postpones hiding, but never wakes a stationary cursor.
  const postpone = useCallback(() => {
    if (timer.current !== undefined) schedule();
  }, [schedule]);
  useEffect(() => {
    setIdle(false);
    if (!enabled) return;
    let held = false;
    function move() {
      setIdle(false);
      if (!held) schedule();
    }
    function down(event: PointerEvent) {
      held = true;
      clearTimeout(timer.current);
      timer.current = undefined;
      if (event.pointerType === "touch") setIdle(false);
    }
    function release() {
      held = false;
      schedule();
    }
    schedule();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, [enabled, schedule]);
  return { idle: enabled && idle, postpone };
}

function usePlayerMotion(open: boolean) {
  const player = useRef<HTMLDivElement>(null);
  const thumbnail = useRef<HTMLSpanElement>(null);
  const [retained, retain] = useState(false);
  useLayoutEffect(() => {
    const page = player.current;
    if (!page) return;
    const art = page.querySelector<HTMLElement>(".cover-art")!;
    // Measure the stationary slots, even halfway through a reversal or after a resize.
    const from = thumbnail.current?.getBoundingClientRect();
    const to = art.parentElement!.getBoundingClientRect();
    if (from?.width && to.width) {
      const scale = from.width / to.width;
      art.style.setProperty(
        "--mini",
        `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${scale})`,
      );
      art.style.setProperty("--mini-radius", `${6 / scale}px`);
      // Keep the decoded thumbnail visible until the large artwork paints.
      const src = thumbnail.current?.querySelector("img")?.currentSrc;
      if (open && src) art.style.backgroundImage = `url("${src}")`;
    }
    if (open) {
      retain(true);
      // Commit the starting geometry before allowing the transition to run.
      void art.offsetWidth;
      page.setAttribute("data-expanded", "");
      return;
    }
    page.removeAttribute("data-expanded");
    const backdrop = page.querySelector(".player-backdrop")!;
    const animations = [...art.getAnimations(), ...backdrop.getAnimations()];
    if (!animations.length) return retain(false);
    let canceled = false;
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (!canceled) retain(false);
    });
    return () => {
      canceled = true;
    };
  }, [open]);
  return { player, thumbnail, retained };
}

function App() {
  const [user, setUser] = useState<User | null>(),
    [login, setLogin] = useState(false),
    [small, collapse] = useState(false);
  const [featured, setFeatured] = useState<Track[]>([]),
    [library, setLibrary] = useState<List[]>([]);
  const [page, setPage] = useState("首页"),
    [libraryScroll, setLibraryScroll] = useState<number | null>(null),
    [view, setView] = useState<MusicView>(),
    [playlistId, setPlaylistId] = useState<number>(),
    [list, setList] = useState<List>(),
    [tracks, setTracks] = useState<Track[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, notify] = useState("");
  const [trackMenu, setTrackMenu] = useState<{
    track: Track;
    inQueue?: boolean;
    row: HTMLDivElement;
    x: number;
    y: number;
  }>();
  const menuRef = useRef<HTMLDivElement>(null);
  const activePanel = useRef<HTMLDivElement>(null);
  const queueRef = useRef<HTMLDivElement>(null);
  const previousQueue = useRef<{
    tracks: Track[];
    original?: Track[];
    anchor: Track;
  } | null>(null);
  const [queue, setQueue] = useState<Track[]>([]),
    [radio, setRadio] = useState(true),
    [originalOrder, setOriginalOrder] = useState<Track[]>(),
    [nextIds, setNextIds] = useState<number[]>([]),
    [song, setSong] = useState<Track>(),
    [playing, setPlaying] = useState(false),
    [resumeAt, seek] = useState(0),
    [empty, setEmpty] = useState(false),
    [length, duration] = useState(0),
    [sound, setSound] = useState(loadVolume),
    [repeatOne, setRepeatOne] = useState(false);
  const [history, setHistory] = useState<Track[]>([]),
    [panel, setPanel] = useState(""),
    [level, quality] = useState(localStorage.quality || "exhigh"),
    [qualityScope, setQualityScope] = useState<string | null>(null),
    [previewFailed, setPreviewFailed] = useState(false),
    [source, setSource] = useState<Source>(),
    [loading, loadingSong] = useState(false);
  const [lines, setLines] = useState<ReturnType<typeof syncLyrics>>([]),
    [full, expand] = useState(false),
    [recommending, setRecommending] = useState(false),
    [zh, toggleTranslation] = useLyricToggle("nidal.lyrics.translation"),
    [rom, toggleRomaji] = useLyricToggle("nidal.lyrics.romaji"),
    [lyricMsg, setLyricMsg] = useState("");
  const [prefs, setPrefs] = useState(loadPreferences);
  const deck = useDeck<Stream>(prefs);
  const { media } = deck;
  const main = useRef<HTMLElement>(null),
    generation = useRef(0),
    albumRequest = useRef(0),
    navigation = useRef(0),
    previousViews = useRef<MusicView[]>([]),
    originScroll = useRef(0),
    viewRequest = useRef(0),
    toast = useRef(0);
  const fill = (ratio: number) =>
    ({
      "--fill": Math.min(100, Math.max(0, ratio * 100)) + "%",
    }) as React.CSSProperties;
  function message(s: string, delay = 5000) {
    notify(s);
    clearTimeout(toast.current);
    toast.current = window.setTimeout(() => notify(""), delay);
  }
  const scope = user === undefined ? null : String(user?.id ?? "guest");
  const [restored, setRestored] = useState<string | null>(null);
  const [rules, setRules] = useState<Exclusions>(() => exclusions(null));
  const [likes, setLikes] = useState<Set<number>>();
  const [modal, setModal] = useState<"settings" | "playlist" | "create">();
  const [adding, setAdding] = useState<Track>();
  const [newName, setNewName] = useState("");
  const [writing, setWriting] = useState(false);
  const likeSeq = useRef(0);
  const dragging = useRef<number | null>(null);
  const [browse, setBrowse] = useState<{ query?: string; key: number }>();
  const [returnToBrowse, setReturnToBrowse] = useState<number | null>(null);
  const libraryRevision = useRef(0);
  const historyRevision = useRef(0);
  const session = useRef(0);
  const pending = useRef(new Map<string, Promise<Playlist>>());
  const [refreshing, setRefreshing] = useState(false);
  // Freeze both home sections for this account until the next session.
  const [initialHistory, setInitialHistory] = useState<{
    scope: string;
    tracks: Track[];
  }>();
  const cacheReady = initialHistory?.scope === scope;
  const similar = useMemo(() => similarCache(fetchSimilar), [scope]);
  const [picks, setPicks] = useState<Awaited<ReturnType<typeof homePicks>>>();
  const filtered = useMemo(
    () => featured.filter((t) => allowed(rules, t)),
    [featured, rules],
  );
  const seeds = useMemo(
    () => initialHistory?.tracks.filter((t) => allowed(rules, t)) ?? [],
    [initialHistory, rules],
  );
  useEffect(() => {
    setPicks(undefined);
    if (!cacheReady) return;
    let live = true;
    void homePicks(
      seeds,
      async (id) => (await similar(id)).filter((t) => allowed(rules, t)),
      async (...args) =>
        (await explore(...args)).filter((t) => allowed(rules, t)),
    ).then((result) => {
      if (live) setPicks(result);
    });
    return () => {
      live = false;
    };
  }, [cacheReady, seeds, similar, rules]);
  // Resolving an empty recommendation request must not restart cover probes.
  const suggested = seeds.length && picks?.albums.length ? picks : undefined;
  const supplementary = suggested?.albums.length === 5 ? undefined : filtered;
  const candidates = useMemo(() => {
    if (!cacheReady) return [];
    const primary = suggested?.albums.length === 5
      ? [...suggested.albums, ...suggested.alternates]
      : [...(suggested?.albums ?? []), ...seeds];
    return homeAlbums(primary, supplementary ?? []);
  }, [cacheReady, seeds, supplementary, suggested]);
  const albums = useAlbumWall(candidates);
  const singles = useMemo(() => {
    if (!cacheReady || !picks) return [];
    const skip = new Set(
      [...initialHistory.tracks, ...picks.singles].map((t) => t.id),
    );
    return [...picks.singles, ...filtered.filter((t) => !skip.has(t.id))].slice(
      0,
      6,
    );
  }, [cacheReady, initialHistory, filtered, picks]);
  const [featuredReady, setFeaturedReady] = useState(false);
  const initialQueue = useMemo(
    () =>
      starterQueue(
        cacheReady ? (picks?.queue ?? []) : [],
        filtered,
        cacheReady ? seeds : [],
      ),
    [cacheReady, picks, filtered, seeds],
  );
  const currentQueue = queue.length || empty ? queue : initialQueue;
  const current = song || currentQueue[0];
  const total = length || (current?.dt || 0) / 1000;
  const currentIndex = useMemo(
    () => currentQueue.findIndex((t) => t.id === current?.id),
    [currentQueue, current?.id],
  );
  const upcoming =
    currentQueue[currentIndex + 1] ??
    (!originalOrder && !radio ? currentQueue[0] : undefined);
  const prefetchKey =
    playing &&
    song &&
    upcoming &&
    upcoming.id !== current?.id &&
    (!repeatOne || nextIds[0] === upcoming.id) &&
    !source?.trial
      ? [scope, level, upcoming.id].join(":")
      : undefined;
  useStandby(
    deck,
    prefetchKey,
    prefs,
    () => api<Stream>("play", { id: upcoming!.id, level }),
    (seconds) => void play(upcoming!, currentQueue, level, 0, true, seconds),
  );
  useMediaKeys(current, playing, {
    play: () => {
      if (media.current.paused) toggle();
    },
    pause: () => media.current.pause(),
    previoustrack: () => step(-1),
    nexttrack: () => step(1),
    seek: jump,
  });
  const remaining = currentQueue.length - 1 - currentIndex;
  const fillCount =
    currentQueue.length < 10
      ? 10 - currentQueue.length
      : remaining <= 3
        ? 10
        : 0;
  useEffect(() => {
    if (
      restored !== scope ||
      !radio ||
      !fillCount ||
      !currentQueue.length ||
      !picks ||
      !cacheReady ||
      !featuredReady
    )
      return;
    const controller = new AbortController();
    let retry: number | undefined;
    async function fillQueue(lookup = similar) {
      const more = await extendQueue(
        currentQueue,
        history,
        async (id) => (await lookup(id)).filter((t) => allowed(rules, t)),
        fillCount,
        [...initialQueue, ...filtered],
        controller.signal,
      ).catch(() => []);
      if (controller.signal.aborted) return;
      if (!more.length) {
        // Retry even if the cached neighbors all belonged to the previous batch.
        retry = window.setTimeout(() => void fillQueue(fetchSimilar), 30000);
        return;
      }
      // Bound the number of rendered rows, discarding only old, played entries.
      const start = Math.max(0, currentQueue.length + more.length - 100);
      setQueue([
        ...currentQueue.slice(start),
        ...(originalOrder ? shuffleTracks(more) : more),
      ]);
      setOriginalOrder((order) => {
        if (!order) return order;
        const removed = new Set(currentQueue.slice(0, start).map((t) => t.id));
        return [...order.filter((t) => !removed.has(t.id)), ...more];
      });
    }
    void fillQueue();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [
    radio,
    fillCount,
    currentQueue,
    similar,
    picks,
    cacheReady,
    featuredReady,
    initialQueue,
    filtered,
    originalOrder,
    rules,
    restored,
    scope,
  ]);
  useEffect(() => {
    if (!scope) return;
    let live = true;
    const epoch = generation.current;
    setRules(exclusions(scope));
    setLikes(undefined);
    setModal(undefined);
    setAdding(undefined);
    setTrackMenu(undefined);
    setNewName("");
    if (user) void refreshLikes();
    void loadQueue(scope).then((saved) => {
      if (!live) return;
      if (saved && epoch === generation.current) {
        previousQueue.current = saved.previous ?? null;
        setQueue(saved.queue);
        setSong(saved.song);
        setNextIds(saved.nextIds);
        setRadio(saved.radio);
        setOriginalOrder(saved.original);
        setRepeatOne(saved.repeatOne);
        setEmpty(!saved.queue.length);
        seek(saved.position);
      }
      setRestored(scope);
    });
    return () => {
      live = false;
    };
  }, [scope]);
  useEffect(() => {
    if (!scope || restored !== scope || (!empty && !song)) return;
    void saveQueue(scope, {
      queue,
      song,
      original: originalOrder,
      nextIds,
      radio,
      repeatOne,
      previous: previousQueue.current,
    });
  }, [
    scope,
    restored,
    queue,
    song,
    originalOrder,
    nextIds,
    radio,
    repeatOne,
    empty,
  ]);
  async function sync(force = false) {
    if (!user) return;
    const rev = ++libraryRevision.current;
    const key = user.id + ":library";
    const cached = await readCache<List[]>(key);
    if (rev !== libraryRevision.current) return;
    if (cached) {
      setLibrary(cached.data);
      if (!force && Date.now() - cached.saved < playlistAge) return;
    }
    try {
      const items = await api<List[]>("library");
      if (rev !== libraryRevision.current) return;
      setLibrary(items);
      void saveCache(key, items);
    } catch (e) {
      if (rev === libraryRevision.current)
        message(cached ? "同步失败，已保留本地歌单" : (e as Error).message);
    }
  }
  useEffect(() => {
    if (!scope) return;
    let active = true;
    const stopCache = startCache(scope);
    const events = new EventSource("/events");
    async function restoreHistory() {
      const rev = ++historyRevision.current;
      const cache = await readCache<Track[]>(scope + ":history");
      if (active && cache && rev === historyRevision.current)
        setHistory(cache.data);
      return cache?.data ?? [];
    }
    async function restoreQuality() {
      const saved = await readCache<string>(scope + ":quality");
      if (!active) return;
      if (saved && Object.hasOwn(levels, saved.data)) quality(saved.data);
      else {
        const preferred = localStorage.quality || "exhigh";
        quality(preferred);
        if (localStorage.quality) void saveCache(scope + ":quality", preferred);
      }
      setQualityScope(scope);
    }
    let accountRetry: number | undefined;
    async function checkAccount() {
      clearTimeout(accountRetry);
      try {
        const current = await api<User | null>("me");
        if (active && String(current?.id ?? "guest") !== scope)
          location.reload();
      } catch {
        if (active) accountRetry = window.setTimeout(checkAccount, 30000);
      }
    }
    events.onmessage = (event) => {
      const { origin, change, version } = JSON.parse(event.data);
      if (origin === clientId || !active) return;
      if (change === "web-update")
        return message("网页版 " + version + " 已就绪");
      invalidateCache(scope + ":" + change);
      if (change === "account") void checkAccount();
      if (change === "likes" && user) void refreshLikes();
      if (change === "library-change" && user) void sync(true);
      if (change === "history") restoreHistory();
      if (change === "quality") void restoreQuality();
      if (change === "library" && user) void sync();
    };
    let connected = false;
    events.onopen = () => {
      if (connected) invalidateCache();
      connected = true;
      void checkAccount();
    };
    setHistory([]);
    void Promise.allSettled([restoreHistory(), restoreQuality()]).then(
      ([result]) => {
        if (active)
          setInitialHistory({
            scope,
            tracks: result.status === "fulfilled" ? result.value : [],
          });
      },
    );
    if (user) void sync();
    return () => {
      active = false;
      stopCache();
      clearTimeout(accountRetry);
      events.close();
      historyRevision.current++;
      libraryRevision.current++;
      session.current++;
      pending.current.clear();
    };
  }, [scope]);
  useEffect(() => {
    const splash = document.getElementById("startup");
    if (!splash || splash.classList.contains("done")) return;
    const ready = cacheReady && (albums.length > 0 || featuredReady);
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const deadline = ready ? (reduced ? 0 : 720) : 2600;
    const timer = window.setTimeout(
      () => {
        document.getElementById("root")?.removeAttribute("inert");
        splash.classList.add("done");
        window.setTimeout(() => splash.remove(), reduced ? 0 : 200);
      },
      Math.max(0, deadline - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [cacheReady, featuredReady, albums.length]);
  const { idle, postpone } = usePlayerIdle(
    full && !panel && !login && !trackMenu,
  );
  useLayoutEffect(() => {
    if (!panel) return;
    function anchor() {
      const popup = activePanel.current;
      const surface = popup?.querySelector("section");
      const button = document
        .querySelector(`[data-panel-trigger="${panel}"]`)
        ?.getBoundingClientRect();
      if (!button || !popup || !surface) return;
      if (panel === "account") {
        const right = Math.max(
          12,
          Math.min(
            innerWidth - button.right,
            innerWidth - surface.offsetWidth - 12,
          ),
        );
        popup.style.setProperty("--account-top", button.bottom + 9 + "px");
        popup.style.setProperty("--account-right", right + "px");
      }
      const x = button.left + button.width / 2 - surface.offsetLeft;
      popup.style.setProperty(
        "--origin-x",
        Math.max(0, Math.min(surface.offsetWidth, x)) + "px",
      );
    }
    anchor();
    window.addEventListener("resize", anchor);
    return () => window.removeEventListener("resize", anchor);
  }, [panel, full]);
  useLayoutEffect(() => {
    if (panel !== "queue") return;
    const viewport = queueRef.current;
    if (!viewport || currentIndex < 0) return;
    viewport.scrollTop =
      (currentIndex + 0.5) * playlistRowHeight - viewport.clientHeight / 2;
  }, [panel, current?.id, radio, !!originalOrder]);
  useEffect(() => {
    api<Track[]>("featured")
      .then(setFeatured)
      .catch((e) => message(e.message))
      .finally(() => setFeaturedReady(true));
    api<User | null>("me")
      .then(setUser)
      .catch((e) => {
        setUser(null);
        message(e.message);
      });
  }, []);
  const volume = sound.muted ? 0 : sound.level;
  function setVolume(value: number) {
    const next = { level: value || sound.level, muted: value === 0 };
    setSound(next);
    try {
      localStorage.setItem("nora.volume", JSON.stringify(next));
    } catch {
      // Keep volume controls working even when storage is unavailable.
    }
  }
  useLayoutEffect(() => {
    deck.volume(volume, source);
  }, [volume, media, source, prefs.normalize]);
  useEffect(() => {
    try {
      localStorage.setItem("nora.playback", JSON.stringify(prefs));
    } catch {}
  }, [prefs]);
  useLayoutEffect(() => {
    const a = media.current;
    a.ondurationchange = () =>
      duration(Number.isFinite(a.duration) ? a.duration : 0);
    a.onplaying = started;
    a.onpause = () => setPlaying(false);
    a.onended = () => step(1, true);
    a.onerror = playbackError;
    return () => {
      a.ondurationchange =
        a.onplaying =
        a.onpause =
        a.onended =
        a.onerror =
          null;
    };
  });
  useEffect(() => {
    if (song || !current || !scope || qualityScope !== scope) return;
    const revision = generation.current;
    let active = true;
    const valid = () => active && generation.current === revision;
    // Keep only the last preview per account and quality, never a signed URL.
    const key = "nidal.preview:" + scope + ":" + level;
    const id = current.id;
    setPreviewFailed(false);
    setSource(undefined);
    try {
      const cached = JSON.parse(localStorage.getItem(key) || "null");
      if (cached?.id === id && Date.now() - cached.saved < 300000)
        setSource(cached.metadata);
    } catch {
      // Ignore an unreadable preview and fetch fresh metadata.
    }
    void api<Stream>("play", { id, level })
      .then(async (stream) => {
        if (!valid()) return;
        const metadata = await inspectSource(stream);
        if (!valid()) return;
        setSource(metadata);
        try {
          localStorage.setItem(
            key,
            JSON.stringify({ id, saved: Date.now(), metadata }),
          );
        } catch {
          // Storage is optional.
        }
      })
      .catch(() => {
        if (!valid()) return;
        setSource(undefined);
        setPreviewFailed(true);
      });
    return () => {
      active = false;
    };
  }, [current?.id, song, scope, qualityScope, level]);
  useEffect(() => {
    setLines([]);
    setLyricMsg("歌词加载中…");
    if (!current || !scope) return;
    let live = true;
    const id = current.id;
    const key = scope + ":lyrics:" + id;
    type Raw = Parameters<typeof syncLyrics>[0];
    async function load() {
      const cached = await readCache<Raw>(key);
      if (!live) return;
      if (cached) {
        const raw = cached.data;
        setLines(syncLyrics(raw));
        // Older records combined the two timelines. Refresh these once.
        const legacy =
          raw.lrc &&
          raw.yrc &&
          raw.yTrans === undefined &&
          raw.yRoma === undefined &&
          (raw.trans || raw.roma);
        if (!legacy && Date.now() - cached.saved < lyricAge) return;
      }
      try {
        const data = await api<Raw>("lyrics", { id });
        if (!live) return;
        const result = syncLyrics(data);
        if (result.length) {
          setLines(result);
          void saveCache(key, data);
        } else if (!cached) setLyricMsg("暂无同步歌词");
      } catch {
        if (live && !cached) setLyricMsg("歌词加载失败");
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [current?.id, scope]);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!trackMenu || !menu) return;
    const { x, y, row } = trackMenu;
    const rowTop = row.getBoundingClientRect().top;
    const left =
      x + menu.offsetWidth + 6 > innerWidth ? x - menu.offsetWidth : x;
    const top =
      y + menu.offsetHeight + 6 > innerHeight ? y - menu.offsetHeight : y;
    menu.style.left = Math.max(6, left) + "px";
    menu.style.top = Math.max(6, top) + "px";
    menu.style.transformOrigin =
      (left < x ? "right" : "left") + (top < y ? " bottom" : " top");
    menu.querySelector("button")?.focus({ preventScroll: true });
    function close() {
      setTrackMenu(undefined);
    }
    function outside(e: Event) {
      if (!menu?.contains(e.target as Node)) close();
    }
    function onScroll() {
      // A scroll event queued before the right-click may arrive after it.
      if (row.getBoundingClientRect().top !== rowTop) close();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [trackMenu]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.getElementById("root")?.inert) return;
      if (modal) {
        if (e.key === "Escape" && !writing) setModal(undefined);
        return;
      }
      if (trackMenu) {
        if (e.key === "Escape") {
          setTrackMenu(undefined);
          trackMenu.row
            .querySelector<HTMLButtonElement>(".track-hit")
            ?.focus({ preventScroll: true });
        }
        return;
      }
      if (e.key === "Escape") {
        if (panel) setPanel("");
        else if (login) setLogin(false);
        else expand(false);
      }
      if (
        e.code === "Space" &&
        !login &&
        !panel &&
        !(e.target instanceof HTMLInputElement) &&
        !(
          e.target instanceof HTMLButtonElement &&
          e.target.matches(
            ".artist-link, .album-link, .track-hit, .play-next, .album-wall button, .song-pane button:not(.lyrics button), .favorite, header button, .discovery button",
          )
        ) &&
        !e.repeat
      ) {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function go(name: string) {
    if (name === "歌单" && browse && page !== "歌单")
      setReturnToBrowse(main.current?.scrollTop ?? 0);
    else {
      setReturnToBrowse(null);
      setBrowse(name === "发现" ? { key: navigation.current + 1 } : undefined);
    }
    setLibraryScroll(
      name === "歌单" && page === "我的歌单" && !view
        ? (main.current?.scrollTop ?? 0)
        : null,
    );
    viewRequest.current++;
    previousViews.current = [];
    setView(undefined);
    navigation.current++;
    setPage(name);
    setPlaylistId(undefined);
    setList(undefined);
    setTracks([]);
    setPanel("");
    setRefreshing(false);
    expand(false);
    setBusy(false);
    setError("");
    main.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    if (
      view?.kind !== "artist-songs" ||
      !view.data ||
      view.error ||
      view.nextOffset == null
    )
      return;
    const { data, nextOffset } = view;
    let active = true;
    api<{ tracks: Track[]; more: boolean }>("artist-songs", {
      id: data.id,
      offset: nextOffset,
    })
      .then(({ tracks, more }) => {
        if (!active) return;
        const seen = new Set(data.tracks.map((t) => t.id));
        const added = tracks.filter((t) => !seen.has(t.id) && seen.add(t.id));
        setView({
          ...view,
          data: { ...data, tracks: [...data.tracks, ...added] },
          nextOffset:
            more && added.length ? nextOffset + tracks.length : undefined,
        });
      })
      .catch((e: Error) => {
        if (active) setView({ ...view, error: e.message });
      });
    return () => {
      active = false;
    };
  }, [view]);
  async function openMusic(
    kind: MusicView["kind"],
    target: Artist,
    songId?: number,
    retry = false,
  ) {
    const request = ++viewRequest.current;
    const scroll = main.current?.scrollTop ?? 0;
    if (!retry && (!view || view.data)) {
      if (view) {
        if (
          !full &&
          view.kind === kind &&
          target.id &&
          view.data?.id === target.id
        ) {
          setPanel("");
          expand(false);
          main.current?.scrollTo(0, 0);
          return;
        }
        previousViews.current.push({ ...view, scroll });
        if (previousViews.current.length > 20) previousViews.current.shift();
      } else originScroll.current = scroll;
    }
    const next: MusicView = { kind, target, songId, scroll: 0 };
    if (full) next.returnTab = recommending ? "recommendations" : "lyrics";
    else if (retry || !view?.data) next.returnTab = view?.returnTab;
    setPanel("");
    expand(false);
    main.current?.scrollTo(0, 0);
    if (kind === "artist-songs" && view?.data) {
      const { id, name, pic } = view.data;
      setView({ ...next, data: { id, name, pic, tracks: [] }, nextOffset: 0 });
      return;
    }
    setView(next);
    try {
      const data = await api<MusicPage>(kind, {
        id: target.id,
        name: target.name,
        songId,
      });
      if (request === viewRequest.current) setView({ ...next, data });
    } catch (e) {
      if (request === viewRequest.current)
        setView({ ...next, error: (e as Error).message });
    }
  }
  function goBack() {
    if (!view) {
      if (browse && returnToBrowse !== null) {
        go(browse.query ? "搜索" : "发现");
        setBrowse(browse);
        requestAnimationFrame(() => main.current?.scrollTo(0, returnToBrowse));
        return;
      }
      if (libraryScroll === null) return go("首页");
      go("我的歌单");
      requestAnimationFrame(() => main.current?.scrollTo(0, libraryScroll));
      return;
    }
    viewRequest.current++;
    const previous = previousViews.current.pop();
    setView(previous);
    if (view.returnTab) {
      setRecommending(view.returnTab === "recommendations");
      expand(true);
    }
    const scroll = previous?.scroll ?? originScroll.current;
    requestAnimationFrame(() => main.current?.scrollTo(0, scroll));
  }
  function credits(artists: Artist[], songId?: number) {
    return artists.map((artist, i) => (
      <span key={i}>
        {i > 0 && " / "}
        <button
          className="artist-link"
          lang={language(artist.name)}
          title={artist.name}
          onClick={() => openMusic("artist", artist, songId)}
        >
          {artist.name}
        </button>
      </span>
    ));
  }
  function byline(t: Track) {
    return credits(
      t.artists?.length
        ? t.artists
        : t.artist.split(" / ").map((name) => ({ name })),
      t.id,
    );
  }
  function albumLink(t: Track) {
    if (!t.album) return null;
    return (
      <button
        className="album-link"
        lang={language(t.album)}
        title={t.album}
        onClick={() =>
          openMusic("album", { id: t.albumId, name: t.album }, t.id)
        }
      >
        {t.album}
      </button>
    );
  }
  async function openList(id: number, force = false) {
    if (!scope) return;
    if (!force) {
      go("歌单");
      setPlaylistId(id);
      setBusy(true);
    } else {
      navigation.current++;
      setError("");
    }
    const nav = navigation.current,
      epoch = session.current;
    const key = scope + ":playlist:" + id;
    const cached = await readCache<Playlist>(key);
    if (nav !== navigation.current || epoch !== session.current) return;
    function show(data: Playlist) {
      setList(data.list);
      setTracks(data.tracks);
    }
    if (cached) {
      show(cached.data);
      setBusy(false);
      if (!force && Date.now() - cached.saved < playlistAge) {
        setRefreshing(false);
        return;
      }
    }
    const keepVisible = !!cached || force;
    setBusy(!keepVisible);
    setRefreshing(true);
    async function download() {
      const tracks: Track[] = [];
      let cursor: string | undefined;
      for (let offset = 0; ; offset += 100) {
        const page: Playlist & { more: boolean; cursor?: string } = await api(
          "list",
          {
            id,
            offset,
            cursor,
          },
        );
        cursor = page.cursor;
        if (epoch !== session.current) throw Error("账号已切换");
        tracks.push(...page.tracks);
        if (!page.more) {
          const result = { list: page.list, tracks };
          await saveCache(key, result);
          return result;
        }
        if (!keepVisible && nav === navigation.current)
          show({ list: page.list, tracks: tracks.slice() });
      }
    }
    let task = pending.current.get(key);
    if (!task) {
      task = download();
      pending.current.set(key, task);
    }
    try {
      const result = await task;
      if (nav === navigation.current) show(result);
    } catch (e) {
      if (nav === navigation.current) {
        if (keepVisible) message("更新失败，已保留当前歌单");
        else setError((e as Error).message);
      }
    } finally {
      if (pending.current.get(key) === task) pending.current.delete(key);
      if (nav === navigation.current) {
        setBusy(false);
        setRefreshing(false);
      }
    }
  }
  function search(q: string) {
    go("搜索");
    setBrowse({ query: q, key: navigation.current });
  }
  function showMenu(
    e: React.MouseEvent<HTMLDivElement>,
    track: Track,
    inQueue = false,
  ) {
    e.preventDefault();
    setTrackMenu({
      track,
      inQueue,
      row: e.currentTarget,
      x: e.clientX,
      y: e.clientY,
    });
  }
  function changeFilter(kind: keyof Exclusions, key: string, label?: string) {
    const group = { ...rules[kind] };
    if (label) group[key] = label;
    else delete group[key];
    const next = { ...rules, [kind]: group };
    setRules(next);
    setTrackMenu(undefined);
    if (radio && current) {
      const kept = currentQueue.filter(
        (t, i) =>
          i <= currentIndex || nextIds.includes(t.id) || allowed(next, t),
      );
      setQueue(kept);
      setSong(current);
      const ids = new Set(kept.map((t) => t.id));
      setOriginalOrder((order) => order?.filter((t) => ids.has(t.id)));
    }
    try {
      localStorage.setItem("nora.filter:" + scope, JSON.stringify(next));
    } catch {}
    if (label) message("已从推荐中隐藏", 1600);
  }
  async function refreshLikes() {
    const revision = ++likeSeq.current;
    const epoch = session.current;
    try {
      const ids = await api<number[]>("likes");
      if (
        epoch === session.current &&
        revision === likeSeq.current &&
        Array.isArray(ids)
      )
        setLikes(new Set(ids));
    } catch {}
  }
  function openEditor(t?: Track) {
    setTrackMenu(undefined);
    setPanel("");
    if (!user) return setLogin(true);
    setAdding(t);
    setNewName("");
    setModal(t ? "playlist" : "create");
    if (t && !library.some((l) => l.owned)) void sync(true);
  }
  async function editLibrary(
    action: "like" | "add-track" | "create-list",
    t?: Track,
    pid?: number,
  ) {
    setTrackMenu(undefined);
    if (!user) return setLogin(true);
    if (writing) return;
    const epoch = session.current;
    const pageAtStart = navigation.current;
    setWriting(true);
    let created: List | undefined;
    try {
      if (action === "like" && t) {
        const like = !likes?.has(t.id);
        await api("like", { account: user.id, id: t.id, like });
        if (session.current !== epoch) return;
        likeSeq.current++;
        const next = new Set(likes);
        if (like) next.add(t.id);
        else next.delete(t.id);
        setLikes(next);
        message(like ? "已添加到我喜欢的音乐" : "已取消喜欢", 1800);
        pid = library.find((l) => l.favorites)?.id;
      } else {
        if (action === "create-list") {
          created = await api<List>("create-list", {
            account: user.id,
            name: newName.trim(),
          });
          if (session.current !== epoch) return;
          pid = created.id;
          setModal(t ? "playlist" : undefined);
          setNewName("");
          setLibrary((old) => [
            { ...created!, owned: true },
            ...old.filter((l) => l.id !== pid),
          ]);
        }
        if (t) await api("add-track", { account: user.id, id: t.id, pid });
        if (session.current !== epoch) return;
        setModal(undefined);
        message(t ? "已加入歌单" : "已创建私密歌单", 1800);
      }
      if (pid) {
        await expirePlaylist(scope + ":playlist:" + pid);
        if (session.current !== epoch) return;
        if (pageAtStart === navigation.current && pid === playlistId && !view)
          void openList(pid, true);
      }
      void sync(true);
    } catch (e) {
      if (session.current !== epoch) return;
      if (created) void sync(true);
      message(
        (created ? "已创建歌单，加入歌曲失败。" : "") + (e as Error).message,
      );
    } finally {
      setWriting(false);
    }
  }
  function clearQueue(explicit = true) {
    generation.current++;
    albumRequest.current++;
    deck.reset();
    previousQueue.current = null;
    setQueue([]);
    setEmpty(explicit);
    setSong(undefined);
    setSource(undefined);
    setPlaying(false);
    loadingSong(false);
    seek(0);
    duration(0);
    setNextIds([]);
    setOriginalOrder(undefined);
    setRepeatOne(false);
    setRadio(!explicit);
    setTrackMenu(undefined);
    expand(false);
  }
  function removeTrack(t: Track) {
    setTrackMenu(undefined);
    const remaining = currentQueue.filter((s) => s.id !== t.id);
    if (!remaining.length) return clearQueue();
    setOriginalOrder((saved) => saved?.filter((s) => s.id !== t.id));
    setNextIds((ids) => ids.filter((id) => id !== t.id));
    setQueue(remaining);
    if (t.id === current?.id)
      void play(
        remaining[currentIndex % remaining.length],
        remaining,
        level,
        0,
        playing,
      );
    else if (!song) setSong(current);
  }
  function moveTrack(from: number, to: number) {
    if (from === to || !currentQueue[from] || !currentQueue[to]) return;
    const order = currentQueue.slice();
    order.splice(to, 0, order.splice(from, 1)[0]);
    setNextIds([]);
    setSong(current);
    setQueue(order);
    setOriginalOrder(undefined);
    setTrackMenu(undefined);
  }
  function withNext(track: Track, order = currentQueue) {
    const items = order.filter((t) => t.id !== track.id);
    const index = items.findIndex((t) => t.id === current?.id);
    items.splice(index + 1, 0, track);
    return items;
  }
  function insertNext(track: Track) {
    if (originalOrder) setOriginalOrder(withNext(track, originalOrder));
    return withNext(track);
  }
  function playNext(track: Track) {
    if (track.id === current?.id) return;
    if (!current) {
      setEmpty(false);
      setSong(track);
      setQueue([track]);
      return;
    }
    setQueue(insertNext(track));
    if (!song) setSong(current);
    setNextIds([track.id, ...nextIds.filter((id) => id !== track.id)]);
    message("已设为下一首", 1600);
  }
  function startQueue(
    items: Track[],
    first: Track,
    shuffle = false,
    continuous = false,
  ) {
    if (!first) return;
    const order = shuffle ? shuffleTracks(items) : items;
    previousQueue.current = null;
    setRadio(continuous);
    setOriginalOrder(shuffle ? items : undefined);
    setRepeatOne(false);
    setNextIds([]);
    void play(shuffle ? order[0] : first, order);
  }
  function startRecommendations(first: Track) {
    const order = [
      first,
      ...initialQueue.filter((t) => t.id !== first.id),
    ].slice(0, 10);
    startQueue(order, first, false, true);
  }
  function startAlbum(tracks: Track[], first: Track) {
    // A single-track release should continue just like a home single.
    if (tracks.length === 1) startRecommendations(first);
    else startQueue(tracks, first);
  }
  function revealOrder() {
    const list = queueRef.current;
    if (
      !list ||
      panel !== "queue" ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    // Animate only the scroll viewport. Even a large queue needs just one layer.
    for (const animation of list.getAnimations()) animation.cancel();
    list.animate(
      [
        { opacity: 0.25, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 180, easing: "cubic-bezier(.22, .72, .22, 1)" },
    );
  }
  function toggleRadio() {
    if (!current) return;
    if (!song) setSong(current);
    // Only change the queue. Leave the player, source and playback clock alone.
    const index = currentQueue.findIndex((t) => t.id === current.id);
    const pinned = currentQueue.slice(index, index + 1 + nextIds.length);
    const keep = new Set(pinned.map((t) => t.id));
    const saved = previousQueue.current;
    if (!radio || saved) revealOrder();
    if (!radio) {
      previousQueue.current = {
        tracks: currentQueue,
        original: originalOrder,
        anchor: current,
      };
      const tail = initialQueue.filter((t) => !keep.has(t.id));
      setQueue([...pinned, ...tail.slice(0, Math.max(0, 10 - pinned.length))]);
      setOriginalOrder(undefined);
      setRepeatOne(false);
    } else if (saved) {
      // If a recommendation has started, resume the old list after its anchor.
      const restore = (tracks: Track[]) => {
        const rest = tracks.filter((t) => !keep.has(t.id));
        const at = tracks.findIndex((t) => t.id === current.id);
        const before =
          at < 0 ? tracks.findIndex((t) => t.id === saved.anchor.id) + 1 : at;
        const offset = tracks
          .slice(0, before)
          .filter((t) => !keep.has(t.id)).length;
        rest.splice(offset, 0, ...pinned);
        return rest;
      };
      setQueue(restore(saved.tracks));
      setOriginalOrder(saved.original && restore(saved.original));
      previousQueue.current = null;
    } else {
      setQueue(currentQueue);
    }
    setRadio(!radio);
  }
  function toggleShuffle() {
    if (!current) return;
    if (!song) setSong(current);
    revealOrder();
    setRepeatOne(false);
    if (originalOrder) {
      setQueue(originalOrder);
      setOriginalOrder(undefined);
      return;
    }
    const index = currentQueue.findIndex((t) => t.id === current.id);
    const rotated = [
      ...currentQueue.slice(index),
      ...currentQueue.slice(0, index),
    ];
    setOriginalOrder(currentQueue);
    setQueue(shuffleTracks(rotated, 1 + nextIds.length));
  }
  async function playAlbum(t: Track) {
    const request = ++albumRequest.current;
    const revision = generation.current;
    const valid = () =>
      request === albumRequest.current && revision === generation.current;
    try {
      const { tracks } = await api<MusicPage>("album", {
        id: t.albumId,
        songId: t.id,
      });
      if (!valid()) return;
      if (!tracks.length) return message("这张专辑暂无歌曲");
      startAlbum(tracks, tracks[0]);
    } catch (error) {
      if (valid()) message((error as Error).message);
    }
  }
  async function play(
    t: Track,
    items: Track[],
    requested = level,
    start = 0,
    autoplay = true,
    fade = 0,
  ) {
    if (!t) return;
    const id = ++generation.current;
    const prepared = deck.take(
      [scope, requested, t.id].join(":"),
      fade,
      volume,
    );
    const a = prepared?.audio ?? media.current;
    // Reloading the current source (e.g. changing quality) keeps pending picks.
    if (items !== currentQueue || t.id !== current?.id) {
      setNextIds(
        items === currentQueue && nextIds[0] === t.id ? nextIds.slice(1) : [],
      );
    }
    setSong(t);
    setEmpty(false);
    if (scope) savePosition(scope, t.id, start);
    setQueue(items);
    setSource(undefined);
    seek(start);
    duration(prepared && Number.isFinite(a.duration) ? a.duration : 0);
    loadingSong(true);
    try {
      const b =
        prepared?.source ??
        (await api<Stream>("play", { id: t.id, level: requested }));
      if (id !== generation.current) return;
      setSource(b);
      if (!prepared) a.src = b.url;
      if (b.probe) {
        void inspectSource(b).then((info) => {
          if (generation.current === id) setSource(info);
        });
      }
      if (start) a.currentTime = start;
      if (b.trial) message("网易云仅提供试听片段");
      if (autoplay) await a.play();
    } catch (e) {
      if (id === generation.current) {
        deck.stopFade();
        setPlaying(false);
        message(
          e instanceof DOMException
            ? "播放失败，请重试或换一首"
            : (e as Error).message,
        );
      }
    } finally {
      if (id === generation.current) loadingSong(false);
    }
  }
  function toggle() {
    albumRequest.current++;
    const a = media.current!;
    if (!current || loading) return;
    if (!a.getAttribute("src") || a.error)
      play(current, currentQueue, level, resumeAt);
    else if (a.paused)
      a.play().catch(() => message("无法继续播放，请重新选择歌曲"));
    else a.pause();
  }
  function step(dir: number, ended = false) {
    const n = currentQueue.length,
      i = currentQueue.findIndex((t) => t.id === current?.id);
    if (!n) return;
    // Explicit picks take precedence over shuffle and repeat-one.
    if (dir > 0 && nextIds.length && currentQueue[i + 1]?.id === nextIds[0]) {
      play(currentQueue[i + 1], currentQueue);
      return;
    }
    if (ended && repeatOne) return play(currentQueue[i], currentQueue);
    if (originalOrder && dir > 0 && i === n - 1 && n > 1 && !radio) {
      // Reshuffle at the cycle boundary without playing the last song twice.
      const order = shuffleTracks(currentQueue);
      if (order[0].id === current?.id)
        [order[0], order[1]] = [order[1], order[0]];
      return play(order[0], order);
    }
    play(currentQueue[(i + n + dir) % n], currentQueue);
  }
  function jump(t: number) {
    if (media.current?.getAttribute("src")) media.current.currentTime = t;
    else if (current) play(current, currentQueue, level, t);
  }
  function started() {
    setPlaying(true);
    if (current && scope) {
      historyRevision.current++;
      setHistory((h) => prepend(current, h));
      void recordPlay(scope, current);
    }
  }
  function playbackError() {
    deck.stopFade();
    setPlaying(false);
    if (media.current?.getAttribute("src"))
      message("音频加载失败，请重试或换一首");
  }
  function card(l: List) {
    return (
      <button
        className="card"
        title={l.name}
        key={l.id}
        onClick={() => openList(l.id)}
      >
        <div>
          <Artwork loading="lazy" src={picture(l)} />
          <i>
            <Play fill="black" />
          </i>
        </div>
        <b lang={language(l.name)}>{l.name}</b>
        <small>
          {l.count} 首 · {l.by}
        </small>
      </button>
    );
  }
  function rows(
    items: Track[],
    {
      start,
      limit = items.length,
      onReady,
      preview = limit,
      inQueue = false,
      onPlay = (t) => startQueue(items, t),
    }: {
      start?: number;
      limit?: number;
      onReady?: () => void;
      preview?: number;
      inQueue?: boolean;
      onPlay?: (t: Track) => void;
    } = {},
  ) {
    const offset = start ?? 0;
    return items.slice(offset, limit).map((t, i) => (
      <div
        className={"row " + (current?.id === t.id ? "chosen" : "")}
        key={inQueue ? t.id : t.id + "-" + (offset + i)}
        role={start == null ? undefined : "listitem"}
        aria-posinset={start == null ? undefined : offset + i + 1}
        aria-setsize={start == null ? undefined : items.length}
        onContextMenu={(e) => showMenu(e, t, inQueue)}
        onDragOver={
          inQueue
            ? (e) => {
                if (dragging.current == null) return;
                e.preventDefault();
                const viewport = queueRef.current!;
                const rect = viewport.getBoundingClientRect();
                if (e.clientY < rect.top + 42) viewport.scrollTop -= 22;
                if (e.clientY > rect.bottom - 42) viewport.scrollTop += 22;
                e.currentTarget.classList.add("drop-target");
              }
            : undefined
        }
        onDragLeave={(e) => e.currentTarget.classList.remove("drop-target")}
        onDrop={
          inQueue
            ? (e) => {
                e.preventDefault();
                e.currentTarget.classList.remove("drop-target");
                if (dragging.current != null)
                  moveTrack(dragging.current, offset + i);
                dragging.current = null;
              }
            : undefined
        }
      >
        <small
          className={inQueue ? "handle" : undefined}
          title={inQueue ? "拖动排序" : undefined}
          draggable={inQueue}
          onDragStart={(e) => {
            dragging.current = offset + i;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", t.name);
          }}
          onDragEnd={() => {
            dragging.current = null;
          }}
        >
          {inQueue && <GripVertical className="grip" />}
          {current?.id === t.id && playing ? (
            <AudioLines />
          ) : (
            String(offset + i + 1).padStart(2, "0")
          )}
        </small>
        <Artwork
          src={picture(t, 100)}
          loading={onReady && offset + i < preview ? undefined : "lazy"}
          onReady={offset + i < preview ? onReady : undefined}
        />
        <span>
          <button
            className="track-hit"
            aria-label={"播放 " + t.name}
            aria-haspopup="menu"
            onClick={() => onPlay(t)}
          />
          <b lang={language(t.name)}>{t.name}</b>
          <small>{byline(t)}</small>
        </span>
        <small>{albumLink(t)}</small>
        <button
          className="play-next"
          title={nextIds[0] === t.id ? "已设为下一首" : "下一首播放"}
          aria-label={"下一首播放 " + t.name}
          disabled={current?.id === t.id}
          onClick={() => playNext(t)}
        >
          <ListStart />
        </button>
        <small>{time(t.dt / 1000)}</small>
      </div>
    ));
  }
  function musicPage(v: MusicView) {
    const data = v.data;
    const artist = v.kind === "artist";
    if (!data)
      return (
        <section className="music-page">
          <h2>{v.target.name}</h2>
          {v.error ? (
            <>
              <p>{v.error}</p>
              <button
                className="primary"
                onClick={() => openMusic(v.kind, v.target, v.songId, true)}
              >
                重试
              </button>
            </>
          ) : (
            <small>加载中…</small>
          )}
        </section>
      );
    const year = (date?: number) => (date ? new Date(date).getFullYear() : "");
    const songs = data.tracks;
    const playSong = (t: Track) =>
      v.kind === "album" ? startAlbum(songs, t) : startQueue(songs, t);
    const allSongs = v.kind === "artist-songs";
    return (
      <section className="music-page" key={v.kind + data.id}>
        <div className="detail">
          {data.pic && (
            <Artwork
              className={artist || allSongs ? "portrait" : ""}
              src={picture(data, 600)}
              alt=""
            />
          )}
          <div>
            <h1 lang={language(data.name)}>{data.name}</h1>
            {v.kind === "album" && (
              <small>
                {credits(data.artists || [])} · {year(data.date)} ·{" "}
                {songs.length} 首
              </small>
            )}
            {(!!songs.length || v.nextOffset != null) && (
              <button
                className="primary"
                disabled={v.nextOffset != null}
                onClick={() => playSong(songs[0])}
              >
                <Play fill="black" />
                {artist ? "播放热门歌曲" : "播放全部"}
              </button>
            )}
          </div>
        </div>
        {artist && data.description && (
          <details>
            <summary>歌手简介</summary>
            <p>{data.description}</p>
          </details>
        )}
        <div className="heading">
          <h2>{artist ? "歌曲" : allSongs ? "全部歌曲" : "专辑曲目"}</h2>
          {artist && (
            <button
              title="查看全部歌曲"
              aria-label="查看全部歌曲"
              onClick={() => openMusic("artist-songs", data)}
            >
              <ChevronRight />
            </button>
          )}
        </div>
        {!artist && songs.length > 180 ? (
          <PlaylistRows count={songs.length}>
            {(start, limit) => rows(songs, { start, limit, onPlay: playSong })}
          </PlaylistRows>
        ) : (
          rows(songs, { limit: artist ? 10 : songs.length, onPlay: playSong })
        )}
        {v.error ? (
          <button onClick={() => setView({ ...v, error: undefined })}>
            <RefreshCw /> {v.error} · 重试
          </button>
        ) : v.nextOffset != null ? (
          <small>加载中…</small>
        ) : (
          !songs.length && <small>暂无歌曲</small>
        )}
        {artist && (
          <>
            <div className="heading">
              <h2>专辑</h2>
            </div>
            {data.albums?.length ? (
              <div className="grid">
                {data.albums.map((album) => (
                  <button
                    className="card"
                    key={album.id}
                    onClick={() => openMusic("album", album)}
                  >
                    <div>
                      <Artwork loading="lazy" src={picture(album)} alt="" />
                    </div>
                    <b lang={language(album.name)}>{album.name}</b>
                    <small>{year(album.date)}</small>
                  </button>
                ))}
              </div>
            ) : (
              <small>{data.albums ? "暂无专辑" : "专辑暂时无法加载"}</small>
            )}
          </>
        )}
      </section>
    );
  }
  const { player, thumbnail, retained } = usePlayerMotion(full);
  const file = source && sourceFile(source);
  const home = !view && page === "首页",
    // Keep the list mounted while browsing an artist and their releases.
    keepPlayer =
      full ||
      retained ||
      view?.returnTab ||
      previousViews.current.some((v) => v.returnTab),
    backdrop = view ? view.data : list,
    items = page === "最近播放" ? history : tracks;
  const navs = [
    ["首页", House],
    ["发现", Compass],
    ["我的歌单", Library],
    ["最近播放", History],
  ] as const;
  return (
    <div
      className={[
        "app",
        overlay && "desktop",
        small && "mini",
        idle && "cursor-idle",
        idle && playing && !recommending && "idle",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div ref={deck.host} hidden />
      <aside>
        <strong className="brand">Nora</strong>
        {navs.map(([name, Icon]) => (
          <button
            key={name}
            title={name}
            className={
              (!view && page === name ? "selected " : "") +
              (name === "我的歌单" ? "divider" : "")
            }
            onClick={() =>
              name === "我的歌单" && !user ? setLogin(true) : go(name)
            }
          >
            <Icon />
            <span>{name}</span>
          </button>
        ))}
        <div className="sideLists" inert={small}>
          {library.map((l) => (
            <button
              key={l.id}
              onClick={() => openList(l.id)}
              aria-current={!view && playlistId === l.id ? "page" : undefined}
            >
              <Artwork src={picture(l, 80)} loading="lazy" />
              <span lang={language(l.name)}>{l.name}</span>
            </button>
          ))}
        </div>
        <button
          title={small ? "展开侧栏" : "收起侧栏"}
          aria-label={small ? "展开侧栏" : "收起侧栏"}
          aria-expanded={!small}
          onClick={() => collapse((value) => !value)}
        >
          <PanelLeft />
          <span>收起侧栏</span>
        </button>
      </aside>
      <main ref={overlay ? null : main} className={home ? "home" : undefined}>
        {backdrop?.pic && (
          <div className="playlist-backdrop" aria-hidden="true">
            <Artwork key={backdrop.id} src={picture(backdrop)} alt="" />
          </div>
        )}
        <header>
          <button
            className="mobileHome"
            title={home ? "最近播放" : "首页"}
            onClick={() => go(home ? "最近播放" : "首页")}
          >
            {home ? <History /> : <House />}
          </button>
          <button
            className="mobileHome"
            title="我的歌单"
            onClick={() => (user ? go("我的歌单") : setLogin(true))}
          >
            <Library />
          </button>
          <button
            className="mobileHome"
            title="发现"
            onClick={() => go("发现")}
          >
            <Compass />
          </button>
          {!home && (
            <button
              title={
                view || libraryScroll !== null || returnToBrowse !== null
                  ? "返回上一页"
                  : "返回首页"
              }
              onClick={goBack}
            >
              <ChevronLeft />
            </button>
          )}
          <SearchBox search={search} suggest={suggest} />
          <button
            className="account"
            data-panel-trigger="account"
            aria-label={
              user === undefined ? "正在检查登录状态" : user?.name || "扫码登录"
            }
            disabled={user === undefined}
            onClick={() => (user ? setPanel("account") : setLogin(true))}
          >
            <UserRound />
            <span>
              {user === undefined ? "正在连接…" : user?.name || "扫码登录"}
            </span>
          </button>
          <button
            className="updates"
            title="播放设置"
            onClick={() => setModal("settings")}
          >
            <SlidersHorizontal />
          </button>
          <div className="window-tools">
            <Compact
              audio={media.current}
              track={current}
              playing={playing}
              lines={lines}
              toggle={toggle}
              step={step}
              cover={picture(current, 150)}
              notify={message}
              translated={zh}
            />
          </div>
          {window.openNoraUpdates && (
            <button
              className="updates"
              aria-label="应用更新"
              title="应用更新"
              onClick={() => window.openNoraUpdates?.()}
            >
              <Settings2 />
            </button>
          )}
        </header>
        <section className="page-body" ref={overlay ? main : null}>
          {browse && (
            <Discovery
              key={browse.key}
              query={browse.query}
              api={api}
              picture={picture}
              hidden={!!view || page === "歌单"}
              rows={(items) =>
                items.length > 180 ? (
                  <PlaylistRows count={items.length}>
                    {(start, limit) => rows(items, { start, limit })}
                  </PlaylistRows>
                ) : (
                  rows(items)
                )
              }
              open={(kind, item) =>
                kind === "list" ? openList(item.id) : openMusic(kind, item)
              }
            />
          )}
          {view ? (
            musicPage(view)
          ) : home ? (
            <div className="home-content">
              {!!candidates.length && !albums.length && (
                <div className="wall-pending" aria-hidden="true" />
              )}
              {albums.length > 0 && (
                <section
                  className="album-wall"
                  aria-label="专辑"
                  data-count={albums.length}
                >
                  {albums.map((t, i) => (
                    <article key={t.albumId || t.pic}>
                      <div className="album-art">
                        <button
                          className="open-album"
                          aria-label={"打开专辑 " + t.album}
                          onClick={() =>
                            openMusic(
                              "album",
                              { id: t.albumId, name: t.album },
                              t.id,
                            )
                          }
                        >
                          <Artwork
                            src={picture(t)}
                            wall={i === 0 && albums.length === 5 ? "hero" : "tile"}
                            alt=""
                          />
                        </button>
                        <button
                          className="play-album"
                          aria-label={"播放专辑 " + t.album}
                          title="播放专辑"
                          onClick={() => playAlbum(t)}
                        >
                          <Play fill="currentColor" />
                        </button>
                      </div>
                      <b>{albumLink(t)}</b>
                      <small>{byline(t)}</small>
                    </article>
                  ))}
                </section>
              )}
              <div className="heading">
                <h2>推荐单曲</h2>
              </div>
              <HomeSingles
                key={scope}
                tracks={singles}
                fetching={!picks || (!featuredReady && singles.length < 6)}
                rows={(tracks, onReady) =>
                  rows(tracks, { onReady, onPlay: startRecommendations })
                }
              />
            </div>
          ) : page === "我的歌单" ? (
            <section className="library">
              <div className="heading">
                <h2>我的歌单</h2>
                <button title="新建歌单" onClick={() => openEditor()}>
                  <Plus />
                </button>
                <button title="同步歌单" onClick={() => sync(true)}>
                  <RefreshCw />
                </button>
              </div>
              <div className="grid">{library.map(card)}</div>
            </section>
          ) : playlistId != null && (busy || list) ? (
            <PlaylistTransition
              key={playlistId}
              waiting={!list}
              count={items.length}
            >
              {(onReady, preview) =>
                list && (
                  <>
                    <div className="detail">
                      <Artwork src={picture(list)} onReady={onReady} />
                      <div>
                        <small>
                          {list.by} · {list.count} 首
                        </small>
                        <div className="playlist-title">
                          <h2 lang={language(list.name)}>{list.name}</h2>
                          <button
                            title="刷新歌曲列表"
                            disabled={refreshing}
                            onClick={() => openList(list.id, true)}
                          >
                            <RefreshCw />
                          </button>
                        </div>
                        <div className="playlist-actions">
                          <button
                            className="primary"
                            disabled={!items.length || busy}
                            onClick={() => startQueue(items, items[0])}
                          >
                            <Play fill="black" />
                            播放全部
                          </button>
                          <button
                            className="shuffle-list"
                            disabled={items.length < 2 || busy}
                            aria-label="随机播放歌单"
                            title="随机播放歌单"
                            onClick={() => startQueue(items, items[0], true)}
                          >
                            <Shuffle />
                            <span>随机播放</span>
                          </button>
                        </div>
                      </div>
                    </div>
                    <PlaylistRows count={items.length}>
                      {(start, limit) =>
                        rows(items, { start, limit, onReady, preview })
                      }
                    </PlaylistRows>
                    {error || (!busy && !items.length ? "暂无歌曲" : "")}
                  </>
                )
              }
            </PlaylistTransition>
          ) : browse && page !== "歌单" ? null : (
            <>
              <h2>{page}</h2>
              {rows(items)}
              {busy ? "加载中…" : error || (!items.length ? "暂无歌曲" : "")}
            </>
          )}
        </section>
      </main>
      {keepPlayer && current && (
        <div
          ref={player}
          className={full || retained ? "full" : undefined}
          hidden={!full && !retained}
          inert={!full}
        >
          {overlay && <div className="lyric-drag" aria-hidden="true" />}
          <div className="player-backdrop">
            <Artwork className="blur" src={picture(current)} />
          </div>
          <button className="back" onClick={() => expand(false)}>
            <ChevronDown />
            收起
          </button>
          <div className="cover">
            <div className="cover-art" key={current.id}>
              <Artwork src={picture(current, 800)} alt={current.album} />
            </div>
          </div>
          <div className={"song-pane" + (recommending ? " show-recs" : "")}>
            <div className="song-tabs" role="group" aria-label="播放页内容">
              <button
                aria-pressed={!recommending}
                onClick={() => setRecommending(false)}
              >
                歌词
              </button>
              <button
                aria-pressed={recommending}
                onClick={() => setRecommending(true)}
              >
                推荐
              </button>
            </div>
            <div className="lyric-pane" inert={recommending}>
              {lines.length ? (
                <LyricView
                  key={current.id}
                  lines={lines}
                  media={media}
                  zh={zh}
                  rom={rom}
                  jump={jump}
                  onBrowse={postpone}
                  language={language}
                />
              ) : (
                <div className="lyrics">{lyricMsg}</div>
              )}
            </div>
            <Recommendations
              key={scope + ":" + current.id + JSON.stringify(rules)}
              rules={rules}
              menu={showMenu}
              active={(full || retained) && recommending}
              visible={full && recommending}
              current={current}
              history={history}
              similar={similar}
              nextId={nextIds[0]}
              byline={byline}
              playNext={playNext}
              message={message}
              playNow={(t) => {
                void play(t, insertNext(t));
                setNextIds(nextIds.filter((id) => id !== t.id));
              }}
            />
          </div>
          <div
            className="languages"
            role="group"
            aria-label="歌词显示"
            inert={recommending}
          >
            <button
              title="翻译"
              aria-label="翻译"
              aria-pressed={zh}
              onClick={toggleTranslation}
            >
              <Languages aria-hidden="true" />
            </button>
            <button
              title="罗马音"
              aria-label="罗马音"
              aria-pressed={rom}
              onClick={toggleRomaji}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 19 7.5 5 13 19M4 14h7" />
                <path d="M15 9a4.5 4.5 0 0 1 0 6M18 5.5a9 9 0 0 1 0 13" />
              </svg>
            </button>
          </div>
        </div>
      )}
      <footer
        onClickCapture={(event) => {
          if (
            panel &&
            !(event.target as Element).closest("[data-panel-trigger]")
          )
            setPanel("");
        }}
      >
        <div
          className="now"
          onContextMenu={(e) => current && showMenu(e, current)}
        >
          {current && (
            <>
              <button
                className="track-hit"
                title={full ? "收起播放页" : "展开播放页"}
                aria-expanded={full}
                onClick={() => expand(!full)}
              >
                <span ref={thumbnail} className="now-art" aria-hidden="true">
                  <Artwork src={picture(current, 150)} />
                  {!full && <Maximize2 />}
                </span>
              </button>
              <span>
                <b lang={language(current.name)}>{current.name}</b>
                <small>{byline(current)}</small>
              </span>
              <button
                className="favorite"
                title={likes?.has(current.id) ? "取消喜欢" : "喜欢"}
                aria-pressed={!!likes?.has(current.id)}
                disabled={writing}
                onClick={() => editLibrary("like", current)}
              >
                <Heart
                  fill={likes?.has(current.id) ? "currentColor" : "none"}
                />
              </button>
            </>
          )}
        </div>
        <div className="center">
          <div className="controls">
            <button
              title="随机播放"
              className={originalOrder ? "chosen" : ""}
              aria-pressed={!!originalOrder}
              onClick={toggleShuffle}
            >
              <Shuffle />
            </button>
            <button title="上一首" onClick={() => step(-1)}>
              <SkipBack fill="currentColor" />
            </button>
            <button
              className="play"
              title={playing ? "暂停" : "播放"}
              onClick={toggle}
            >
              {playing ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
            </button>
            <button title="下一首" onClick={() => step(1)}>
              <SkipForward fill="currentColor" />
            </button>
            <button
              title="单曲循环"
              className={repeatOne ? "chosen" : ""}
              aria-pressed={repeatOne}
              onClick={() => {
                if (originalOrder) toggleShuffle();
                setRepeatOne(!repeatOne);
              }}
            >
              {repeatOne ? <Repeat1 /> : <Repeat />}
            </button>
          </div>
          <Progress
            media={media}
            total={total}
            jump={jump}
            start={resumeAt}
            scope={scope}
            id={song?.id}
          />
        </div>
        <div className="tools">
          <button
            className="badge"
            data-panel-trigger="quality"
            aria-expanded={panel === "quality"}
            title={
              source
                ? "当前音源 · " + sourceLabel(source, "details")
                : "播放音质"
            }
            onClick={() => setPanel(panel === "quality" ? "" : "quality")}
          >
            {loading
              ? "…"
              : (source?.trial ? "试听 · " : "") +
                (source ? sourceLabel(source) : levels[level])}
          </button>
          <button
            title="播放队列"
            data-panel-trigger="queue"
            aria-expanded={panel === "queue"}
            onClick={() => setPanel(panel === "queue" ? "" : "queue")}
          >
            <ListMusic />
          </button>
          <button
            title={sound.muted ? "取消静音" : "静音"}
            onClick={() => setVolume(sound.muted ? sound.level : 0)}
          >
            {volume ? <Volume2 /> : <VolumeX />}
          </button>
          <input
            aria-label="音量"
            style={fill(volume)}
            type="range"
            step=".01"
            max="1"
            value={volume}
            onChange={(e) => setVolume(+e.target.value)}
          />
        </div>
      </footer>
      {["queue", "account", "quality"].map((kind) => (
        <Popup
          key={kind}
          open={panel === kind}
          className="shade pop"
          ref={kind === panel ? activePanel : undefined}
          data-panel={kind}
          onClick={() => setPanel("")}
        >
          {panel === kind && (
            <section onClick={(e) => e.stopPropagation()}>
              <button
                className="close"
                aria-label="关闭"
                onClick={() => setPanel("")}
              >
                <X />
              </button>
              {panel === "queue" ? (
                <>
                  <div className="queue-head">
                    <h3>播放队列 · {currentQueue.length}</h3>
                    <button
                      title="清空播放队列"
                      disabled={!current}
                      onClick={() => clearQueue()}
                    >
                      <Trash2 />
                    </button>
                    <button
                      aria-label="推荐播放"
                      aria-pressed={radio}
                      disabled={!current}
                      title={
                        radio
                          ? previousQueue.current
                            ? "返回原队列"
                            : "关闭连续推荐"
                          : "切换到推荐队列"
                      }
                      onClick={toggleRadio}
                    >
                      <Sparkles />
                    </button>
                    <button
                      aria-label="随机播放队列"
                      aria-pressed={!!originalOrder}
                      disabled={currentQueue.length < 2}
                      title={originalOrder ? "恢复原顺序" : "随机播放队列"}
                      onClick={toggleShuffle}
                    >
                      <Shuffle />
                    </button>
                  </div>
                  <div className="queue-list" ref={queueRef}>
                    <PlaylistRows count={currentQueue.length}>
                      {(start, limit) =>
                        rows(currentQueue, {
                          start,
                          limit,
                          inQueue: true,
                          onPlay: (t) => void play(t, currentQueue),
                        })
                      }
                    </PlaylistRows>
                    {!currentQueue.length && <small>队列已清空</small>}
                  </div>
                </>
              ) : panel === "account" ? (
                <>
                  <h3>{user?.name}</h3>
                  <button
                    onClick={async () => {
                      try {
                        await api("logout");
                      } catch (error) {
                        message((error as Error).message);
                        return;
                      }
                      libraryRevision.current++;
                      clearQueue(false);
                      setRestored(null);
                      setHistory([]);
                      setLibrary([]);
                      setUser(null);
                      go("首页");
                    }}
                  >
                    <LogOut />
                    退出登录
                  </button>
                </>
              ) : (
                <>
                  <h3>播放音质</h3>
                  {Object.entries(levels).map(([key, label]) => (
                    <button
                      key={key}
                      className={level === key ? "chosen" : ""}
                      aria-pressed={level === key}
                      onClick={() => {
                        quality(key);
                        if (scope) void saveCache(scope + ":quality", key);
                        setPanel("");
                        if (song)
                          play(
                            song,
                            currentQueue,
                            key,
                            media.current?.getAttribute("src")
                              ? media.current.currentTime
                              : resumeAt,
                            playing || loading,
                          );
                      }}
                    >
                      <Disc3 />
                      {label}
                      {level === key && (
                        <Check className="tick" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                  <small className="source-info">
                    {file && (file.format || file.bitrate) ? (
                      <>
                        <span>{file.format}</span>
                        <span>{file.bitrate}</span>
                      </>
                    ) : !current ? (
                      "尚未选择歌曲"
                    ) : !source && (song ? loading : !previewFailed) ? (
                      "正在读取音源参数…"
                    ) : (
                      "暂无音源参数"
                    )}
                  </small>
                </>
              )}
            </section>
          )}
        </Popup>
      ))}
      <Login
        open={login}
        close={() => setLogin(false)}
        done={(u, remembered) => {
          setLogin(false);
          clearQueue(false);
          setRestored(null);
          setUser(u);
          if (!remembered) message("已登录，但未能保存，下次启动需重新扫码");
          go("我的歌单");
        }}
      />
      <Popup
        open={!!trackMenu}
        ref={menuRef}
        className="track-menu"
        role="menu"
        aria-label={trackMenu?.track.name}
        onContextMenu={(e) => e.preventDefault()}
      >
        {trackMenu && (
          <>
            <button
              role="menuitem"
              aria-disabled={trackMenu.track.id === current?.id}
              onClick={() => {
                setTrackMenu(undefined);
                playNext(trackMenu.track);
              }}
            >
              <ListStart />
              下一首播放
            </button>
            <button
              role="menuitem"
              disabled={writing}
              onClick={() => editLibrary("like", trackMenu.track)}
            >
              <Heart />
              {likes?.has(trackMenu.track.id) ? "取消喜欢" : "喜欢"}
            </button>
            <button role="menuitem" onClick={() => openEditor(trackMenu.track)}>
              <ListPlus />
              加入歌单
            </button>
            {trackMenu.inQueue && (
              <button
                role="menuitem"
                onClick={() => removeTrack(trackMenu.track)}
              >
                <Trash2 />
                移出队列
              </button>
            )}
            <button
              role="menuitem"
              onClick={() =>
                changeFilter(
                  "songs",
                  String(trackMenu.track.id),
                  trackMenu.track.name,
                )
              }
            >
              <ThumbsDown />
              不感兴趣
            </button>
            <button
              role="menuitem"
              onClick={() =>
                changeFilter(
                  "artists",
                  artistTag(trackMenu.track),
                  trackMenu.track.artists?.[0]?.name ||
                    trackMenu.track.artist.split(" / ")[0],
                )
              }
            >
              <Ban />
              屏蔽歌手<span>{trackMenu.track.artist.split(" / ")[0]}</span>
            </button>
          </>
        )}
      </Popup>
      <Popup
        open={!!modal}
        className="shade"
        onClick={() => !writing && setModal(undefined)}
      >
        {modal && (
          <section
            className="modal preferences"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-name"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="close"
              aria-label="关闭"
              disabled={writing}
              onClick={() => setModal(undefined)}
            >
              <X />
            </button>
            <h2 id="dialog-name">
              {modal === "settings"
                ? "播放设置"
                : modal === "create"
                  ? "新建私密歌单"
                  : "加入歌单"}
            </h2>
            {modal === "settings" ? (
              <>
                <label>
                  预取下一首
                  <input
                    type="checkbox"
                    checked={prefs.prefetch}
                    onChange={(e) =>
                      setPrefs({ ...prefs, prefetch: e.target.checked })
                    }
                  />
                </label>
                <label>
                  淡入淡出
                  <select
                    disabled={!prefs.prefetch}
                    value={prefs.fade}
                    onChange={(e) =>
                      setPrefs({ ...prefs, fade: Number(e.target.value) })
                    }
                  >
                    {[0, 2, 4, 6].map((n) => (
                      <option key={n} value={n}>
                        {n ? n + " 秒" : "关闭"}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  响度均衡
                  <input
                    type="checkbox"
                    checked={prefs.normalize}
                    onChange={(e) =>
                      setPrefs({ ...prefs, normalize: e.target.checked })
                    }
                  />
                </label>
                {(Object.keys(rules.songs).length > 0 ||
                  Object.keys(rules.artists).length > 0) && <h3>不再推荐</h3>}
                {(["songs", "artists"] as const).map((kind) =>
                  Object.entries(rules[kind]).map(([k, label]) => (
                    <button
                      className="restore"
                      key={kind + k}
                      onClick={() => changeFilter(kind, k)}
                    >
                      <b>
                        {kind === "songs" ? "单曲" : "歌手"} · {label}
                      </b>
                      恢复
                    </button>
                  )),
                )}
              </>
            ) : (
              <>
                {adding && (
                  <small>
                    {adding.name} · {adding.artist}
                  </small>
                )}
                {modal === "create" ? (
                  <>
                    <input
                      autoFocus
                      type="text"
                      aria-label="歌单名"
                      placeholder="输入歌单名"
                      maxLength={40}
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === "Enter" &&
                          !e.nativeEvent.isComposing &&
                          newName.trim()
                        )
                          void editLibrary("create-list", adding);
                      }}
                    />
                    <button
                      className="primary"
                      disabled={!newName.trim() || writing}
                      onClick={() => editLibrary("create-list", adding)}
                    >
                      {adding ? "创建并加入" : "创建歌单"}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="collection"
                      disabled={writing}
                      onClick={() => setModal("create")}
                    >
                      <Plus />
                      新建歌单
                    </button>
                    {library
                      .filter((l) => l.owned)
                      .map((l) => (
                        <button
                          className="collection"
                          disabled={writing}
                          key={l.id}
                          onClick={() => editLibrary("add-track", adding, l.id)}
                        >
                          <Artwork src={picture(l, 80)} loading="lazy" />
                          <b>{l.name}</b>
                        </button>
                      ))}
                  </>
                )}
              </>
            )}
          </section>
        )}
      </Popup>
      <Popup open={!!notice} className="toast" role="status">
        {notice}
      </Popup>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
