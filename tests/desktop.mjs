import { _electron as electron } from "playwright-core";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync } from "node:fs";
import assert from "node:assert/strict";

mkdirSync(".local", { recursive: true });
const profile = mkdtempSync(resolve(".local", "desktop-test-"));
const app = await electron.launch({
  executablePath: resolve("release/win-unpacked/Nora.exe"),
  args: ["--mute-audio", "--nora-test-session", "--user-data-dir=" + profile],
  timeout: 20000,
});
try {
  const page = await app.firstWindow({ timeout: 15000 });
  page.setDefaultTimeout(18000);
  async function checkTitleBar(selector) {
    const area = await page.evaluate(() =>
      navigator.windowControlsOverlay.getTitlebarAreaRect().toJSON(),
    );
    const button = await page.locator(selector).boundingBox();
    assert.ok(button && button.x + button.width <= area.right);
    assert.ok(button.y >= area.top && button.y + button.height <= area.bottom);
  }
  await page.waitForSelector(".desktop header");
  await checkTitleBar(".account");
  await page.waitForSelector(".album-wall .open-album");
  assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  await page.click(".controls .play");
  await page.waitForFunction(
    () => document.querySelector("audio").currentTime > 2.2,
  );
  await page.click(".now");
  await page.waitForSelector(".lyrics .active");
  await checkTitleBar(".languages");
  console.log(
    "Desktop playback",
    await page.locator("audio").evaluate((a) => [a.currentTime, a.duration]),
  );
  await page.click(".play");
  await page.click(".back");
  await page.locator(".open-album").first().click();
  await page.waitForSelector(".detail .primary:enabled");
  console.log("Album tracks", await page.locator("main .row").count());
  await page.click(".account");
  await page.waitForSelector(".qr img");
  console.log("QR login ready");
} finally {
  await app.close();
}
