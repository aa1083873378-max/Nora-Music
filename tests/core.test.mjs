import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp, findService } from "../server.mjs";
import { existsSync } from "node:fs";
import { syncLyrics } from "../lyrics.ts";
import { once } from "node:events";
import { flacInfo } from "../audio-info.mjs";
import { createServer } from "node:http";
import { musicStore, defaultDataDir } from "../shared.mjs";
import { aesLoginStore, defaultLoginDir } from "../login-store.mjs";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the web launcher skips legacy and mismatched Nora services", async (t) => {
  const info = { name: "Nora", protocol: 2 };
  const server = createServer((req, res) => res.end(JSON.stringify(info)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address();
  assert.equal(await findService(port), undefined);
  info.build = "another-build";
  assert.equal(await findService(port), undefined);
});

test("the current build is reusable and the web entry is not cached", async (t) => {
  if (!existsSync(new URL("../dist/index.html", import.meta.url)))
    return t.skip("requires npm run build");
  let app;
  const server = createServer((req, res) => app(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address();
  const host = "127.0.0.1:" + port;
  app = createApp({}, host, ":memory:");
  const url = "http://" + host + "/";
  assert.equal(await findService(port), url);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  await page.body.cancel();
});

test("preload returns all cache types for only the active account", () => {
  const store = musicStore(":memory:");
  const entries = [
    ["history", []],
    ["quality", "hires"],
    ["library", []],
    ["playlist:17", { tracks: [] }],
    ["lyrics:99", { lrc: "[00:01]Line" }],
  ];
  for (const account of ["1", "10", "guest"]) {
    for (const [name, data] of entries)
      store(account, { key: account + ":" + name, op: "write", data });
  }
  const request = { key: "1:library", op: "read", preload: true };
  const result = store("1", request);
  assert.equal(result.entries.length, entries.length);
  for (const [name, data] of entries) {
    const row = result.entries.find((r) => r.key === "1:" + name);
    assert.deepEqual(row.data, data);
    assert.ok(row.saved > 0);
  }
  assert.throws(() => store("guest", request), /Wrong account/);
});

test("remembered login survives network errors, expires and respects logout", async (t) => {
  let saved = "MUSIC_U=mock",
    status,
    app;
  const store = {
    read: () => saved,
    clear: () => {
      saved = "";
    },
  };
  const server = createServer((req, res) => app(req, res)).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => server.close());
  const host = "127.0.0.1:" + server.address().port;
  function restart() {
    app = createApp({ login_status: () => status() }, host, ":memory:", store);
  }
  async function post(action) {
    const res = await fetch("http://" + host + "/api/" + action, {
      method: "POST",
      headers: { "X-Nora": "1" },
    });
    return { status: res.status, body: await res.json() };
  }
  const valid = {
    body: { data: { profile: { userId: 85, nickname: "Demo" } } },
  };
  restart();
  status = () => {
    throw Error("offline");
  };
  assert.equal((await post("me")).status, 503);
  assert.ok(saved);
  status = () => valid;
  assert.equal((await post("me")).body.id, 85);
  for (const response of [{ data: { profile: null } }, { code: 301 }]) {
    saved = "MUSIC_U=expired";
    restart();
    status = () => ({ body: response });
    assert.equal((await post("me")).body, null);
    assert.equal(saved, "");
  }
  saved = "MUSIC_U=mock";
  restart();
  const started = Promise.withResolvers(),
    response = Promise.withResolvers();
  status = () => {
    started.resolve();
    return response.promise;
  };
  const pending = post("me");
  await started.promise;
  assert.equal((await post("logout")).status, 200);
  response.resolve(valid);
  assert.equal((await pending).body, null);
  assert.equal(saved, "");
});
test("Read source resolution from FLAC STREAMINFO, reject non-FLAC and truncated headers", () => {
  const bytes = Buffer.alloc(42);
  bytes.write("fLaC");
  bytes[7] = 34;
  for (const [sampleRate, bitDepth] of [
    [44100, 24],
    [48000, 16],
    [96000, 24],
    [192000, 24],
  ]) {
    bytes.writeUInt32BE(
      (sampleRate << 12) | (1 << 9) | ((bitDepth - 1) << 4),
      18,
    );
    assert.deepEqual(flacInfo(bytes), { sampleRate, bitDepth });
  }
  assert.equal(flacInfo(bytes.subarray(0, 30)), null);
  bytes.write("ID3");
  assert.equal(flacInfo(bytes), null);
});
test("LRC multiple timestamps, nearby translation and metadata", () => {
  const l = syncLyrics({
    lrc: "[by:name]\n[00:01.23][00:03.000]Hello",
    trans: "[00:01.25]你好",
  });
  assert.deepEqual(
    l.map((x) => [x.at, x.trans]),
    [
      [1230, "你好"],
      [3000, undefined],
    ],
  );
});
test("without usable LRC, YRC supplies line timestamps and keeps literal parentheses", () => {
  const [l] = syncLyrics({
    yrc: "[1200,900](1250,400,0)A (1600,500,0)B (live)",
    lrc: "[by:name]\n[00:01]",
    yRoma: "[00:01.20]abc",
    roma: "[00:01.20]other",
  });
  assert.equal(l.text, "A B (live)");
  assert.equal(l.at, 1200);
  assert.ok(!("words" in l));
  assert.equal(l.roma, "abc");
});
test("compressed YRC switches to the LRC timeline including old cached translations", () => {
  const times = [740, 770, 860, 890, 980, 1010, 1070];
  const expected = [840, 4830, 11270, 15220, 21880, 25150, 28560];
  const lrc = (ms, prefix) =>
    ms.map((t, i) => `[00:${(t / 1000).toFixed(3)}]${prefix}${i}`).join("\n");
  const data = {
    yrc: times.map((t, i) => `[${t},30](${t},30,0)line${i}`).join("\n"),
    lrc: lrc(expected, "line"),
    trans: lrc(expected, "translation"),
    yTrans: lrc(times, "other"),
    roma: lrc(expected, "roman"),
    yRoma: lrc(times, "other"),
  };
  const lines = syncLyrics(data);
  assert.deepEqual(
    lines.map((l) => l.at),
    expected,
  );
  assert.ok(
    lines.every(
      (l, i) => l.trans === "translation" + i && l.roma === "roman" + i,
    ),
  );
  const cached = syncLyrics({
    yrc: data.yrc,
    lrc: data.lrc,
    trans: lrc(times, "translation"),
    roma: lrc(times, "roman"),
  });
  assert.deepEqual(cached, lines);
  assert.deepEqual(
    syncLyrics({ ...data, lrc: "" }).map((l) => l.at),
    times,
  );
});
test("sparse legacy subtitles keep their original rows on the LRC clock", () => {
  const lines = syncLyrics({
    lrc: "[00:01]A\n[00:05]B\n[00:09]C",
    yrc: "[2000,3000]A\n[6000,2000]B\n[10000,1000]C",
    trans: "[00:02]甲\n[00:10]丙",
  });
  assert.deepEqual(lines.map((line) => line.trans), ["甲", undefined, "丙"]);
});
test("even normal YRC timings never override LRC or its auxiliary tracks", () => {
  const lines = syncLyrics({
    yrc: "[1000,1500]A\n[2500,1500]B\n[4000,1500]C",
    lrc: "[00:01]A\n[00:02]B\n[00:03]C",
    trans: "[00:02]plain",
    yTrans: "[00:02.50]timed",
    roma: "[00:02]plain",
    yRoma: "[00:02.50]roman",
  });
  assert.deepEqual(lines[1], {
    at: 2000,
    text: "B",
    trans: "plain",
    roma: "plain",
  });
});
test("simulated login, credential isolation, pagination, fallback and logout", async (t) => {
  const wrap = (body) => ({ body });
  let app;
  const server = createServer((req, res) => app(req, res)).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => server.close());
  const host = "127.0.0.1:" + server.address().port;
  app = createApp(
    {
      login_qr_key: () => wrap({ data: { unikey: "test" } }),
      login_qr_create: () =>
        wrap({ data: { qrurl: "https://music.163.com/login?codekey=test" } }),
      login_qr_check: () =>
        wrap({
          code: 803,
          cookie: "MUSIC_U=fake; Path=/; HttpOnly; __csrf=fake2",
        }),
      login_status: ({ cookie }) => {
        assert.equal(cookie, "MUSIC_U=fake;__csrf=fake2");
        return wrap({
          data: { profile: { userId: 12, nickname: "demo", vipType: 11 } },
        });
      },
      user_playlist: ({ uid, cookie, offset }) => {
        assert.equal(uid, 12);
        assert.match(cookie, /MUSIC_U=fake/);
        return wrap({ more: offset === 0, playlist: [{ id: offset + 1 }] });
      },
      song_url_v1: ({ id, level, crypto, cookie }) => {
        if (crypto !== "weapi" || !cookie.includes("MUSIC_U=fake"))
          throw Error();
        if (id === 1) throw { body: { code: -460 } };
        return wrap({
          data: [
            {
              url: "https://m1.music.126.net/web",
              type: id === 4 ? "mp3" : "flac",
              level: id === 4 ? "exhigh" : level,
              br: id === 4 ? 320000 : 2000000,
            },
          ],
        });
      },
      song_url: ({ id }) =>
        wrap({
          data: [
            id === 4
              ? {
                  url: "https://m1.music.126.net/full",
                  level: "lossless",
                  br: 999000,
                }
              : {
                  url: "http://m1.music.126.net/test",
                  level: "exhigh",
                  br: 320000,
                  freeTrialInfo: {},
                },
          ],
        }),
    },
    host,
  );
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  async function post(action, params = {}) {
    const res = await fetch(base + action, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Nora": "1" },
      body: JSON.stringify(params),
    });
    return res.json();
  }

  assert.equal((await fetch(base + "me", { method: "POST" })).status, 403);
  const { token } = await post("qr");
  assert.equal((await post("check", { token: "wrong" })).code, 800);
  const result = await post("check", { token });
  assert.equal(result.profile.id, 12);
  assert.ok(!JSON.stringify(result).includes("fake"));
  assert.deepEqual(
    (await post("library")).map((x) => x.id),
    [1, 101],
  );
  const s = await post("play", { id: 1, level: "hires" });
  assert.ok(s.fallback && s.trial);
  assert.equal(s.level, "exhigh");
  for (const level of ["hires", "lossless"]) {
    const web = await post("play", { id: 2, level });
    assert.equal(web.level, level);
    assert.ok(web.probe && !web.fallback);
  }
  const full = await post("play", { id: 4, level: "hires" });
  assert.equal(full.level, "lossless");
  assert.ok(full.fallback && !full.trial);
  await post("logout");
  assert.equal(await post("me"), null);
  assert.ok((await post("library")).error);
});

test("cross-platform default data and login directories preserve Windows paths", () => {
  assert.equal(
    defaultDataDir("win32", { LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\u"),
    join("C:\\Local", "Nidal", "Data"),
  );
  assert.equal(
    defaultDataDir("darwin", {}, "/Users/u"),
    join("/Users/u", "Library", "Application Support", "Nora", "Data"),
  );
  assert.equal(
    defaultDataDir("linux", { XDG_DATA_HOME: "/custom/data" }, "/home/u"),
    join("/custom/data", "nora"),
  );
  assert.equal(
    defaultDataDir("linux", {}, "/home/u"),
    join("/home/u", ".local", "share", "nora"),
  );

  assert.equal(
    defaultLoginDir("win32", { LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\u"),
    join("C:\\Local", "Nora"),
  );
  assert.equal(
    defaultLoginDir("darwin", {}, "/Users/u"),
    join("/Users/u", "Library", "Application Support", "Nora"),
  );
  assert.equal(
    defaultLoginDir("linux", { XDG_CONFIG_HOME: "/custom/cfg" }, "/home/u"),
    join("/custom/cfg", "nora"),
  );
  assert.equal(
    defaultLoginDir("linux", {}, "/home/u"),
    join("/home/u", ".config", "nora"),
  );
});

test("aesLoginStore encrypts cookies, rejects tampering, and clears cleanly", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "nora-aes-login-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = randomBytes(32);
  const store = aesLoginStore(dir, () => key);
  const secret = "MUSIC_U=mock-session-secret";
  assert.equal(store.read(), "");
  store.save(secret);
  const raw = readFileSync(join(dir, "login.dat"));
  assert.equal(raw.subarray(0, 5).toString("utf8"), "NORA1");
  assert.ok(!raw.includes(secret));
  assert.equal(store.read(), secret);
  // Flip one byte in the ciphertext/tag and confirm decryption fails closed.
  raw[raw.length - 1] ^= 0xff;
  writeFileSync(join(dir, "login.dat"), raw);
  assert.equal(store.read(), "");
  // Wrong key also fails closed.
  store.save(secret);
  assert.equal(aesLoginStore(dir, () => randomBytes(32)).read(), "");
  store.clear();
  assert.equal(store.read(), "");
});
