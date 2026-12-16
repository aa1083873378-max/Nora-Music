import { test } from "node:test";
import assert from "node:assert/strict";
import { createMusicApi } from "../music-api.mjs";
import { musicStore } from "../shared.mjs";
const body = (value) => ({ body: { code: 200, ...value } });
const song = (id) => ({
  id,
  name: "T" + id,
  ar: [{ id: 5, name: "Artist" }],
  al: { name: "Album", id: 19 },
  dt: 30000,
});
test("playlist pages share a cursor; refresh, a second list and sign-out isolate snapshots", async () => {
  let calls = 0;
  const api = createMusicApi({
    playlist_detail: ({ id }) => {
      calls++;
      return body({
        playlist: {
          id,
          name: "List " + calls,
          trackIds: Array.from({ length: 301 }, (_, n) => ({ id: n + 1 })),
          tracks: [song(1)],
        },
      });
    },
    song_detail: ({ ids }) =>
      body({
        songs: ids
          .split(",")
          .map((n) => song(+n))
          .reverse(),
      }),
  });
  const { cursor } = await api.run("list", { id: 1, offset: 0 });
  const page = await api.run("list", { id: 1, offset: 100, cursor });
  assert.equal(page.tracks[0].id, 101);
  assert.equal(page.tracks.at(-1).id, 200);
  assert.equal(calls, 1);
  assert.equal(
    (await api.run("list", { id: 2, offset: 100, cursor })).list.name,
    "List 2",
  );
  assert.equal(
    (await api.run("list", { id: 1, offset: 0, cursor })).list.name,
    "List 3",
  );
  await api.run("logout", {});
  assert.equal(
    (await api.run("list", { id: 1, offset: 200, cursor })).list.name,
    "List 4",
  );
});

test("account changes prevent stale writes; favorites and private playlists use the expected upstream types", async () => {
  const writes = [];
  const api = createMusicApi({
    login_qr_key: () => body({ data: { unikey: "test" } }),
    login_qr_create: () =>
      body({ data: { qrurl: "https://example.invalid/" } }),
    login_qr_check: () => body({ code: 803, cookie: "MUSIC_U=mock" }),
    login_status: () =>
      body({ data: { profile: { userId: 99, nickname: "Mock" } } }),
    user_playlist: () =>
      body({
        playlist: [
          { id: 1, creator: { userId: 99 }, specialType: 5 },
          { id: 2, creator: { userId: 99 } },
          { id: 3, creator: { userId: 88 } },
        ],
      }),
    likelist: ({ uid }) => body({ ids: [uid] }),
    like: ({ id, like }) => {
      writes.push([id, like]);
      return body({});
    },
    playlist_create: ({ name, privacy }) => {
      writes.push([name, privacy]);
      return body({ playlist: { name, id: 15 } });
    },
    playlist_tracks: ({ op, pid, tracks }) => {
      writes.push([op, pid, tracks]);
      return body({ body: { code: 200 } });
    },
  });
  const like = { account: 99, id: 33, like: true };
  await assert.rejects(api.run("like", like));
  await api.run("check", await api.run("qr", {}));
  await assert.rejects(api.run("like", { ...like, account: 98 }));
  await assert.rejects(api.run("like", { ...like, like: "false" }));
  const lists = await api.run("library", {});
  assert.deepEqual(
    lists.map((l) => l.owned),
    [false, true, false],
  );
  assert.ok(lists[0].favorites);
  assert.deepEqual(await api.run("likes", {}), [99]);
  await api.run("like", like);
  await api.run("like", { ...like, like: false });
  const list = await api.run("create-list", { account: 99, name: " Travel " });
  await api.run("add-track", { account: 99, id: 44, pid: list.id });
  await api.run("logout", {});
  await assert.rejects(
    api.run("add-track", { account: 99, id: 55, pid: list.id }),
  );
  assert.deepEqual(writes, [
    [33, "true"],
    [33, "false"],
    ["Travel", 10],
    ["add", 15, "44"],
  ]);
});

test("bounded startup leaves large lists readable and permits invalidation after editing", () => {
  const store = musicStore(":memory:");
  const key = "1:playlist:14";
  store("1", { key, op: "write", data: { tracks: ["x".repeat(700000)] } });
  store("1", { key: "1:quality", op: "write", data: "hires" });
  const { entries } = store("1", {
    key: "1:library",
    op: "read",
    preload: true,
  });
  assert.deepEqual(
    entries.map((v) => v.key),
    ["1:quality"],
  );
  store("1", { key, op: "expire" });
  const old = store("1", { key, op: "read" });
  assert.equal(old.data.tracks[0].length, 700000);
  assert.equal(old.saved, 0);
});
