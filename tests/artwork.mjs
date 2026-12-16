import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startService } from "../server.mjs";

const { url, server } = await startService(true);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const context = await browser.newContext();
  let offline = false,
    mirror = 1;
  const requests = [];
  const picture = (id) =>
    "https://p" + mirror + ".music.126.net/test/" + id + ".jpg";
  await context.route("https://*.music.126.net/**", (route) => {
    const src = new URL(route.request().url());
    requests.push(src.pathname);
    if (offline) return route.abort();
    const width = parseInt(src.searchParams.get("param"), 10);
    return route.fulfill({
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
      contentType: "image/svg+xml",
      body:
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        width +
        '" height="' +
        width +
        '"><rect width="100%" height="100%" fill="teal"/></svg>',
    });
  });
  await context.route("**/api/*", (route) => {
    const action = route.request().url().split("/").pop();
    const song = {
      id: 1,
      name: "Test",
      album: "Record",
      albumId: 2,
      pic: picture("album"),
      artist: "Singer",
      dt: 30000,
    };
    const list = { id: 8, name: "Playlist", pic: picture("list"), count: 500 };
    const data = {
      featured: [song],
      me: { id: 1, name: "Demo" },
      library: [list],
      lyrics: { lrc: "[00:00]Hello" },
      album: { id: 2, name: song.album, pic: song.pic, tracks: [song] },
      artist: {
        id: 7,
        name: song.artist,
        pic: picture("artist"),
        tracks: [song],
      },
      list: {
        list,
        tracks: Array.from({ length: 500 }, (_, i) => ({
          ...song,
          id: 100 + i,
          pic: picture(i),
        })),
        more: false,
      },
    };
    return route.fulfill({ json: data[action] ?? null });
  });

  for (const cached of [false, true]) {
    offline = cached;
    mirror = cached ? 4 : 1;
    requests.length = 0;
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const loaded = async (selector) => {
      const img = page.locator(selector).first();
      await img.scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (s) => document.querySelector(s)?.naturalWidth > 0,
        selector,
      );
      if (cached)
        assert.match(await img.getAttribute("src"), /^blob:/);
    };
    await page.goto(url);
    await page.locator("#startup").waitFor({ state: "detached" });
    await loaded(".album-wall img");
    await loaded(".now img");
    await loaded(".sideLists img");
    await page.click(".open-album");
    await loaded(".detail img");
    await page.locator(".music-page .row .artist-link").first().click();
    await loaded(".portrait");
    await page.click("aside [title=我的歌单]");
    await loaded(".library .card img");
    await page.click(".library .card");
    await loaded(".detail img");
    await loaded(".row img");
    assert.equal(await page.locator(".row").first().getAttribute("aria-setsize"), "500");
    assert.ok(await page.locator(".row").count() < 60);
    assert.equal(
      await page.locator(".row img").last().getAttribute("src"),
      null,
    );
    if (cached) assert.deepEqual(requests, []);
    else {
      assert.ok(requests.length < 50);
      await page.waitForFunction(async () => {
        const db = await new Promise((resolve) => {
          const req = indexedDB.open("nora-artwork");
          req.onsuccess = () => resolve(req.result);
        });
        const keys = await new Promise((resolve) => {
          const req = db
            .transaction("images")
            .objectStore("images")
            .getAllKeys();
          req.onsuccess = () => resolve(req.result);
        });
        db.close();
        return [...document.querySelectorAll(".row img[src]")].every((img) =>
          keys.includes("thumb:" + new URL(img.src).pathname),
        );
      });
    }
    await page.close();
  }
  // A failed cache write must leave the successfully loaded image visible.
  offline = false;
  const fresh = await browser.newContext();
  const page = await fresh.newPage();
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name === "nora-artwork" && args[1] === "readwrite") {
        window.writeBlocked = true;
        throw new DOMException("Full", "QuotaExceededError");
      }
      return original.apply(this, args);
    };
  });
  await page.route("**/api/*", (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/featured")
        ? [
            {
              id: 8,
              album: "Test",
              artist: "A",
              name: "B",
              pic: picture("new"),
            },
          ]
        : null,
    }),
  );
  await page.route("https://*.music.126.net/**", (route) =>
    route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>',
    }),
  );
  await page.goto(url);
  await page.waitForFunction(() => window.writeBlocked);
  assert.equal(
    await page.locator(".album-wall img").evaluate((el) => el.naturalWidth),
    50,
  );
  console.log(
    "Artwork cache reuse, lazy loading and unavailable storage passed",
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
