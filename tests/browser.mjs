import { findService } from "../server.mjs";
const url = (await findService(17321)) ?? (await findService(17322));
if (!url) throw Error("Start Nora first");
import { mkdirSync } from "node:fs";
mkdirSync(".local", { recursive: true });
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
const p = await browser.newPage({ viewport: { width: 1440, height: 920 } });
p.setDefaultTimeout(20000);
p.on("pageerror", (e) => console.log(e.message));
p.on("requestfailed", (r) =>
  console.log(new URL(r.url()).hostname, r.failure().errorText),
);
const shot = async (name) =>
  p.screenshot({ path: ".local/" + name + ".jpg", quality: 85 });
const click = (selector) => p.locator(selector).first().click();
try {
  await p.goto(url);
  await p.waitForSelector(".album-wall .open-album");
  await p.waitForTimeout(2000);
  await shot("home");
  console.log(
    "covers",
    await p
      .locator(".album-wall img")
      .evaluateAll((imgs) => imgs.filter((i) => i.naturalWidth).length),
  );
  await click(".controls .play");
  await p.waitForFunction(
    () => document.querySelector("audio").currentTime > 2.2,
  );
  await click(".now");
  await p.waitForSelector(".lyrics .active");
  await click(".languages button:last-child");
  await p.locator(".lyrics button").nth(2).click();
  await p.waitForTimeout(1000);
  console.log(
    "time and text",
    await p.locator("audio").evaluate((a) => [a.currentTime, a.duration]),
    await p.locator(".lyrics .active").innerText(),
  );
  await shot("lyric");
  await click(".badge");
  console.log(await p.locator(".pop small").innerText());
  await p.getByText("无损", { exact: true }).click();
  await p.waitForFunction(
    () =>
      !document.querySelector("audio").paused &&
      document.querySelector("audio").currentTime > 24,
  );
  await click(".badge");
  console.log("lossless request", await p.locator(".pop small").innerText());
  await p.keyboard.press("Escape");
  await click(".back");
  await click(".play");
  await click(".open-album");
  await p.waitForSelector(".music-page .row");
  console.log("album", await p.locator(".music-page .row").count());
  await shot("album");
  await p.fill("input[placeholder]", "ヨルシカ");
  await p.press("input[placeholder]", "Enter");
  await p.waitForSelector(".row");
  console.log("search", await p.locator(".row").count());
  if (
    process.env.TEST_QR === "1" &&
    (await p.locator(".account").innerText()) === "扫码登录"
  ) {
    await click(".account");
    await p.waitForSelector(".qr img");
    await p.waitForTimeout(3000);
    assert.match(await p.locator(".modal p").innerText(), /扫码/);
    console.log("qr ready");
  }
} finally {
  await shot("last");
  await browser.close();
}
