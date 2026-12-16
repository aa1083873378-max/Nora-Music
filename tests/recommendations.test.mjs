import { test } from "node:test";
import assert from "node:assert/strict";
import { extendQueue, homePicks, recommend, similarCache, starterQueue } from "../recommendations.ts";
import { createMusicApi } from "../music-api.mjs";

function track(id, artist = "Artist " + id) {
  return {
    id,
    name: "Song " + id,
    artist,
    artists: [{ id, name: artist }],
    albumId: id,
    album: "Album " + id,
    pic: "image-" + id,
    dt: 150000,
  };
}
test("similar maps NetEase credits, cover and duration, excluding blocked tracks and the seed", async () => {
  const item = track(4);
  const song = {
    id: item.id,
    name: item.name,
    artists: item.artists,
    album: { id: 4, name: item.album, picUrl: item.pic },
    duration: item.dt,
  };
  const api = createMusicApi({
    simi_song({ id }) {
      return {
        body: {
          songs: [
            { ...song, id },
            song,
            { ...song, id: 5, privilege: { st: -1 } },
          ],
        },
      };
    },
  });
  assert.deepEqual(await api.run("similar", { id: 1 }), [item]);
  await assert.rejects(api.run("similar", { id: "bad" }));
});

test("album suggestions spread seeds and exclude recently heard releases", async () => {
  const queried = [];
  const history = [track(1, "A"), track(2, "A"), track(3, "B"), track(4, "C")];
  const { albums, singles } = await homePicks(history, async (id) => {
    queried.push(id);
    if (id === 4) throw Error();
    return [
      { ...track(99), albumId: 1 },
      track(id + 10),
      track(21),
      track(id + 30),
    ];
  });
  assert.deepEqual(queried, [1, 3, 4]);
  assert.deepEqual(
    albums.map((t) => t.id),
    [11, 13, 21, 31, 33],
  );
  assert.equal(singles[0].id, 99);
  assert.equal(new Set(singles.map((t) => t.id)).size, 6);
});

test("home singles skip history and prefer albums outside the wall without additional requests", async () => {
  let calls = 0;
  const { albums, singles, queue } = await homePicks([track(1)], async () => {
    calls++;
    return [track(1), ...Array.from({ length: 12 }, (_, i) => track(i + 2))];
  });
  assert.equal(calls, 1);
  assert.equal(queue.length, 10);
  assert.deepEqual(queue.slice(0, 6), singles);
  assert.deepEqual(
    albums.map((t) => t.id),
    [2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    singles.map((t) => t.id),
    [7, 8, 9, 10, 11, 12],
  );
});

test("radio fills missing slots, filters repeats and survives unavailable sources", async () => {
  const pool = Array.from({ length: 15 }, (_, i) => track(i + 1));
  const queue = starterQueue([track(3), track(2)], pool, [track(1)]);
  assert.equal(new Set(queue.map((t) => t.id)).size, 10);
  assert.deepEqual(queue.slice(0, 2), [track(3), track(2)]);
  assert.ok(!queue.some((t) => t.id === 1));
  const alternate = { ...track(3), id: 99, name: "Song 3 (Live)" };
  const extra = await extendQueue(queue, [track(1)], async (id) => {
    if (id % 2) throw Error();
    return [alternate, track(2), track(1), track(20)];
  }, 4, pool);
  assert.deepEqual(extra.map((t) => t.id), [20, 12, 13, 14]);
  assert.deepEqual(await extendQueue(queue, [], async () => [], 10), []);
});

test("recommendations stream direct matches, deduplicate, and replace the batch", async () => {
  const current = track(10);
  const history = [track(1), track(9, "B")];
  const direct = [
    track(1),
    track(2),
    track(3, "B"),
    track(2),
    current,
    track(4),
    track(5),
  ];
  const similar = async (id) =>
    id === 10 ? direct : [current, track(99), track(id + 10), track(4)];
  let initial;
  const first = await recommend(
    current,
    history,
    similar,
    async () => [],
    0,
    [],
    (items) => {
      initial = items;
    },
  );
  assert.deepEqual(
    initial.map((t) => t.id),
    [3, 2, 4, 5, 1],
  );
  assert.deepEqual(first.slice(0, initial.length), initial);
  const ids = new Set(first.map((t) => t.id));
  assert.equal(ids.size, first.length);
  assert.ok(!ids.has(10));
  const second = await recommend(
    current,
    history,
    similar,
    async () => Array.from({ length: 60 }, (_, i) => track(i + 50)),
    1,
    first,
    () => assert.fail(),
  );
  assert.equal(second.length, 20);
  assert.ok(second.every((t) => !ids.has(t.id)));
});

test("shared lookup retries transient failures, and stale songs don't spawn extra lookups", async () => {
  const calls = [];
  const similar = similarCache(async (id) => {
    calls.push(id);
    if (calls.length === 1) throw Error();
    return [track(id + 1)];
  });
  await assert.rejects(similar(1));
  await Promise.all([similar(1), similar(1)]);
  const controller = new AbortController();
  const result = recommend(
    track(1),
    [],
    similar,
    async () => [],
    0,
    [],
    () => assert.fail(),
    controller.signal,
  );
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(calls, [1, 1]);
});
