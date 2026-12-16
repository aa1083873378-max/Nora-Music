const origin = "https://labs.api.listenbrainz.org";
const recordings =
  "session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30_top_n_listeners_1000";
const artists =
  "session_based_days_1800_session_300_contribution_3_threshold_10_limit_100_filter_True_skip_30";

async function getJSON(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(3500),
    redirect: "error",
    credentials: "omit",
    headers: { Accept: "application/json", "User-Agent": "Nora-Music/1.0" },
  });
  if (!response.ok) throw Error("ListenBrainz unavailable");
  return response.json();
}

// Keep the public candidate lists and anonymous search results in memory only.
// Coalesce concurrent lookups, but never retain a rejected request.
function cached(load, capacity) {
  const entries = new Map();
  return (key) => {
    const hit = entries.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = load(key);
    entries.set(key, { value, until: Date.now() + 30 * 60_000 });
    if (entries.size > capacity) entries.delete(entries.keys().next().value);
    void value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

function normalize(s) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・·’'‐‑–—-]/gu, "");
}
const valid = (text) =>
  typeof text === "string" && text.trim() && text.length <= 150;
const mbid = (id) =>
  typeof id === "string" &&
  /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);

async function lookup(get, key) {
  const [artist, title] = JSON.parse(key);
  const query = async (path, params) => {
    const url = new URL("/" + path + "/json", origin);
    for (const [name, value] of Object.entries(params))
      url.searchParams.set(name, value);
    const data = await get(url.href);
    if (!Array.isArray(data)) throw Error("Invalid ListenBrainz response");
    return data;
  };
  const results = await query("acr-lookup", {
    artist_credit_name: artist,
    recording_name: title,
  });
  const seed = results.find((r) => mbid(r?.recording_mbid));
  if (!seed) return [];
  const rows = await query("similar-recordings", {
    recording_mbids: seed.recording_mbid,
    algorithm: recordings,
  });
  const pool = rows
    .filter(
      (r) =>
        valid(r?.recording_name) &&
        valid(r.artist_credit_name) &&
        r.recording_mbid !== seed.recording_mbid,
    )
    .map((r) => ({
      artist: r.artist_credit_name,
      title: r.recording_name,
      album: r.release_name,
    }));
  // Soundtracks often have an artist graph even without recording-level data.
  if (!pool.length && mbid(seed.artist_mbids?.[0])) {
    const related = await query("similar-artists", {
      artist_mbids: seed.artist_mbids[0],
      algorithm: artists,
    });
    for (const r of related) if (valid(r?.name)) pool.push({ artist: r.name });
  }
  return pool;
}

// Mix close matches with discoveries farther down the chart. Split by artist
// first so acts with many hits cannot take all the available search slots.
function sample(pool, artist, title, batch, limit) {
  const byArtist = new Map();
  for (const item of pool) {
    const key = normalize(item.artist);
    if (!key || key === normalize(artist)) continue;
    if (!byArtist.has(key)) byArtist.set(key, []);
    byArtist.get(key).push(item);
  }
  const groups = [...byArtist.values()];
  const offset =
    Math.floor(Date.now() / 86400000) +
    Array.from(title).reduce((sum, c) => sum + c.codePointAt(0), 0);
  const picked = [];
  // Two closer artists for every discovery from the last third.
  const split = Math.ceil((groups.length * 2) / 3);
  const close = groups.slice(0, split),
    far = groups.slice(split);
  // Keep a strong anchor: rotate the head separately from the long tail.
  const anchors = close.splice(0, 5);
  const rotate = (list) =>
    list.length && list.push(...list.splice(0, offset % list.length));
  rotate(anchors);
  rotate(close);
  rotate(far);
  close.unshift(...anchors);
  for (let i = 0; i < groups.length; i++) {
    const list = i % 3 === 2 ? far : close;
    const index = i % 3 === 2 ? Math.floor(i / 3) : i - Math.floor(i / 3);
    const songs = list[index];
    picked.push(songs[(offset + batch) % songs.length]);
  }
  if (!picked.length) return [];
  const start = (batch * limit) % picked.length;
  return [...picked.slice(start), ...picked.slice(0, start)].slice(0, limit);
}

function match(item, tracks, batch) {
  const artist = normalize(item.artist);
  const exact = tracks.filter(
    (t) =>
      t.artists?.some((a) => normalize(a.name) === artist) &&
      (!item.title || normalize(t.name) === normalize(item.title)),
  );
  if (!exact.length) return;
  if (!item.title) {
    const lead = exact.filter((t) => normalize(t.artists[0].name) === artist);
    const choices = lead.length ? lead : exact;
    return choices[batch % Math.min(4, choices.length)];
  }
  // Prefer the original release over a compilation. No fuzzy title matching:
  // a cover, a live version or a namesake is worse than skipping a suggestion.
  return (
    exact.find(
      (t) => valid(item.album) && normalize(t.album) === normalize(item.album),
    ) || exact[0]
  );
}

export function createExplorer(search, get = getJSON) {
  const candidates = cached((key) => lookup(get, key), 64);
  // Share three search slots across home seeds and rapid track changes.
  const slots = Array.from({ length: 3 }, () => Promise.resolve());
  const find = cached((query) => {
    const slot = slots.shift();
    const pending = slot.then(() => search(query));
    slots.push(pending.catch(() => {}));
    return pending;
  }, 300);
  return async ({ artist, title, batch = 0, limit = 6 }) => {
    if (
      !valid(artist) ||
      !valid(title) ||
      !Number.isSafeInteger(batch) ||
      batch < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 8
    )
      return [];
    const result = [];
    let expired = false;
    async function run() {
      const pool = await candidates(JSON.stringify([artist, title]));
      const chosen = sample(pool, artist, title, batch, limit);
      let next = 0;
      async function worker() {
        while (!expired && next < chosen.length) {
          const index = next++;
          const item = chosen[index];
          const tracks = await find(
            [item.title, item.artist].filter(Boolean).join(" "),
          ).catch(() => []);
          result[index] = match(item, tracks, batch);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(3, chosen.length) }, worker),
      );
    }
    // Return partial matches on slow networks rather than holding the player.
    let timer;
    try {
      await Promise.race([
        run(),
        new Promise((resolve) => {
          timer = setTimeout(resolve, 4500);
        }),
      ]);
    } finally {
      expired = true;
      clearTimeout(timer);
    }
    return result.filter(Boolean);
  };
}
