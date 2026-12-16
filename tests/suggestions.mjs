import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { startService } from "../server.mjs";
import { createMusicApi } from "../music-api.mjs";

const api = createMusicApi({
  search_suggest({ keywords, type }) {
    assert.equal(type, "mobile");
    const allMatch = [
      keywords + "伦",
      keywords + "伦",
      " ",
      keywords + "伦晴天",
    ];
    return {
      body: { result: { allMatch: allMatch.map((keyword) => ({ keyword })) } },
    };
  },
});
const { url, server } = await startService(true);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const suggestions = [],
    searches = [];
  const slow = Promise.withResolvers();
  await page.route("**/api/*", async (route) => {
    const action = route.request().url().split("/").pop();
    if (action !== "search")
      return route.fulfill({
        json: ["featured", "discover"].includes(action) ? [] : null,
      });
    const data = route.request().postDataJSON();
    if (!data.suggest) {
      searches.push(data.q);
      return route.fulfill({ json: [] });
    }
    suggestions.push(data.q);
    if (data.q === "slow") await slow.promise;
    if (data.q === "offline") return route.abort();
    if (data.q === "credens")
      return route.fulfill({
        json: [{ name: "Credens justitiam", artist: "梶浦由記" }],
      });
    return route.fulfill({ json: await api.run("search", data) });
  });
  await page.goto(url);
  const box = page.getByRole("combobox");
  const options = page.getByRole("option");
  const request = (q) =>
    page.waitForRequest(
      (r) => r.url().endsWith("/api/search") && r.postDataJSON().q === q,
    );
  await box.focus();
  await box.dispatchEvent("compositionstart");
  await box.fill("zhou");
  await page.waitForTimeout(350);
  assert.deepEqual(suggestions, []);
  await box.fill("周杰");
  await box.dispatchEvent("compositionend");
  await options.first().waitFor();
  assert.deepEqual(await options.allTextContents(), ["周杰伦", "周杰伦晴天"]);
  await box.press("ArrowUp");
  assert.equal(await options.last().getAttribute("aria-selected"), "true");
  await box.press("ArrowDown");
  await Promise.all([request("周杰伦"), box.press("Enter")]);
  assert.equal(await box.inputValue(), "周杰伦");
  assert.equal(await options.count(), 0);

  await Promise.all([request("slow"), box.fill("slow")]);
  await box.fill("credens");
  await options.first().waitFor();
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/search") &&
      r.request().postDataJSON().q === "slow",
  );
  slow.resolve();
  await (await response).finished();
  await page.waitForTimeout(100);
  assert.deepEqual(await options.allTextContents(), ["Credens justitiam"]);
  await box.press("Escape");
  assert.equal(await options.count(), 0);
  await box.click();
  await options.first().click();
  assert.equal(await box.inputValue(), "Credens justitiam");
  await Promise.all([request("offline"), box.fill("offline")]);
  await box.press("Enter");
  await page.waitForFunction(() =>
    document.body.innerText.includes("搜索 · offline"),
  );
  assert.deepEqual(searches, ["周杰伦", "Credens justitiam", "offline"]);
  console.log(
    "Search suggestions passed: IME, keyboard, stale results, legacy server, click and offline fallback",
  );
} finally {
  await browser.close();
  server.close();
}
