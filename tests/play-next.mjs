import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { findService } from "../server.mjs";
const url = (await findService(17322)) ?? (await findService(17321));
if (!url) throw Error("Start Nora first");

// Route playback to a local silent WAV so the real audio element can finish.
const wav = Buffer.alloc(44 + 8000 * 2 * 30);
wav.write("RIFF");
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(wav.length - 44, 40);
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  p.setDefaultTimeout(5000);
  const tracks = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"].map(
    (name, i) => ({
      id: i + 1,
      name,
      album: "Album",
      artist: "Artist",
      pic: "data:,",
      dt: 30000,
    }),
  );
  const list = { name: "Playlist", id: 9, count: 4, pic: "data:,", by: "Demo" };
  const suggested = (id) => ({
    ...tracks[0], id, name: "Pick " + id, albumId: id, artist: "Artist " + id,
  });
  const initial = Array.from({ length: 10 }, (_, i) => suggested(20 + i));
  initial[0] = { ...initial[0], name: "たぶん", album: "たぶん", artist: "YOASOBI" };
  const delayed = Promise.withResolvers();
  let hold = false;
  let lookups = 0;
  await p.route("https://m1.music.126.net/test/**", (r) => {
    const start = Number(
      r
        .request()
        .headers()
        .range?.match(/bytes=(\d+)/)?.[1] ?? 0,
    );
    return r.fulfill({
      status: 206,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${wav.length - 1}/${wav.length}`,
      },
      contentType: "audio/wav",
      body: wav.subarray(start),
    });
  });
  await p.route("**/api/*", async (r) => {
    const name = r.request().url().split("/").pop();
    if (name === "album") {
      const { id } = r.request().postDataJSON();
      const songs = id === 20 ? [initial[0]] : tracks.slice(0, 2);
      return r.fulfill({ json: { id, name: songs[0].album, pic: "data:,", tracks: songs } });
    }
    if (name === "similar") {
      lookups++;
      if (hold) await delayed.promise;
      const { id } = r.request().postDataJSON();
      return r.fulfill({ json: Array.from({ length: 5 }, (_, i) => suggested(id * 10 + i)) });
    }
    const payload = {
      featured: initial,
      library: [list],
      search:
        name === "search" && r.request().postDataJSON().q === "long"
          ? Array.from({ length: 1088 }, (_, i) => ({
              ...tracks[0],
              name: "Track " + i,
              id: 100 + i,
            }))
          : tracks,
      me: { id: 1, name: "Demo" },
      cache: null,
      lyrics: { lrc: "[00:00]Test\n" + Array.from({ length: 12 }, (_, i) =>
        `[00:${i + 15}]Line ${i + 1}`).join("\n") },
      list: { list, tracks: tracks.slice(0, 4), more: false },
      play: {
        level: "exhigh",
        url: "https://m1.music.126.net/test/" + r.request().postDataJSON()?.id,
      },
    };
    return r.fulfill({
      contentType: "application/json",
      body: JSON.stringify(payload[name] ?? null),
    });
  });
  const playing = async (id) =>
    p.waitForFunction((id) => {
      const a = document.querySelector("audio");
      return (
        a.currentSrc.endsWith("/test/" + id) && !a.paused && a.currentTime > 0
      );
    }, id);
  const track = (name, where = "main") =>
    p.locator(where).getByRole("button", { name: "播放 " + name, exact: true });
  const action = p.getByRole("menuitem", { name: "下一首播放" });
  const pick = async (name, where = "main") => {
    await track(name, where).click({ button: "right" });
    await action.click();
    assert.equal(await action.count(), 0);
  };
  const order = async (names) =>
    assert.deepEqual(await p.locator(".pop .row b").allTextContents(), names);
  const openQueue = () => p.getByTitle("播放队列", { exact: true }).click();
  const next = () => p.getByTitle("下一首", { exact: true }).click();
  const end = () =>
    p.locator("audio").evaluate((a) => (a.currentTime = a.duration - 0.15));
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await p.goto(url);
  const radio = p.getByRole("button", { name: "推荐播放", exact: true });
  const shuffle = p.getByRole("button", { name: "随机播放队列", exact: true });
  const names = () => p.locator(".queue-list .row b").allTextContents();
  await openQueue();
  await order(initial.map((t) => t.name));
  assert.equal(await radio.getAttribute("aria-pressed"), "true");
  assert.deepEqual(await p.locator(".queue-head button").allTextContents(), ["", "", ""]);
  assert.equal(lookups, 0);
  // Reverse a close in the same frame, without racing a wall-clock timeout.
  const queuePanel = p.locator('[data-panel="queue"]');
  await queuePanel.evaluate((el) => Promise.all(el.getAnimations({ subtree: true })
    .filter((a) => a instanceof CSSTransition).map((a) => a.finished)));
  const reversal = await queuePanel.evaluate(async (el) => {
    const toggle = document.querySelector('[data-panel-trigger="queue"]');
    toggle.click();
    await Promise.resolve();
    const exiting = el.inert && el.getAnimations().length > 0;
    toggle.click();
    await Promise.resolve();
    return exiting && el.isConnected && !el.inert;
  });
  assert.ok(reversal);
  const quality = p.locator('[data-panel-trigger="quality"]');
  await quality.click();
  await queuePanel.waitFor({ state: "detached" });
  assert.equal(await quality.getAttribute("aria-expanded"), "true");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await openQueue();
  assert.equal(await queuePanel.evaluate((el) => el.getAnimations().length), 0);
  assert.equal(await p.locator('[data-panel="quality"]').count(), 0);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await track("Pick 26", ".pop").click();
  await playing(26);
  await p.locator(".queue-list .row").nth(19).waitFor();
  const extended = await names();
  assert.equal(new Set(extended).size, 20);
  assert.deepEqual(extended.slice(0, 10), initial.map((t) => t.name));
  assert.equal(lookups, 3);
  await p.keyboard.press("Escape");
  // Browse with the wheel and keep the mouse over an inactive lyric while
  // playback recenters. Scrolling lyrics and keyboard shortcuts must not wake it.
  await p.locator(".now-art").click();
  const lyrics = p.locator(".lyrics");
  const inactive = lyrics.getByText("Line 1", { exact: true });
  // Avoid Playwright scrolling the lyrics during the player entrance.
  await p.locator(".full[data-expanded] .song-pane").evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)));
  const beforeScroll = await inactive.boundingBox();
  await p.mouse.move(beforeScroll.x + 30, beforeScroll.y + 30);
  await inactive.evaluate((el) => el.focus({ preventScroll: true }));
  const atRest = await lyrics.evaluate((el) => el.scrollTop);
  await p.mouse.wheel(0, 180);
  await p.waitForFunction((top) => document.querySelector(".lyrics").scrollTop > top + 100, atRest);
  await p.waitForTimeout(2600);
  assert.equal(await p.locator(".cursor-idle").count(), 0);
  await p.waitForSelector(".cursor-idle");
  await p.waitForFunction((top) => Math.abs(document.querySelector(".lyrics").scrollTop - top) < 1, atRest);
  await p.waitForTimeout(740);
  assert.equal(await lyrics.locator("button:focus").count(), 0);
  assert.equal(await lyrics.evaluate((el) => {
    const active = getComputedStyle(el.querySelector(".active")).color;
    return [...el.querySelectorAll("button")].filter((row) => getComputedStyle(row).color === active).length;
  }), 1);
  assert.equal(await lyrics.locator(".active").innerText(), "Test");
  assert.equal(await inactive.evaluate((el) => getComputedStyle(el).cursor), "none");
  await p.keyboard.press("Space");
  await p.waitForFunction(() => document.querySelector("audio").paused);
  assert.equal(await p.locator(".cursor-idle").count(), 1);
  const lineRect = await inactive.boundingBox();
  await p.mouse.move(lineRect.x + 20, lineRect.y + 10);
  await p.waitForSelector(".cursor-idle", { state: "detached" });
  await p.waitForSelector(".lyrics button:hover");
  await p.keyboard.press("Escape");
  await track("Pick 24").click();
  await playing(24);
  await openQueue();
  assert.equal((await names()).length, 10);
  assert.equal((await names())[0], "Pick 24");
  await p.keyboard.press("Escape");
  // The home wall can contain both single-track releases and full albums.
  const playAlbum = p.locator(".album-wall .play-album");
  await p.locator(".album-wall .album-art").nth(1).hover();
  await playAlbum.nth(1).click();
  await playing(1);
  await openQueue();
  await order(["Alpha", "Bravo"]);
  assert.equal(await radio.getAttribute("aria-pressed"), "false");
  await p.keyboard.press("Escape");
  await p.locator(".album-wall .album-art").first().hover();
  await playAlbum.first().click();
  await playing(20);
  await openQueue();
  await order(initial.map((t) => t.name));
  assert.equal(await radio.getAttribute("aria-pressed"), "true");
  await p.keyboard.press("Escape");
  await next();
  await playing(21);
  await p.locator(".album-wall .open-album").first().click();
  await track("たぶん", ".music-page").click();
  await playing(20);
  await openQueue();
  await order(initial.map((t) => t.name));
  assert.equal(await radio.getAttribute("aria-pressed"), "true");
  await p.keyboard.press("Escape");
  await p.click(".sideLists button");
  await p.click(".shuffle-list");
  await openQueue();
  const shuffled = await names();
  assert.deepEqual([...shuffled].sort(), ["Alpha", "Bravo", "Charlie", "Delta"]);
  assert.equal(await shuffle.getAttribute("aria-pressed"), "true");
  assert.equal(await radio.getAttribute("aria-pressed"), "false");
  await p.keyboard.press("Escape");
  for (const [index, name] of shuffled.entries()) {
    if (index) await next();
    await playing(tracks.find((t) => t.name === name).id);
  }
  assert.equal(lookups, 3);
  await p.click(".detail .primary");
  await playing(1);
  const time = await p.locator("audio").evaluate((a) => a.currentTime);
  await track("Bravo").hover();
  assert.equal(await p.locator(".play-next:visible").count(), 0);
  await track("Alpha").click({ button: "right" });
  assert.ok(await action.isDisabled());
  await p.locator("header").click({ position: { x: 1, y: 1 } });
  assert.equal(await action.count(), 0);
  await pick("Delta");
  await pick("Delta");
  await openQueue();
  await order(["Alpha", "Delta", "Bravo", "Charlie"]);
  const media = p.locator("audio");
  await media.evaluate((a) => {
    a.currentTime = 7;
    window.restarts = 0;
    for (const event of ["loadstart", "emptied", "pause"]) {
      a.addEventListener(event, () => window.restarts++);
    }
  });
  await radio.click();
  const recommended = await names();
  assert.equal(recommended.length, 10);
  assert.deepEqual(recommended.slice(0, 2), ["Alpha", "Delta"]);
  await shuffle.click();
  assert.deepEqual((await names()).slice(0, 2), ["Alpha", "Delta"]);
  assert.deepEqual((await names()).sort(), [...recommended].sort());
  await shuffle.click();
  await order(recommended);
  await radio.click();
  await order(["Alpha", "Delta", "Bravo", "Charlie"]);
  assert.equal(await p.evaluate(() => window.restarts), 0);
  assert.ok(await media.evaluate((a) => a.currentTime > 7 && !a.paused));
  assert.ok(
    await p
      .locator("audio")
      .evaluate((a, time) => !a.paused && a.currentTime >= time, time),
  );
  const row = track("Charlie", ".pop");
  const rect = await row.boundingBox();
  await row.click({ button: "right", position: { x: rect.width - 3, y: 6 } });
  const menu = await p.getByRole("menu").boundingBox();
  assert.ok(menu.x >= 0 && menu.x + menu.width <= p.viewportSize().width);
  await p.keyboard.press("Escape");
  assert.equal(await action.count(), 0);
  await order(["Alpha", "Delta", "Bravo", "Charlie"]);
  await pick("Charlie", ".pop");
  await order(["Alpha", "Charlie", "Delta", "Bravo"]);
  await p.keyboard.press("Escape");
  await end();
  await playing(3);
  await next();
  await playing(4);
  await next();
  await playing(2);
  await p.locator("header input").fill("Echo");
  await p.locator("header input").press("Enter");
  await p.click(".controls .play");
  await p.waitForFunction(() => document.querySelector("audio").paused);
  await pick("Echo");
  assert.ok(await p.locator("audio").evaluate((a) => a.paused));
  await openQueue();
  await order(["Alpha", "Charlie", "Delta", "Bravo", "Echo"]);
  await p.keyboard.press("Escape");
  await p.getByTitle("随机播放", { exact: true }).click();
  await next();
  await playing(5);
  await p.getByTitle("单曲循环").click();
  await pick("Bravo");
  await end();
  await playing(2);
  await end();
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime < 1,
  );
  await playing(2);
  await p.getByTitle("单曲循环").click();
  await next();
  await playing(1);
  await p.locator("header input").fill("long");
  await p.locator("header input").press("Enter");
  await p.locator(".discovery .playlist-rows").waitFor();
  assert.ok(await p.locator(".discovery .row").count() < 64);
  await p.locator("main").evaluate(el => el.scrollTop = 820 * 64);
  await track("Track 820").click();
  await playing(920);
  const mainScroll = await p.locator("main").evaluate((el) => el.scrollTop);
  await openQueue();
  const queue = p.locator(".queue-list");
  const centered = async () => {
    const offset = await queue.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const row = el.querySelector(".chosen").getBoundingClientRect();
      return row.top + row.height / 2 - box.top - box.height / 2;
    });
    assert.ok(Math.abs(offset) <= 1);
  };
  await queue.locator(".chosen").waitFor();
  await centered();
  await queue.evaluate((el) => (el.scrollTop = 0));
  await end();
  await playing(921);
  await centered();
  assert.equal(
    await p.locator("main").evaluate((el) => el.scrollTop),
    mainScroll,
  );
  await p.click(".pop .close");
  await openQueue();
  hold = true;
  await radio.click();
  const pending = p.waitForRequest((r) => r.url().endsWith("/similar"));
  await p.locator(".queue-list .track-hit").nth(7).click();
  await pending;
  const active = await p.locator(".now b").textContent();
  await radio.click();
  delayed.resolve();
  await p.waitForTimeout(200);
  assert.equal(await p.locator(".queue-list .chosen b").textContent(), active);
  assert.ok((await names()).length < 64);
  assert.equal(await queue.locator(".chosen").getAttribute("aria-setsize"), "1089");
  assert.equal(await queue.locator(".chosen").getAttribute("aria-posinset"), "823");
  assert.deepEqual(await queue.locator('[aria-posinset="822"] b, [aria-posinset="823"] b, [aria-posinset="824"] b').allTextContents(),
    ["Track 821", active, "Track 822"]);
  console.log(
    "Play next passed: move, deduplication, queue insertion, natural end, pause, skip, shuffle, repeat and wraparound",
  );
} finally {
  await browser.close();
}
