export type Artist = { id?: number; name: string };
export type Track = {
  id: number;
  name: string;
  pic: string;
  album: string;
  albumId?: number;
  artist: string;
  artists?: Artist[];
  dt: number;
};

type FetchTracks = (id: number) => Promise<Track[]>;
type Explore = (seed: Track, batch: number, limit: number) => Promise<Track[]>;

// One cache per account session. Share in-flight requests between the wall and player.
export function similarCache(load: FetchTracks): FetchTracks {
  const entries = new Map<number, Promise<Track[]>>();
  return (id) => {
    const hit = entries.get(id);
    if (hit) return hit;
    const request = load(id);
    entries.set(id, request);
    if (entries.size > 40) entries.delete(entries.keys().next().value!);
    function forget() {
      if (entries.get(id) === request) entries.delete(id);
    }
    void request.then((tracks) => {
      if (!tracks.length) forget();
    }, forget);
    return request;
  };
}

function artistKey(t: Track) {
  return (t.artists?.[0]?.name || t.artist.split(" / ")[0])
    .normalize("NFKC")
    .trim()
    .toLowerCase();
}

function songKey(t: Track) {
  // Different releases often have different NetEase IDs for the same song.
  const title = t.name
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /\s*[(\[][^)\]]*\b(?:remaster(?:ed)?|live|instrumental|off vocal|karaoke)\b[^)\]]*[)\]]$/i,
      "",
    )
    .replace(/\s+/g, "");
  return artistKey(t) + "\n" + title;
}

function albumKey(t: Track) {
  return t.albumId || t.pic || t.album;
}

function diverse(tracks: Track[], limit: number) {
  const artists = new Set<string>();
  const picks = tracks.filter((t) => {
    const key = artistKey(t);
    return !artists.has(key) && artists.add(key);
  });
  return [...picks, ...tracks.filter((t) => !picks.includes(t))].slice(
    0,
    limit,
  );
}

export async function homePicks(
  history: Track[],
  similar: FetchTracks,
  explore?: Explore,
) {
  const seeds = diverse(history.slice(0, 12), 3);
  const groups = await Promise.all(
    seeds.flatMap((t, i) => {
      const sources = [similar(t.id).catch(() => [])];
      if (explore && i < 2) sources.push(explore(t, 0, 3).catch(() => []));
      return sources;
    }),
  );
  const heard = new Set(history.map((t) => t.id));
  const titles = new Set(history.map(songKey));
  const seen = new Set(history.map(albumKey));
  const picks: Track[] = [];
  // Interleave the seeds so a single recent play cannot fill the whole wall.
  for (let i = 0; groups.some((group) => i < group.length); i++) {
    for (const group of groups) {
      const t = group[i];
      if (
        !t?.album ||
        !t.pic ||
        heard.has(t.id) ||
        titles.has(songKey(t)) ||
        seen.has(albumKey(t))
      )
        continue;
      seen.add(albumKey(t));
      titles.add(songKey(t));
      picks.push(t);
    }
  }
  const covers = diverse(picks, 8);
  const albums = covers.slice(0, 5);
  // Prefer songs from outside the wall, filling gaps from those albums only
  // when the history is too short to provide six independent discoveries.
  const wall = new Set(albums.map(albumKey));
  const tracks = rankTracks(groups, history, history);
  const queue = diverse(
    [
      ...tracks.filter((t) => !wall.has(albumKey(t))),
      ...tracks.filter((t) => wall.has(albumKey(t))),
    ],
    10,
  );
  return { albums, alternates: covers.slice(5), singles: queue.slice(0, 6), queue };
}

// The home page shows six tracks, but the player can use the whole selection.
// Keep the ranked prefix and only fall back to heard songs as a last resort.
export function starterQueue(picks: Track[], featured: Track[], history: Track[]) {
  const result = [...picks];
  for (const exclude of [history, []]) {
    if (result.length >= 10) break;
    const extra = rankTracks([featured], history, [...result, ...exclude]);
    result.push(...extra.slice(0, 10 - result.length));
  }
  return result;
}

// Keep the playing track and explicit next picks together when shuffling.
export function shuffleTracks(tracks: Track[], keep = 0) {
  const order = [...tracks];
  for (let i = order.length - 1; i > keep; i--) {
    const j = keep + Math.floor(Math.random() * (i - keep + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export async function extendQueue(
  queue: Track[], history: Track[], similar: FetchTracks, limit: number,
  fallback: Track[] = [], signal?: AbortSignal,
) {
  const seeds = diverse(queue.slice(-12).reverse(), 6);
  const groups: Track[][] = [];
  const excluded = [...queue, ...history.slice(0, 20)];
  let ranked: Track[] = [];
  for (let i = 0; i < seeds.length && ranked.length < limit; i += 3) {
    signal?.throwIfAborted();
    groups.push(...await Promise.all(
      seeds.slice(i, i + 3).map((t) => similar(t.id).catch(() => [])),
    ));
    ranked = rankTracks(groups, history, excluded, queue.slice(-2));
  }
  if (ranked.length < limit) {
    ranked.push(...rankTracks([fallback], history, [...excluded, ...ranked]));
  }
  return ranked.slice(0, limit);
}

// Boost familiar artists without letting recently played tracks dominate.
function rankTracks(
  groups: Track[][],
  history: Track[],
  exclude: Track[],
  prefix: Track[] = [],
) {
  const seen = new Set(exclude.map((t) => t.id));
  const titles = new Set(exclude.map(songKey));
  const recent = new Set(history.slice(0, 20).map((t) => t.id));
  const liked = new Set(history.map(artistKey));
  const candidates = groups.flatMap((group, source) =>
    group.map((t, index) => ({
      t,
      score:
        index +
        source * 0.25 +
        (recent.has(t.id) ? 8 : 0) -
        (liked.has(artistKey(t)) ? 1.5 : 0),
    })),
  );
  const ranked = candidates
    .sort((a, b) => a.score - b.score)
    .map(({ t }) => t)
    .filter((t) => {
      const key = songKey(t);
      if (seen.has(t.id) || titles.has(key)) return false;
      seen.add(t.id);
      titles.add(key);
      return true;
    });
  // Spend the first slots on distinct artists and albums. Relax the album
  // limit for soundtracks, then fill with spaced-out repeats if necessary.
  const picked: Track[] = [];
  const used = new Set(prefix.map(artistKey));
  const albums = new Set(prefix.map(albumKey));
  for (const t of ranked) {
    if (used.has(artistKey(t)) || albums.has(albumKey(t))) continue;
    picked.push(t);
    used.add(artistKey(t));
    albums.add(albumKey(t));
  }
  const rest = ranked.filter((t) => !picked.includes(t));
  for (const t of rest) {
    if (!used.has(artistKey(t))) {
      used.add(artistKey(t));
      picked.push(t);
    }
  }
  const limit = 20 - prefix.length;
  if (picked.length >= limit) return picked.slice(0, limit);
  // Place repeats in the widest gaps, keeping the strongest matches first.
  const repeats = rest
    .filter((t) => !picked.includes(t))
    .slice(0, limit - picked.length);
  for (const t of repeats) {
    const related = [...prefix, ...picked].flatMap((p, i) =>
      artistKey(p) === artistKey(t) || albumKey(p) === albumKey(t)
        ? [i - prefix.length]
        : [],
    );
    let position = picked.length;
    let best = -1;
    for (let i = picked.length; i >= 1; i--) {
      const gap = Math.min(...related.map((j) => (j < i ? i - j - 1 : j - i)));
      if (gap > best) {
        position = i;
        best = gap;
      }
    }
    picked.splice(position, 0, t);
  }
  return picked;
}

// The first matches can preload their covers while other requests extend the list.
// On refresh, explore a different set of neighbors and avoid the last batch.
export async function recommend(
  current: Track,
  history: Track[],
  similar: FetchTracks,
  artistSongs: FetchTracks,
  batch: number,
  previous: Track[],
  showFirst: (tracks: Track[]) => void,
  signal?: AbortSignal,
  explore?: Explore,
  earlier: Track[] = [],
) {
  const artistId = current.artists?.[0]?.id;
  const discoveries =
    explore?.(current, batch, 7).catch(() => []) ?? Promise.resolve([]);
  let failed = false;
  const matches = await similar(current.id).catch(() => {
    failed = true;
    return [];
  });
  signal?.throwIfAborted();
  const direct = rankTracks([matches], history, [current]);
  const exclude = [current, ...previous, ...earlier];
  const freshDirect = rankTracks([direct], history, exclude);
  const first = explore ? freshDirect.slice(0, 3) : freshDirect;
  if (!batch && first.length) showFirst(first);
  if (first.length >= 20) return first.slice(0, 20);

  // Start with close neighbors. On later batches retain an anchor from
  // the original matches and explore two songs from the previous page.
  const neighbors = direct.slice(batch * 3, batch * 3 + 3);
  if (batch && !neighbors.length) {
    if (direct.length) neighbors.push(direct[batch % direct.length]);
    const fresh = previous.filter((p) => !direct.some((t) => t.id === p.id));
    neighbors.push(...diverse(fresh, 2));
  }
  const sources = neighbors.map((t) => similar(t.id));
  if (artistId && neighbors.length < 3) sources.push(artistSongs(artistId));
  const [results, external] = await Promise.all([
    Promise.allSettled(sources),
    discoveries,
  ]);
  signal?.throwIfAborted();
  const groups = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  const extras = rankTracks(
    [external, ...groups, freshDirect.slice(first.length)],
    history,
    [...exclude, ...first],
    first,
  );
  if (
    !first.length &&
    !extras.length &&
    (failed || sources.length) &&
    !groups.length
  )
    throw Error("推荐暂时无法加载");
  return [...first, ...extras].slice(0, 20);
}
