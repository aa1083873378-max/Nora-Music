import { test } from "node:test";
import assert from "node:assert/strict";
import { createExplorer } from "../listenbrainz.mjs";
import { homePicks, recommend } from "../recommendations.ts";

const uuid = "aaaaaaaa-2222-4444-8888-eeeeeeeeeeee";
const seed = { artist: "原作者", title: "原曲" };
const track = (id, artist = "歌手" + id, name = "歌" + id) => ({
  id,
  name,
  artist,
  artists: [{ name: artist, id }],
  dt: 120000,
  album: "专辑" + id,
  albumId: id,
  pic: "pic" + id,
});
const record = (i) => ({
  artist_credit_name: "歌手" + i,
  recording_name: "歌" + i,
  release_name: "专辑" + i,
});
function fixture(rows, artists = [], urls = []) {
  return async (raw) => {
    const url = new URL(raw);
    assert.equal(url.origin, "https://labs.api.listenbrainz.org");
    urls.push(url);
    switch (url.pathname) {
      case "/acr-lookup/json":
        return [{ recording_mbid: uuid, artist_mbids: [uuid] }];
      case "/similar-recordings/json":
        return rows;
      case "/similar-artists/json":
        return artists;
      default:
        assert.fail(raw);
    }
  };
}

test("public lookups use only track metadata, match exact credits and prefer the correct release", async () => {
  const urls = [];
  const explore = createExplorer(
    async (q) => {
      if (q === "歌1 歌手1")
        return [
          track(2, "歌手1", "歌1 (Live)"),
          track(3, "翻唱", "歌1"),
          track(4, "歌手1", "歌1"),
          track(1),
        ];
      return [track(7, "其他人", "歌2")];
    },
    fixture([record(1), record(2)], [], urls),
  );
  const input = { ...seed, cookie: "not forwarded", uid: 123 };
  const [a, b] = await Promise.all([explore(input), explore(input)]);
  assert.deepEqual(a, [track(1)]);
  assert.deepEqual(a, b);
  assert.equal(urls.length, 2);
  assert.deepEqual(Object.fromEntries(urls[0].searchParams), {
    artist_credit_name: seed.artist,
    recording_name: seed.title,
  });
  assert.equal(urls[1].searchParams.get("recording_mbids"), uuid);
});

test("discovery rotates artists and samples lower-ranked results without flooding search", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => record(i));
  rows.unshift(...Array.from({ length: 10 }, () => record(0)));
  let running = 0,
    max = 0;
  const explore = createExplorer(async (q) => {
    max = Math.max(max, ++running);
    await new Promise((r) => setTimeout(r, 4));
    running--;
    return [track(Number(q.match(/\d+/)[0]))];
  }, fixture(rows));
  const [first, next] = await Promise.all([
    explore({ ...seed, limit: 7 }),
    explore({ ...seed, batch: 1, limit: 7 }),
  ]);
  assert.equal(first.length, 7);
  assert.equal(new Set([...first, ...next].map((t) => t.artist)).size, 14);
  assert.ok(first.some((t) => t.id >= 20));
  assert.ok(first.some((t) => t.id < 5));
  assert.ok(max <= 3);
});

test("artist fallback uses verified artist credits when recording links are empty", async () => {
  const explore = createExplorer(
    async () => [track(3), track(9)],
    fixture([], [{ name: "歌手9" }]),
  );
  assert.deepEqual(await explore(seed), [track(9)]);
});

test("combined recommendations keep fast results stable and suppress prior batches and alternate releases", async () => {
  const source = async (id) =>
    id === 1 ? [track(2), track(3), track(4), track(5)] : [track(7)];
  const extra = async () => [
    track(202, "歌手2", "歌2 (Remastered)"),
    track(8),
    track(9),
    track(10),
  ];
  let first;
  const mixed = await recommend(
    track(1),
    [],
    source,
    async () => [],
    0,
    [],
    (rows) => (first = rows),
    undefined,
    extra,
    [track(9)],
  );
  assert.deepEqual(mixed.slice(0, first.length), first);
  assert.deepEqual(
    new Set(mixed.map((t) => t.id)),
    new Set([2, 3, 4, 5, 7, 8, 10]),
  );
  const offline = async () => {
    throw Error("offline");
  };
  const local = await recommend(
    track(1),
    [],
    source,
    async () => [],
    0,
    [],
    () => {},
    undefined,
    offline,
  );
  assert.equal(local.length, 5);
  const remote = await recommend(
    track(1),
    [],
    offline,
    offline,
    0,
    [],
    () => {},
    undefined,
    extra,
  );
  assert.equal(remote.length, 4);
  const home = await homePicks([track(1)], source, extra);
  assert.ok(home.albums.some((t) => t.id === 8));
  assert.ok(home.singles.some((t) => t.id === 10));
});
