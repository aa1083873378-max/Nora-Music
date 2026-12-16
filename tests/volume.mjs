import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { _electron as electron } from "playwright-core";

mkdirSync(".local", { recursive: true });
const profile = mkdtempSync(resolve(".local", "volume-test-"));

async function session(run) {
  const app = await electron.launch({
    executablePath: resolve("release/win-unpacked/Nora.exe"),
    args: ["--mute-audio", "--nora-test-session", "--user-data-dir=" + profile],
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(6000);
    const slider = page.getByRole("slider", { name: "音量" });
    async function check(value) {
      await page.waitForFunction(
        (expected) => document.querySelector("audio")?.volume === expected,
        value,
      );
      assert.equal(Number(await slider.inputValue()), value);
      await page.getByTitle(value ? "静音" : "取消静音", { exact: true }).waitFor();
    }
    await run(page, slider, check);
  } finally {
    await app.close();
  }
}

await session(async (page, slider, check) => {
  await check(1);
  await slider.fill("0.37");
  await check(0.37);
});
await session(async (page, slider, check) => {
  await check(0.37);
  await page.getByTitle("静音", { exact: true }).click();
  await check(0);
});
await session(async (page, slider, check) => {
  await check(0);
  await page.getByTitle("取消静音").click();
  await check(0.37);
  await slider.fill("0");
  await page.reload({ waitUntil: "domcontentloaded" });
  await check(0);
  await slider.fill("0.82");
  await check(0.82);
  await page.reload({ waitUntil: "domcontentloaded" });
  await check(0.82);
});
console.log("Desktop volume, restart, mute, restore and reload passed");
