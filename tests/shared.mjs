import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";
let app;
const server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
await once(server, "listening");
const host = "127.0.0.1:" + server.address().port;
const url = "http://" + host + "/";
const wrap = (body) => ({ body });
const playlists = Array.from({ length: 30 }, (_, i) => ({
  id: 9 + i,
  name: "Demo list " + i,
  coverImgUrl: "data:,",
  trackCount: 1,
}));
const song = {
  id: 12,
  name: "Test track",
  ar: [
    { id: 1, name: "Artist" },
    { id: 2, name: "Guest singer" },
  ],
  al: { id: 5, name: "Release", picUrl: "data:," },
  dt: 2000,
};
app = createApp(
  {
    login_qr_key: () => wrap({ data: { unikey: "test" } }),
    login_qr_create: () =>
      wrap({ data: { qrurl: "https://music.163.com/login?codekey=test" } }),
    login_qr_check: () => wrap({ code: 803, cookie: "MUSIC_U=mock" }),
    login_status: () =>
      wrap({ data: { profile: { userId: 85, nickname: "Shared demo" } } }),
    user_playlist: () => wrap({ playlist: playlists }),
    playlist_detail: ({ id }) =>
      wrap({
        playlist: {
          ...playlists.find((l) => l.id === Number(id)),
          tracks: [song],
          trackIds: [{ id: song.id }],
        },
      }),
    top_playlist: () => wrap({ playlists: [] }),
    song_detail: ({ ids }) => {
      if (ids === "71")
        return wrap({
          songs: [{ ...song, id: 71, al: { ...song.al, id: 7 } }],
        });
      return wrap({
        songs: ids
          .split(",")
          .map((_, i) =>
            i === 0
              ? song
              : {
                  ...song,
                  id: 12 + i,
                  al: { ...song.al, id: 20 + i, name: "Album " + i },
                },
          ),
      });
    },
    artists: ({ id }) =>
      wrap({
        artist: song.ar.find((a) => a.id === id),
        hotSongs: Array.from({ length: 12 }, (_, id) => ({ ...song, id })),
      }),
    artist_songs: ({ offset, limit }) =>
      wrap({
        songs: Array.from(
          { length: Math.min(limit, 105 - offset) },
          (_, i) => ({ ...song, id: offset + i }),
        ),
        more: offset + limit < 105,
      }),
    artist_album: () =>
      wrap({ hotAlbums: [{ id: 5, name: "Release", picUrl: "data:," }] }),
    album: ({ id }) =>
      wrap({
        album: {
          id,
          name: id === 7 ? "Cached release" : "Release",
          artists: song.ar,
          picUrl: "data:,",
        },
        songs: [song],
      }),
    lyric_new: () => wrap({ lrc: { lyric: "[00:00]Hello" } }),
  },
  host,
  ":memory:",
);
const b = await chromium.launch({ channel: "chrome" });
try {
  const a = await b.newPage(),
    other = await b.newPage();
  for (const page of [a, other]) {
    page.setDefaultTimeout(8000);
    await page.route("**/api/explore", (route) => route.fulfill({json: []}));
    await page.goto(url);
    await page.waitForSelector(".album-wall");
  }
  const wall = a.locator(".album-wall article");
  assert.equal(await wall.count(), 5);
  const albumNames = (page) => page.locator(".album-wall b").allTextContents();
  const guestAlbums = await albumNames(a);
  const large = await wall.first().boundingBox();
  const small = await wall.nth(1).boundingBox();
  assert.ok(large.width > 2 * small.width && large.y === small.y);
  await wall.first().locator(".open-album").click();
  await a.locator(".music-page h1").filter({ hasText: "Release" }).waitFor();
  await a.click('[title="返回上一页"]');
  await a.waitForSelector(".album-wall");
  await a.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open("nidal-v1");
      req.onsuccess = () => resolve(req.result);
    });
    const tx = db.transaction("music", "readwrite");
    tx.objectStore("music").put(
      {
        saved: Date.now(),
        data: [
          {
            id: 71,
            name: "Old track",
            pic: "data:,",
            dt: 2000,
            artist: "Artist / Guest singer",
            album: "Cached release",
          },
        ],
      },
      "85:history",
    );
    await new Promise((r) => (tx.oncomplete = r));
    db.close();
  });
  await a.click(".account");
  await other.getByText("Shared demo", { exact: true }).waitFor();
  await other
    .locator(".album-wall .album-link")
    .first()
    .filter({ hasText: "Cached release" })
    .waitFor();
  assert.equal(await other.getByText("Old track", { exact: true }).count(), 0);
  await other.click("aside [title=最近播放]");
  await other.getByText("Old track", { exact: true }).waitFor();
  await other.locator("main .row .album-link").click();
  await other
    .locator(".music-page h1")
    .filter({ hasText: "Cached release" })
    .waitFor();
  await other.click('[title="返回上一页"]');
  // Old cached credits and new multi-artist credits must resolve independently.
  await other.locator("main .row .artist-link").nth(1).click();
  await other
    .locator(".music-page h1")
    .filter({ hasText: "Guest singer" })
    .waitFor();
  assert.equal(await other.locator(".music-page .row").count(), 10);
  await other.getByRole("button", { name: "查看全部歌曲" }).click();
  await other.locator(".music-page .row").nth(104).waitFor();
  assert.equal(await other.locator(".music-page .card").count(), 0);
  const album = other.locator(".music-page .row .album-link").nth(80);
  await album.focus();
  const scroll = await other.locator("main").evaluate((m) => m.scrollTop);
  assert.ok(scroll > 0);
  await album.press("Space");
  await other
    .locator(".music-page h1")
    .filter({ hasText: "Release" })
    .waitFor();
  await other.click('[title="返回上一页"]');
  await other.waitForFunction(
    (y) => document.querySelector("main").scrollTop === y,
    scroll,
  );
  await other.click('[title="返回上一页"]');
  assert.equal(await other.locator(".music-page .row").count(), 10);
  await other.click(".music-page .card");
  await other
    .locator(".music-page h1")
    .filter({ hasText: "Release" })
    .waitFor();
  await other.locator(".detail .artist-link").first().click();
  await other.locator(".music-page h1").filter({ hasText: "Artist" }).waitFor();
  for (let i = 0; i < 3; i++) await other.click('[title="返回上一页"]');
  await other.getByText("Old track", { exact: true }).waitFor();
  assert.ok(
    await other.locator("audio").evaluate((a) => a.paused && !a.currentSrc),
  );
  await other.click(".badge");
  await other.getByText("Hi-Res", { exact: true }).click();
  await a.locator(".badge").filter({ hasText: "Hi-Res" }).waitFor();
  // A playlist opened from the library retains its parent through album navigation.
  await a.click("aside [title=我的歌单]");
  const card = a.locator(".library .card").last();
  await card.scrollIntoViewIfNeeded();
  const libraryScroll = await a.locator("main").evaluate((m) => m.scrollTop);
  assert.ok(libraryScroll > 0);
  await card.click();
  await a.waitForSelector(".playlist-title");
  await a.click('[title="返回上一页"]');
  await card.waitFor();
  await a.waitForFunction(
    (y) => document.querySelector("main").scrollTop === y,
    libraryScroll,
  );
  await card.click();
  await a.click("main .row .album-link");
  await a.locator(".music-page h1").waitFor();
  await a.click('[title="返回上一页"]');
  await a.locator(".playlist-title h2").filter({ hasText: playlists.at(-1).name }).waitFor();
  await a.click('[title="返回上一页"]');
  await card.waitFor();
  await a.click('[title="返回首页"]');
  await a.waitForSelector(".album-wall");
  await a.locator(".sideLists button").first().click();
  await a.waitForSelector(".playlist-title");
  await a.click('[title="返回首页"]');
  await wall.nth(4).waitFor();
  const initialAlbums = await albumNames(a);
  assert.equal(initialAlbums[0], "Cached release");
  await other.click("aside [title=首页]");
  assert.deepEqual(await albumNames(other), initialAlbums);
  await a.locator("audio").dispatchEvent("playing");
  await other.click("aside [title=最近播放]");
  await other
    .locator("main .row")
    .first()
    .filter({ hasText: "Test track" })
    .waitFor();
  await other.click("aside [title=首页]");
  // Local playback and synced history both leave the open album walls intact.
  assert.deepEqual(await albumNames(a), initialAlbums);
  assert.deepEqual(await albumNames(other), initialAlbums);
  await wall.first().locator(".open-album").click();
  await a.locator(".music-page h1").filter({ hasText: "Cached release" }).waitFor();
  await a.click('[title="返回上一页"]');
  await a.waitForSelector(".album-wall");
  assert.deepEqual(await albumNames(a), initialAlbums);
  await other.reload();
  await other.locator(".album-wall article").nth(4).waitFor();
  assert.deepEqual(await albumNames(other), [
    "Release",
    "Cached release",
    "Album 1",
    "Album 2",
    "Album 3",
  ]);
  await other.click(".account");
  await other.getByText("退出登录").click();
  await a.locator(".account").filter({ hasText: "扫码登录" }).waitFor();
  await a.waitForSelector(".album-wall");
  assert.deepEqual(await albumNames(a), guestAlbums);
  await a.click("aside [title=最近播放]");
  assert.equal(await a.locator("main .row").count(), 0);
  console.log(
    "Separate clients: login, IndexedDB migration, quality, history and logout passed",
  );
} finally {
  await b.close();
  server.closeAllConnections();
  server.close();
}
