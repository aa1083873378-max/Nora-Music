import assert from "node:assert/strict";
import { _electron as electron } from "playwright-core";
import { mkdtempSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

mkdirSync(".local", { recursive: true });
const profile = mkdtempSync(resolve(".local", "window-test-"));
const instance = await electron.launch({
  executablePath: resolve("release/win-unpacked/Nora.exe"),
  args: ["--mute-audio", "--user-data-dir=" + profile],
  env: { ...process.env, LOCALAPPDATA: profile, APPDATA: profile },
});
try {
  const page = await instance.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator(".desktop header").waitFor();
  await instance.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(820, 580),
  );
  await page.waitForFunction(() => innerWidth < 900);
  console.log("Smallest desktop viewport", await page.evaluate(() => [innerWidth, innerHeight]));
  assert.ok(
    await page.evaluate(() => {
      const area = navigator.windowControlsOverlay.getTitlebarAreaRect();
      return [...document.querySelectorAll("header button, header form")].every(
        (el) => {
          const rect = el.getBoundingClientRect();
          return rect.right <= area.right && rect.bottom <= area.bottom;
        },
      );
    }),
  );
  for (const name of ["迷你播放器", "桌面歌词", "应用更新"]) {
    const opened = instance.waitForEvent("window", { timeout: 10000 });
    await page.getByTitle(name, { exact: true }).click();
    const child = await opened;
    child.setDefaultTimeout(8000);
    child.on("pageerror", (e) => errors.push(e.message));
    if (name === "应用更新") {
      await child.getByText("解压版", { exact: true }).waitFor();
      await child.evaluate(() => document.fonts.ready);
      const fonts = await child.evaluate(() =>
        Array.from(document.fonts)
          .filter((f) => f.status === "loaded")
          .map((f) => f.family),
      );
      console.log("Packaged fonts", Array.from(new Set(fonts)));
      assert.ok(fonts.some((f) => f.includes("Noto Sans SC")));
      assert.ok(fonts.some((f) => f.includes("Inter")));
      await child.screenshot({ path: ".local/packaged-updates.png" });
    } else {
      await child.locator(".compact b").waitFor();
      const win = await instance.browserWindow(child);
      assert.equal(await win.evaluate((w) => w.isAlwaysOnTop()), true);
    }
    assert.equal(
      await child.evaluate(() => typeof window.require),
      "undefined",
    );
    console.log(name, await child.title());
    await child.getByTitle("关闭").or(child.getByLabel("关闭")).first().click();
    await page.waitForTimeout(200);
    assert.ok(child.isClosed());
  }
  assert.deepEqual(errors, []);
} finally {
  await instance.close();
}
