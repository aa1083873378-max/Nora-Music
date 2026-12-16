import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findService } from "../server.mjs";
import { mkdirSync } from "node:fs";

const url = (await findService(17321)) ?? (await findService(17322));
if (!url) throw Error("Start Nora first");
mkdirSync(".local", { recursive: true });
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
const page = await browser.newPage({
  viewport: { width: 1280, height: 850 },
  reducedMotion: "reduce",
});
page.setDefaultTimeout(7000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const tracks = Array.from({ length: 6 }, (_, i) => ({
  id: i + 1,
  name: "Song " + (i + 1),
  artist: "Singer " + i,
  album: "Record " + i,
  albumId: i + 51,
  pic: "data:,",
  dt: 30000,
}));
const list = {
  id: 11,
  owned: true,
  name: "Road",
  count: 6,
  by: "Demo",
  pic: "data:,",
};
const library = [list];
const writes = [],
  streams = [],
  likes = new Set();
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
await page.addInitScript(() => {
  Object.defineProperty(window, "documentPictureInPicture", {
    value: undefined,
  });
  window.mediaHandlers = {};
  const original = navigator.mediaSession.setActionHandler.bind(
    navigator.mediaSession,
  );
  navigator.mediaSession.setActionHandler = (key, handler) => {
    window.mediaHandlers[key] = handler;
    return original(key, handler);
  };
});
await page.route("https://m1.music.126.net/test/**", (r) => {
  const start = Number(
    r
      .request()
      .headers()
      .range?.match(/bytes=(\d+)/)?.[1] ?? 0,
  );
  return r.fulfill({
    status: 206,
    contentType: "audio/wav",
    body: wav.subarray(start),
    headers: {
      "Accept-Ranges": "bytes",
      "Content-Range":
        "bytes " + start + "-" + (wav.length - 1) + "/" + wav.length,
    },
  });
});
await page.route("**/api/*", (r) => {
  const action = r.request().url().split("/").pop();
  const p = r.request().postDataJSON();
  let json = {
    featured: tracks,
    me: { name: "Demo", id: 82 },
    library,
    likes: [...likes],
    list: { list, tracks, more: false },
    lyrics: { lrc: "[00:00]A line\n[00:03]Another line" },
    similar: [],
    explore: [],
    charts: [list],
    "new-albums": [{ ...list, name: "Album" }],
  }[action];
  if (action === "search")
    json = p.suggest
      ? { suggestions: [] }
      : p.kind === "songs"
        ? {
            items: p.offset ? tracks.slice(3) : tracks.slice(0, 3),
            more: !p.offset,
          }
        : { items: [{ ...list, name: p.kind }], more: false };
  if (action === "play") {
    streams.push(p.id);
    json = {
      url: "https://m1.music.126.net/test/" + p.id,
      level: "exhigh",
      gain: -6,
    };
  }
  if (["create-list", "add-track", "like"].includes(action)) {
    writes.push([action, p]);
    if (action === "like") {
      if (p.like) likes.add(p.id);
      else likes.delete(p.id);
    }
    if (action === "create-list") {
      json = { ...list, id: 22, name: p.name };
      library.push(json);
    } else json = { ok: true };
  }
  return r.fulfill({ json: json ?? null });
});
const title = (name) => page.getByTitle(name, { exact: true }).first();
const button = (name) =>
  page.getByRole("button", { name, exact: true }).first();
const menu = (name) => page.getByRole("menuitem", { name, exact: true });
const current = (name) =>
  page.locator(".now b").filter({ hasText: name }).waitFor();
const clock = () => page.locator("audio").evaluate((a) => a.currentTime);
const openMenu = () =>
  page.locator("main .track-hit").first().click({ button: "right" });
const order = () => page.locator(".queue-list b").allTextContents();
try {
  await page.goto(url);
  await page.locator("#startup").waitFor({ state: "detached" });
  await title("发现").click();
  await page.getByText("Album", { exact: true }).waitFor();
  await button("排行榜").click();
  await page.locator(".discovery .card").click();
  await page.locator(".playlist-title").waitFor();
  await title("返回上一页").click();
  await page.locator(".charts .card").waitFor();
  await page.fill("header input", "test");
  await page.press("header input", "Enter");
  for (const [tab, label] of [
    ["专辑", "albums"],
    ["歌手", "artists"],
    ["歌单", "playlists"],
  ]) {
    await button(tab).click();
    await page.getByText(label, { exact: true }).waitFor();
  }
  await button("单曲").click();
  await button("加载更多").click();
  await page.locator("main .row").nth(5).waitFor();
  await openMenu();
  await menu("喜欢").click();
  await title("取消喜欢").waitFor();
  await title("取消喜欢").click();
  await title("喜欢").waitFor();
  await openMenu();
  await menu("加入歌单").click();
  await button("新建歌单").click();
  await page.getByLabel("歌单名").fill("Weekend");
  await button("创建并加入").click();
  await page.locator(".preferences").waitFor({ state: "detached" });
  assert.deepEqual(
    writes.map((w) => w[0]),
    ["like", "like", "create-list", "add-track"],
  );
  assert.equal(writes.at(-1)[1].pid, 22);
  assert.ok(writes.every((w) => w[1].account === 82));
  console.log("Search, discovery, likes and private playlist creation passed");
  await openMenu();
  await menu("不感兴趣").click();
  await title("播放设置").click();
  await page.locator(".restore").click();
  await page.getByLabel("响度均衡").check();
  await page.locator(".preferences select").selectOption("2");
  await page.keyboard.press("Escape");
  await page.locator("main .track-hit").first().click();
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 0.15,
  );
  assert.ok(
    Math.abs((await page.locator("audio").evaluate((a) => a.volume)) - 0.501) <
      0.01,
  );
  await page.evaluate(() => window.mediaHandlers.seekto({ seekTime: 10 }));
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 10,
  );
  await page.evaluate(() => window.mediaHandlers.pause({}));
  await page.waitForFunction(() => document.querySelector("audio").paused);
  await title("播放队列").click();
  const handles = page.locator(".handle");
  await handles.nth(1).dragTo(handles.nth(3));
  assert.deepEqual((await order()).slice(0, 4), [
    "Song 1",
    "Song 3",
    "Song 4",
    "Song 2",
  ]);
  await page.locator(".queue-list .row").nth(3).click({ button: "right" });
  await menu("移出队列").click();
  assert.equal((await order()).length, 5);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.reload();
  await current("Song 1");
  await page.locator("#startup").waitFor({ state: "detached" });
  assert.equal(await clock(), 0);
  assert.ok(+(await page.locator(".progress input").inputValue()) >= 10);
  await title("播放队列").click();
  assert.deepEqual(await order(), [
    "Song 1",
    "Song 3",
    "Song 4",
    "Song 5",
    "Song 6",
  ]);
  await page.keyboard.press("Escape");
  await page.click(".play");
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 10,
  );
  console.log(
    "Queue drag, remove, persistence, gain and media handlers passed",
  );
  for (const key of ["迷你播放器", "桌面歌词"]) {
    const opened = page.waitForEvent("popup");
    await title(key).click();
    const popup = await opened;
    await popup.locator(".compact b").waitFor();
    assert.equal(
      await popup.locator(".compact b").innerText(),
      key === "桌面歌词" ? "Another line" : "Song 1",
    );
    await popup.locator(".dismiss").click();
    await popup.waitForEvent("close", { timeout: 1000 }).catch(() => {});
    assert.ok(popup.isClosed());
  }
  await page.waitForTimeout(350);
  assert.ok(streams.includes(3));
  const previous = streams.filter((id) => id === 3).length;
  await page.locator("audio").evaluate((a) => {
    window.beforeFade = a;
    a.currentTime = 28.2;
  });
  await current("Song 3");
  await page.waitForFunction(
    () =>
      window.beforeFade.volume < 0.48 &&
      document.querySelector("audio").volume > 0.02,
  );
  assert.ok(
    await page.evaluate(
      () =>
        !window.beforeFade.paused && !document.querySelector("audio").paused,
    ),
  );
  assert.equal(streams.filter((id) => id === 3).length, previous);
  await page.waitForFunction(
    () =>
      window.beforeFade.paused &&
      document.querySelectorAll("audio").length === 1,
  );
  await page.evaluate(() => window.mediaHandlers.nexttrack({}));
  await current("Song 4");
  await title("播放队列").click();
  await title("清空播放队列").click();
  await page.getByText("队列已清空").waitFor();
  assert.equal(
    await page
      .locator("audio")
      .evaluate((a) => a.paused && !a.getAttribute("src")),
    true,
  );
  console.log(
    "Mini player, floating lyrics, prefetch, crossfade, skip and queue clear passed",
  );
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(errors);
  await page.screenshot({ path: ".local/feature-failure.png" });
  throw e;
} finally {
  await browser.close();
}
