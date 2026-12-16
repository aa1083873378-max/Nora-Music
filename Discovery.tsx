import { useEffect, useRef, useState } from "react";
import { Artwork } from "./Artwork";
import type { Track } from "./recommendations";
type Card = {
  id: number;
  name: string;
  pic: string;
  by?: string;
  count?: number;
};
type Entry = Card | Track;
type Kind =
  "songs" | "albums" | "artists" | "playlists" | "new-albums" | "charts";
const searchTabs = {
  songs: "单曲",
  artists: "歌手",
  albums: "专辑",
  playlists: "歌单",
};
const discoverTabs = { "new-albums": "新发行", charts: "排行榜" };

export function Discovery({
  query,
  api,
  rows,
  open,
  picture,
  hidden,
}: {
  query?: string;
  api: <T>(action: string, params?: object) => Promise<T>;
  rows: (tracks: Track[]) => React.ReactNode;
  open: (kind: "album" | "artist" | "list", item: Card) => void;
  picture: (item: Card) => string;
  hidden: boolean;
}) {
  const [kind, tab] = useState<Kind>(query ? "songs" : "new-albums");
  const [items, setItems] = useState<Entry[]>([]);
  const [busy, wait] = useState(true);
  const [error, notify] = useState("");
  const [more, next] = useState(false);
  const offset = useRef(0);
  const ticket = useRef(0);
  async function load() {
    const seq = ++ticket.current;
    wait(true);
    notify("");
    try {
      const response = query
        ? await api<Entry[] | { items: Entry[]; more: boolean }>("search", {
            q: query,
            kind,
            offset: offset.current,
          })
        : await api<Card[]>(kind);
      if (seq !== ticket.current) return;
      const page = Array.isArray(response) ? response : response.items;
      const ids = new Set(items.map((i) => i.id));
      const added = page.filter((i) => !ids.has(i.id) && ids.add(i.id));
      offset.current += page.length;
      setItems([...items, ...added]);
      next(!Array.isArray(response) && response.more && added.length > 0);
    } catch (e) {
      if (seq === ticket.current) notify((e as Error).message);
    } finally {
      if (seq === ticket.current) wait(false);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      ticket.current++;
    };
  }, [kind]);
  const target =
    kind === "charts" || kind === "playlists"
      ? "list"
      : kind === "artists"
        ? "artist"
        : "album";
  // Keep result data and pagination when opening an artist or album.
  if (hidden) return null;
  return (
    <section className="discovery">
      <h2>{query ? "搜索 · " + query : "发现"}</h2>
      <div
        className="segments"
        role="group"
        aria-label={query ? "搜索分类" : "发现分类"}
      >
        {Object.entries(query ? searchTabs : discoverTabs).map(
          ([key, label]) => (
            <button
              key={key}
              aria-pressed={key === kind}
              onClick={() => {
                if (key === kind) return;
                ticket.current++;
                tab(key as Kind);
                setItems([]);
                next(false);
                offset.current = 0;
              }}
            >
              {label}
            </button>
          ),
        )}
      </div>
      {kind === "songs" ? (
        rows(items as Track[])
      ) : (
        <div className={"grid " + kind}>
          {(items as Card[]).map((t) => (
            <button key={t.id} className="card" onClick={() => open(target, t)}>
              <div>
                <Artwork loading="lazy" src={picture(t)} />
              </div>
              <b>{t.name}</b>
              <small>{t.by || (t.count != null ? t.count + " 首" : "")}</small>
            </button>
          ))}
        </div>
      )}
      <div className="pager">
        {busy ? "正在加载…" : error || (!items.length ? "暂无结果" : "")}
        {!busy && (error || more) && (
          <button onClick={load}>{error ? "重试" : "加载更多"}</button>
        )}
      </div>
    </section>
  );
}
