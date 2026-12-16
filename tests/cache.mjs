import { findService } from "../server.mjs";
const url = (await findService(17321)) ?? (await findService(17322));
if (!url) throw Error("Start Nora first");
import { musicStore } from "../shared.mjs";
const access = musicStore(":memory:");
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
try {
  const p = await b.newPage();
  p.setDefaultTimeout(7000);
  const library = {
    name: "Demo",
    id: 12,
    count: 101,
    pic: "data:,",
    by: "demo",
  };
  const tracks = Array.from({ length: 101 }, (_, id) => ({
    name: "Track" + id,
    id: id + 1,
    artist: "Artist",
    dt: 240000,
    pic: "data:,",
    album: "Album",
  }));
  let user = 100,
    fail = false,
    rev = 1;
  const calls = { library: 0, list: 0, lyrics: 0 };
  const reads = [];
  let discoveryCalls = 0;
  let holdStartup;
  await p.route("**/api/*", async (r) => {
    const action = r.request().url().split("/").pop();
    if (action === "discover") discoveryCalls++;
    if (action === "cache") {
      const request = r.request().postDataJSON();
      if (request.op === "read")
        reads.push(request.preload ? "preload" : request.key);
      if (request.preload && holdStartup) await holdStartup;
      return r.fulfill({ json: access(String(user), request) });
    }
    if (action in calls) calls[action]++;
    const { offset } = r.request().postDataJSON();
    if (action === "list") {
      if (fail && offset)
        return r.fulfill({ status: 502, json: { error: "offline" } });
      return r.fulfill({
        json: {
          list: { ...library, name: "Version " + rev },
          tracks: tracks.slice(offset, offset + 100),
          more: offset === 0,
        },
      });
    }
    await r.fulfill({
      json: {
        me: { id: user, name: "demo" },
        library: [library],
        featured: tracks.slice(0, 1),
        similar: tracks.slice(1, 9),
        explore: [],
        lyrics: { lrc: "[00:00]Test" },
        play: { url: "https://m1.music.126.net/test", level: "exhigh" },
      }[action],
    });
  });
  // Simulate playback start without hitting an external audio server.
  await p.route("https://m1.music.126.net/test", (r) => r.abort());
  await p.goto(url);
  await p.waitForSelector(".album-wall");
  assert.equal(await p.locator(".album-wall + .heading h2").innerText(), "推荐单曲");
  assert.equal(await p.locator(".home-content .row b").first().innerText(), "Track0");
  assert.equal(discoveryCalls, 0);
  const open = async () => {
    await p.locator(".sideLists button").first().click();
    await p.waitForSelector('main .row[aria-setsize="101"]');
  };
  await open();
  await p.locator("audio").dispatchEvent("playing");
  await p.waitForSelector(".row.chosen svg");
  reads.length = 0;
  let release;
  holdStartup = new Promise((resolve) => (release = resolve));
  await p.reload();
  const splash = p.locator("#startup");
  await splash.waitFor();
  assert.equal((await splash.textContent()).trim(), "");
  assert.equal(await splash.locator("i").count(), 5);
  assert.equal(await p.locator("#root").evaluate((el) => el.inert), true);
  await p.waitForTimeout(800);
  assert.ok(await splash.isVisible());
  release();
  await splash.waitFor({ state: "detached" });
  await p.locator(".home-content .row").nth(5).waitFor();
  assert.equal(await p.locator(".home-content .row").count(), 6);
  assert.equal(await p.locator(".home-content .row b").first().innerText(), "Track1");
  assert.equal(await p.locator(".home-content .row.chosen b").innerText(), "Track1");
  await open();
  assert.equal(await p.locator('.tools [title="歌词"], .now > svg').count(), 0);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  const arrows = p.locator(".now-art svg");
  assert.equal(await arrows.isVisible(), false);
  await p.hover(".now img");
  await arrows.waitFor({ state: "visible" });
  await p.waitForFunction(() => {
    const arrow = document.querySelector(".now-art svg");
    return arrow.getBoundingClientRect().width > arrow.clientWidth;
  });
  await p.hover(".now .track-hit", { position: { x: 90, y: 10 } });
  await arrows.waitFor({ state: "hidden" });
  await p.click(".now img");
  await p.waitForSelector(".lyrics button");
  assert.equal(await arrows.count(), 0);
  const player = p.locator(".full");
  const cover = player.locator(".cover-art");
  await cover.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.ok((await cover.boundingBox()).width > 200);
  // A resize changes the destination. Reverse the flight midway, before
  // unmounting, and ensure the closing callback cannot hide the reopened page.
  await p.setViewportSize({ width: 1060, height: 700 });
  const flight = await player.evaluate(async (el) => {
    const art = el.querySelector(".cover-art");
    const button = document.querySelector(".now .track-hit");
    const mini = button.querySelector(".now-art").getBoundingClientRect();
    const large = art.getBoundingClientRect();
    el.querySelector(".back").click();
    await Promise.resolve();
    const motion = art.getAnimations().find((a) => a.transitionProperty === "transform");
    motion.pause();
    const duration = motion.effect.getTiming().duration;
    motion.currentTime = duration * 0.999;
    const end = art.getBoundingClientRect();
    motion.currentTime = duration / 2;
    const mid = art.getBoundingClientRect();
    button.click();
    await Promise.resolve();
    return {
      aligned: ["x", "y", "width"].every((k) => Math.abs(end[k] - mini[k]) < 1),
      between: mini.width < mid.width && mid.width < large.width,
      reversed: !el.inert && Math.abs(art.getBoundingClientRect().width - mid.width) < 1,
    };
  });
  assert.deepEqual(flight, { aligned: true, between: true, reversed: true });
  await cover.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.equal(await player.count(), 1);
  await p.click(".back");
  await player.waitFor({ state: "detached" });
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.click(".now img");
  assert.equal(await cover.evaluate((el) => el.getAnimations().length), 0);
  await p.keyboard.press("Escape");
  assert.equal(await player.count(), 0);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.emulateMedia({ reducedMotion: "no-preference" });
  // The recommended opener is new, so only its lyrics are missing from preload.
  assert.deepEqual(reads, ["preload", "100:lyrics:2"]);
  assert.deepEqual(calls, { library: 1, list: 2, lyrics: 2 });
  console.log("Reload used cache", calls);
  rev = 2;
  fail = true;
  await p.click("[title=刷新歌曲列表]");
  await p.waitForSelector(".toast");
  assert.equal(await p.innerText(".detail h2"), "Version 1");
  await p.reload();
  await open();
  assert.equal(await p.innerText(".detail h2"), "Version 1");
  fail = false;
  await p.click("[title=刷新歌曲列表]");
  await p.getByText("Version 2", { exact: true }).waitFor();
  assert.equal(await p.locator("main .row").first().getAttribute("aria-setsize"), "101");
  await p.addInitScript(() => {
    const original = Date.now;
    Date.now = () => original() + 360000;
  });
  fail = true;
  rev = 3;
  await p.reload();
  await open();
  await p.waitForSelector(".toast");
  assert.equal(await p.innerText(".detail h2"), "Version 2");
  assert.equal(await p.locator("main .row").first().getAttribute("aria-setsize"), "101");
  fail = false;
  user = 101;
  await p.reload();
  await p.waitForSelector(".sideLists button");
  await p.click("aside [title=最近播放]");
  assert.match(await p.innerText("main"), /暂无歌曲/);
  assert.equal(await p.locator("main .row").count(), 0);
  await open();
  assert.deepEqual(calls, { library: 3, list: 10, lyrics: 3 });
  console.log("Partial failure, manual refresh and separate accounts passed");
  await p.emulateMedia({ reducedMotion: "reduce" });
  holdStartup = new Promise((resolve) => (release = resolve));
  await p.reload();
  await splash.waitFor();
  assert.equal(await splash.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await splash.waitFor({ state: "detached", timeout: 3500 });
  release();
  assert.equal(await p.locator("#root").evaluate((el) => el.inert), false);
  console.log("Text-free startup, bulk cache reads, reduced motion and fallback passed");
} finally {
  await b.close();
}
