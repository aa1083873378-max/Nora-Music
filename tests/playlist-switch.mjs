import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findService } from "../server.mjs";

const url = (await findService(17321)) ?? (await findService(17322));
if (!url) throw Error("Start Nora first");
const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
try {
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  page.setDefaultTimeout(5000);
  const library = [1, 2, 3, 4].map((id) => ({
    id, name: "Playlist " + id, pic: "data:,", count: 1, by: "Demo",
  }));
  library.push({ ...library[0], id: 5, name: "Large playlist", count: 1088 });
  const nextPage = Promise.withResolvers();
  const song = { id: 10, name: "Opening", artist: "Artist", pic: "data:,", dt: 100000, album: "LP" };
  const slow = Promise.withResolvers();
  const art = Promise.withResolvers();
  const calls = [];
  await page.route("https://p1.music.126.net/held.jpg*", async (route) => {
    await art.promise;
    await route.abort();
  });
  await page.route("**/api/*", async (route) => {
    const action = route.request().url().split("/").pop();
    if (action === "list") {
      const { id, offset } = route.request().postDataJSON();
      calls.push(id);
      if (id === 5) {
        if (offset) await nextPage.promise;
        const list = library[4];
        const tracks = Array.from({ length: Math.min(100, list.count - offset) }, (_, i) => ({
          ...song, id: 1000 + offset + i, name: "Track " + (offset + i + 1),
          artists: [{ id: 8, name: "Artist" }],
        }));
        return route.fulfill({ json: { list, tracks, more: offset + tracks.length < list.count } });
      }
      if (id === 2) await slow.promise;
      const track = { ...song, id, name: "Song " + id };
      if (id === 3) track.pic = "https://p1.music.126.net/held.jpg";
      return route.fulfill({ json: { list: library[id - 1], tracks: id === 4 ? [] : [track], more: false } });
    }
    const data = { library, me: { name: "User", id: 17 }, featured: [song], lyrics: {},
      artist: { id: 8, name: "Artist", tracks: [song] } };
    await route.fulfill({ json: data[action] ?? null });
  });
  await page.goto(url);
  await page.locator("#startup").waitFor({ state: "detached" });
  const select = (id) => page.locator(".sideLists button").nth(id - 1).click();
  const ready = page.locator('.playlist-view[aria-busy="false"]');
  const wave = page.locator(".playlist-view .rec-loading");
  await select(1);
  await ready.waitFor();
  const pending = page.waitForRequest((r) => r.url().endsWith("/list"));
  await select(2);
  await pending;
  assert.equal(await wave.locator("i").count(), 5);
  await page.waitForFunction(() => +getComputedStyle(document.querySelector(".playlist-view .rec-loading")).opacity > 0.8);
  assert.doesNotMatch(await page.innerText("main"), /暂无歌曲|加载中|Song 1/);
  assert.equal(await page.locator(".sideLists [aria-current]").innerText(), "Playlist 2");
  const image = page.waitForRequest((r) => r.url().includes("held.jpg"));
  await select(3);
  await image;
  assert.equal(await page.locator(".playlist-view .rec-content").evaluate((el) => el.inert), true);
  slow.resolve();
  // A stalled thumbnail cannot keep the playlist locked. Late data for 2
  // must not overwrite 3 even though 2 finished first.
  await ready.waitFor();
  assert.equal(await ready.locator(".row b").innerText(), "Song 3");
  art.resolve();
  await select(1);
  await ready.waitFor();
  assert.equal(await ready.locator(".row b").innerText(), "Song 1");
  assert.deepEqual(calls, [1, 2, 3]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await select(4);
  await ready.waitFor();
  assert.match(await ready.innerText(), /暂无歌曲/);
  assert.equal(await wave.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  console.log("Playlist loading, rapid switching, artwork timeout, cache and empty state passed");

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const main = page.locator("main");
  const row = (n) => ready.locator(`.row[aria-posinset="${n}"]`);
  for (const cached of [false, true]) {
    if (cached) {
      await select(1);
      await ready.waitFor();
    }
    await select(5);
    await page.mouse.move(720, 480);
    await page.waitForFunction(() => document.querySelector('.playlist-view[aria-busy=false]'));
    await page.mouse.wheel(0, 420);
    await page.waitForFunction(() => document.querySelector("main").scrollTop > 0);
    if (!cached) nextPage.resolve();
    await ready.locator(".primary:enabled").waitFor();
    assert.equal(await main.evaluate((el) => el.scrollTop), 420);
    assert.ok(await ready.locator(".row").count() < 64);
    await main.evaluate((el) => el.scrollTop = el.scrollHeight);
    await row(1088).waitFor();
    assert.equal(await row(1088).locator("b").innerText(), "Track 1088");
    assert.equal(await row(1088).locator("small").first().innerText(), "1088");
    await main.evaluate((el) => el.scrollTop = 32000);
    // Locator.click can scroll a moving target into alignment before clicking.
    // Use the visible link without changing the position we expect to restore.
    const artist = await row(500).locator(".artist-link").boundingBox();
    await page.mouse.click(artist.x + artist.width / 2, artist.y + artist.height / 2);
    await page.locator(".music-page h1").waitFor();
    await page.getByTitle("返回上一页").click();
    await row(500).waitFor();
    assert.equal(await main.evaluate((el) => el.scrollTop), 32000);
  }
  assert.equal(calls.filter((id) => id === 5).length, 11);
  await row(500).locator(".track-hit").click();
  await page.getByTitle("播放队列", { exact: true }).click();
  await page.locator(".queue-head h3").filter({ hasText: "1088" }).waitFor();
  assert.equal(await page.locator(".queue-list .chosen b").innerText(), "Track 500");
  console.log("First wheel, pagination, cached scrolling, navigation and full queue passed");
} finally {
  await browser.close();
}
