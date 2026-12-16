import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startService } from "../server.mjs";

const { url, server } = await startService(true);
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
const duet = [
  { id: 71, name: "yan" },
  { id: 72, name: "M.U.T.S. music studio" },
];
const song = (id) => ({
  id,
  name: "歌曲 " + id,
  album: "专辑 " + id,
  albumId: id,
  artist: id === 333 ? duet.map((a) => a.name).join(" / ") : "歌手 " + id,
  artists: id === 333 ? duet : undefined,
  pic: id < 10 ? "data:," : "https://p1.music.126.net/demo/" + id,
  dt: 174000,
});
const errors = [];
try {
  for (const touch of [false, true]) {
    const page = await browser.newPage({
      viewport: touch
        ? { width: 360, height: 780 }
        : { width: 1280, height: 800 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: touch ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => errors.push(e.message));
    let requests = 0;
    let delayed;
    const neighbors = Promise.withResolvers();
    const covers = new Map([124, 130].map((id) => [id, Promise.withResolvers()]));
    const hits = new Map();
    await page.route("https://p1.music.126.net/demo/**", async (r) => {
      const id = Number(new URL(r.request().url()).pathname.split("/").pop());
      hits.set(id, (hits.get(id) ?? 0) + 1);
      // Force an anonymous image retry, then hold the final thumbnail.
      if (id === 124 && hits.get(id) === 1) return r.abort();
      await covers.get(id)?.promise;
      return r.fulfill({
        headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"/>',
      });
    });
    await page.route("**/api/*", async (r) => {
      const name = r.request().url().split("/").pop();
      const { id } = r.request().postDataJSON();
      if (name === "similar") {
        requests++;
        if (!touch && requests === 1)
          return r.fulfill({ status: 502, json: { error: "unavailable" } });
        if (id === 2) {
          delayed = r;
          return;
        }
        if (id === 10) await neighbors.promise;
        return r.fulfill({
          json: Array.from({ length: 5 }, (_, i) => song(id * 10 + i)),
        });
      }
      const data = {
        artist: {
          ...duet.find((a) => a.id === id),
          tracks: [],
          albums: [song(901)],
          pic: "data:,",
        },
        album: { ...song(901), tracks: [] },
        featured: Array.from({ length: 10 }, (_, i) => song(i === 9 ? 99 : i + 1)),
        lyrics: { lrc: "[00:00]第一行" },
        play: { url: "https://m1.music.126.net/test", level: "exhigh" },
      };
      return r.fulfill({
        contentType: "application/json",
        body: JSON.stringify(data[name] ?? null),
      });
    });
    await page.route("https://m1.music.126.net/test", (r) => r.abort());
    await page.goto(url);
    await page.locator(".now .track-hit").click();
    const recs = page.getByRole("button", { name: "推荐", exact: true });
    const lyrics = page.getByRole("button", { name: "歌词", exact: true });
    const rows = page.locator(".rec-song");
    assert.equal(requests, 0);
    await recs.click();
    if (!touch) await page.getByText("重试", { exact: true }).click();
    const wave = page.locator(".recommendations .loading-wave");
    const checkLoading = async () => {
      await wave.waitFor();
      assert.equal(await wave.locator("i").count(), 5);
      assert.equal(
        await wave.locator("i").first().evaluate((el) => getComputedStyle(el).animationName),
        touch ? "none" : "sound-wave",
      );
      assert.ok(await page.locator(".recs-refresh").isDisabled());
      assert.ok(await page.locator(".recs-list").evaluate((el) => el.inert));
      assert.equal(await rows.first().isVisible(), false);
    };
    await page.waitForFunction(() => document.querySelector(".rec-song img")?.naturalWidth > 0);
    assert.equal(await rows.count(), 3);
    await checkLoading();
    const firstImage = await rows.first().locator("img").elementHandle();
    neighbors.resolve();
    await page.waitForFunction(() =>
      document.querySelectorAll(".rec-song img").length === 20 &&
      [...document.querySelectorAll(".rec-song img")].filter((img) => img.naturalWidth).length === 19,
    );
    await checkLoading();
    covers.get(124).resolve();
    await rows.nth(19).waitFor();
    assert.ok(await firstImage.evaluate((img) => img === document.querySelector(".rec-song img")));
    assert.ok(await rows.locator("img").evaluateAll((imgs) => imgs.every((img) => img.naturalWidth)));
    assert.equal(hits.get(124), 2);
    assert.equal(hits.get(10), 1);
    const names = () => page.locator(".rec-play b").allTextContents();
    const batch = await names();
    assert.equal(new Set(batch).size, 20);
    const next = rows.nth(1).locator(".rec-next");
    if (touch) {
      for (const [width, height] of [
        [320, 568],
        [640, 320],
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height });
        const fits = await page.evaluate(() => {
          const list = document.querySelector(".recs-list");
          return (
            list.scrollWidth === list.clientWidth &&
            list.getBoundingClientRect().bottom <=
              document.querySelector("footer").getBoundingClientRect().top +
                1 &&
            getComputedStyle(list.querySelector("svg")).display === "none"
          );
        });
        assert.ok(fits, width + "x" + height);
      }
      await next.tap();
    } else {
      const visible = () =>
        page
          .locator(".rec-next")
          .evaluateAll(
            (nodes) =>
              nodes.filter((n) => getComputedStyle(n).opacity !== "0").length,
          );
      await page.mouse.move(5, 5);
      const text = rows.nth(1).locator("b");
      await page.waitForTimeout(350);
      assert.equal(await visible(), 0);
      const before = await text.boundingBox();
      await rows.nth(1).locator(".track-hit").hover();
      await page.waitForTimeout(300);
      assert.equal(await visible(), 1);
      assert.deepEqual(await text.boundingBox(), before);
      await page.waitForSelector(".cursor-idle");
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".rec-next")].every((n) => getComputedStyle(n).opacity === "0"),
      );
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".rec-song")].every((row) =>
          getComputedStyle(row).backgroundColor.endsWith(", 0)")),
      );
      await page.mouse.move(before.x + 5, before.y + 5);
      await page.waitForSelector(".cursor-idle", { state: "detached" });
      await next.click();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(250);
      assert.equal(await visible(), 0);
      await page.keyboard.press("Tab");
      await page.waitForTimeout(300);
      assert.equal(await visible(), 1);
    }
    assert.equal(await page.locator(".now b").textContent(), "歌曲 1");
    await page.getByTitle("播放队列").click();
    assert.deepEqual(await page.locator(".queue-list b").allTextContents(), [
      "歌曲 1",
      "歌曲 11",
      "歌曲 2",
      "歌曲 3",
      ...[4, 5, 6, 7, 8, 9, 99].map((id) => "歌曲 " + id),
    ]);
    await page.keyboard.press("Escape");
    const list = page.locator(".recs-list");
    await rows
      .last()
      .evaluate((node) =>
        node.scrollIntoView({ block: "center", inline: "center" }),
      );
    assert.deepEqual(
      await page
        .locator(".full")
        .evaluate((el) => [el.scrollLeft, el.scrollTop]),
      [0, 0],
    );
    await list.evaluate((n) => (n.scrollTop = 260));
    await lyrics.click();
    await recs.click();
    assert.equal(await list.evaluate((n) => n.scrollTop), 260);
    assert.deepEqual(await names(), batch);
    await page.locator(".recs-refresh").click();
    await page.waitForFunction(
      () => document.querySelector(".rec-play b")?.textContent === "歌曲 130",
    );
    await checkLoading();
    // A stalled cover must not lock playback. It can finish after the reveal.
    if (touch) await rows.first().waitFor();
    covers.get(130).resolve();
    await page.waitForFunction(() => document.querySelector(".rec-song img")?.naturalWidth > 0);
    await rows.first().waitFor();
    assert.equal(await list.evaluate((n) => n.scrollTop), 0);
    assert.ok((await names()).every((s) => !batch.includes(s)));
    await rows.first().locator(".rec-play").click();
    await page.locator(".now b").filter({ hasText: "歌曲 130" }).waitFor();
    await page.getByTitle("播放队列").click();
    assert.deepEqual(await page.locator(".queue-list b").allTextContents(), [
      "歌曲 1",
      "歌曲 130",
      "歌曲 11",
      "歌曲 2",
      "歌曲 3",
      ...[4, 5, 6, 7, 8, 9, 99].map((id) => "歌曲 " + id),
    ]);
    await page.keyboard.press("Escape");
    const skip = () => page.getByTitle("下一首", { exact: true }).click();
    await skip();
    await page.locator(".now b").filter({ hasText: "歌曲 11" }).waitFor();
    const pending = page.waitForRequest(
      (r) => r.url().endsWith("/similar") && r.postDataJSON().id === 2,
    );
    await skip();
    await pending;
    await skip();
    await rows.first().locator("b").filter({ hasText: "歌曲 30" }).waitFor();
    await delayed.fulfill({ json: [song(999)] });
    await page.waitForTimeout(200);
    assert.ok(!(await names()).includes("歌曲 999"));
    const queue = async () => {
      await page.getByTitle("播放队列").click();
      const names = await page.locator(".queue-list b").allTextContents();
      await page.keyboard.press("Escape");
      return names;
    };
    const before = await queue();
    await page.locator(".recs-refresh").click();
    const duetRow = rows.filter({ hasText: "歌曲 333" });
    await duetRow.waitFor();
    await duetRow.evaluate(async (row) => {
      const list = row.closest(".recs-list");
      await Promise.all(list.getAnimations().map((a) => a.finished));
      row.scrollIntoView({ block: "center" });
    });
    const previousBatch = await names();
    const artist = duet[touch ? 0 : 1];
    const credits = duetRow.locator(".artist-link");
    assert.deepEqual(
      await credits.allTextContents(),
      duet.map((a) => a.name),
    );
    const link = duetRow.getByRole("button", {
      name: artist.name,
      exact: true,
    });
    const scroll = await list.evaluate((node) => node.scrollTop);
    assert.ok(scroll > 0);
    // A retried Playwright click can otherwise realign the already visible
    // artist to the bottom, changing the scroll position before pointerdown.
    if (touch) await link.tap({ scroll: "none" });
    else await link.click({ scroll: "none" });
    await page
      .locator(".music-page h1")
      .filter({ hasText: artist.name })
      .waitFor();
    assert.equal(await page.locator(".now b").textContent(), "歌曲 3");
    // Include the case where the exit transition finishes before returning.
    await page.locator(".full").waitFor({ state: "detached" });
    assert.deepEqual(await queue(), before);
    const back = page.getByTitle("返回上一页");
    await page.locator(".music-page .card").click();
    await page
      .locator(".music-page h1")
      .filter({ hasText: "歌曲 901" })
      .waitFor();
    await back.click();
    await page
      .locator(".music-page h1")
      .filter({ hasText: artist.name })
      .waitFor();
    await back.click();
    await list.waitFor();
    assert.equal(await recs.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await names(), previousBatch);
    assert.equal(await list.evaluate((node) => node.scrollTop), scroll);
    assert.deepEqual(errors, []);
    console.log(
      touch ? "Touch and reduced motion" : "Desktop hover and keyboard",
      "passed",
    );
    await page.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
