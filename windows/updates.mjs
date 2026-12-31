import { createHash, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export const repo = "aa1083873378-max/Nora-Music";
const releaseKey =
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA31TicsEX3BiK49TboJPLyUIrf328R4+PYv1nl8K/5MA=\n-----END PUBLIC KEY-----";
const maxSize = 350 * 1024 * 1024;
const stable = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const rank = (v) => v.split(".").reduce((n, x) => n * 10000 + Number(x), 0);
export const releasesURL = "https://github.com/" + repo + "/releases";
const accelerator = "https://gh-proxy.org/";

export const TARGETS = {
  "win32-x64": {
    label: "Nora Windows x64",
    header: "Nora-Windows-Ed25519",
    shaLabel: "Windows SHA-256",
    file: (v) => "Nora-Setup-" + v + "-x64.exe",
  },
  "win32-arm64": {
    label: "Nora Windows arm64",
    header: "Nora-Windows-arm64-Ed25519",
    shaLabel: "Windows ARM64 SHA-256",
    file: (v) => "Nora-Setup-" + v + "-arm64.exe",
  },
  "darwin-arm64": {
    label: "Nora macOS arm64",
    header: "Nora-macOS-arm64-Ed25519",
    shaLabel: "macOS Apple Silicon SHA-256",
    file: (v) => "Nora-" + v + "-mac-arm64.dmg",
  },
  "darwin-x64": {
    label: "Nora macOS x64",
    header: "Nora-macOS-x64-Ed25519",
    shaLabel: "macOS Intel SHA-256",
    file: (v) => "Nora-" + v + "-mac-x64.dmg",
  },
  "linux-x64-appimage": {
    label: "Nora Linux x64 AppImage",
    header: "Nora-Linux-x64-AppImage-Ed25519",
    shaLabel: "Linux x64 AppImage SHA-256",
    file: (v) => "Nora-" + v + "-linux-x64.AppImage",
  },
  "linux-arm64-appimage": {
    label: "Nora Linux arm64 AppImage",
    header: "Nora-Linux-arm64-AppImage-Ed25519",
    shaLabel: "Linux ARM64 AppImage SHA-256",
    file: (v) => "Nora-" + v + "-linux-arm64.AppImage",
  },
  "linux-x64-deb": {
    label: "Nora Linux x64 deb",
    header: "Nora-Linux-x64-deb-Ed25519",
    shaLabel: "Linux x64 deb SHA-256",
    file: (v) => "Nora-" + v + "-linux-x64.deb",
  },
  "linux-arm64-deb": {
    label: "Nora Linux arm64 deb",
    header: "Nora-Linux-arm64-deb-Ed25519",
    shaLabel: "Linux ARM64 deb SHA-256",
    file: (v) => "Nora-" + v + "-linux-arm64.deb",
  },
  web: {
    label: "Nora Web",
    header: "Nora-Web-Ed25519",
    shaLabel: "Web SHA-256",
    file: (v) => "Nora-Web-" + v + ".zip",
  },
};

function labelForName(name) {
  if (name.startsWith("Nora-Web-")) return TARGETS.web.label;
  if (name.endsWith("-arm64.exe")) return TARGETS["win32-arm64"].label;
  if (name.endsWith("-mac-arm64.dmg")) return TARGETS["darwin-arm64"].label;
  if (name.endsWith("-mac-x64.dmg")) return TARGETS["darwin-x64"].label;
  if (name.endsWith("-linux-x64.AppImage"))
    return TARGETS["linux-x64-appimage"].label;
  if (name.endsWith("-linux-arm64.AppImage"))
    return TARGETS["linux-arm64-appimage"].label;
  if (name.endsWith("-linux-x64.deb")) return TARGETS["linux-x64-deb"].label;
  if (name.endsWith("-linux-arm64.deb"))
    return TARGETS["linux-arm64-deb"].label;
  return TARGETS["win32-x64"].label;
}

export function signedBytes({ name, size, digest }) {
  return Buffer.from([labelForName(name), name, size, digest].join("\n"));
}

export function selectUpdate(
  releases,
  installed,
  key = releaseKey,
  web = false,
  target = "win32-x64",
) {
  if (!stable.test(installed) || !Array.isArray(releases))
    throw Error("version");
  const spec = TARGETS[web ? "web" : target];
  if (!spec) throw Error("target");
  const sigPattern = new RegExp(
    "^" + spec.header + ": ([A-Za-z0-9+/]{86}==)\\r?$",
    "m",
  );
  let best;
  for (const r of releases) {
    if (r.draft || r.prerelease || !r.tag_name?.startsWith("v")) continue;
    const version = r.tag_name.slice(1);
    if (
      !stable.test(version) ||
      rank(version) <= rank(best?.version ?? installed)
    )
      continue;
    const name = spec.file(version);
    const asset = r.assets?.find(
      (a) => a.name === name && a.state === "uploaded",
    );
    if (!asset) continue;
    const { size, id, digest } = asset;
    const signature = r.body?.match(sigPattern)?.[1];
    if (
      !signature ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > maxSize ||
      !/^sha256:[a-f0-9]{64}$/.test(digest) ||
      !verify(null, signedBytes(asset), key, Buffer.from(signature, "base64"))
    )
      throw Error("signature");
    best = { version, name, size, digest, id };
  }
  return best;
}

async function bounded(response, max) {
  const chunks = [];
  let n = 0;
  for await (const bytes of response.body) {
    if ((n += bytes.length) > max) throw Error("size");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

// No account, cookies or API tokens. The installer name and expected hash come
// only from a verified signed entry. Never use a server-supplied download URL.
export async function findRelease(
  version,
  route,
  signal,
  request = fetch,
  web = false,
  target = "win32-x64",
) {
  const proxy = route === "mirror" ? accelerator : "";
  const api = "https://api.github.com/repos/" + repo + "/releases?per_page=20";
  const manifest = proxy + releasesURL + "/latest/download/nora-release.json";
  for (const url of proxy ? [manifest, api] : [api, manifest]) {
    let releases;
    try {
      const response = await request(url, {
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        continue;
      }
      releases = JSON.parse(await bounded(response, 2 * 1024 * 1024));
      if (
        !Array.isArray(releases) ||
        !releases.some((r) => r?.tag_name?.startsWith("v"))
      )
        continue;
    } catch {
      signal.throwIfAborted();
      continue;
    }
    const update = selectUpdate(releases, version, releaseKey, web, target);
    const source = proxy ? "GH-Proxy" : "GitHub";
    if (!update) return { source };
    const asset =
      releasesURL + "/download/v" + update.version + "/" + update.name;
    const proof = releases.filter((r) => r.tag_name === "v" + update.version);
    return {
      source,
      update,
      manifest: proof,
      download: rangedDownload(proxy + asset, update.size, signal, request),
    };
  }
  throw Error("access");
}

// Use a sliding window, writing only a contiguous, verified-length prefix to
// disk. Keep memory bounded and resume from the actual length after an exit.
export function rangedDownload(
  url,
  size,
  signal,
  request = fetch,
  chunkSize = 2 * 1024 * 1024,
) {
  async function* download(start = 0) {
    const controller = new AbortController();
    let target = url;
    async function range(offset, first) {
      const end = Math.min(size, offset + chunkSize) - 1;
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await request(target, {
            credentials: "omit",
            cache: "no-store",
            headers: { Range: "bytes=" + offset + "-" + end },
            signal: AbortSignal.any([
              signal,
              controller.signal,
              AbortSignal.timeout(90000),
            ]),
          });
          if (first && response.status === 200 && response.body)
            return { stream: response.body };
          const expected = "bytes " + offset + "-" + end + "/" + size;
          if (
            response.status !== 206 ||
            response.headers.get("content-range") !== expected
          ) {
            await response.body?.cancel();
            throw Error("range");
          }
          if (
            first &&
            response.url.startsWith(
              "https://release-assets.githubusercontent.com/",
            )
          )
            target = response.url;
          const block = await bounded(response, end - offset + 1);
          if (block.length !== end - offset + 1) throw Error("size");
          return { block };
        } catch (e) {
          signal.throwIfAborted();
          controller.signal.throwIfAborted();
          if (attempt >= 2) throw e;
          target = url;
        }
      }
    }
    try {
      if (start === size) return;
      const first = await range(start, true);
      if (first.stream) {
        // Some CDNs ignore Range. Discard already-persisted bytes exactly once.
        let skip = start;
        for await (const chunk of first.stream) {
          const n = Math.min(skip, chunk.length);
          skip -= n;
          if (chunk.length > n) yield chunk.subarray(n);
        }
        return;
      }
      yield first.block;
      let offset = start + first.block.length;
      const pending = [];
      while (offset < size || pending.length) {
        while (offset < size && pending.length < 4) {
          pending.push(range(offset, false).catch((error) => ({ error })));
          offset += chunkSize;
        }
        const { block, error } = await pending.shift();
        if (error) throw error;
        yield block;
      }
    } finally {
      controller.abort();
    }
  }
  return Object.assign(download, { resume: true });
}

export async function matches(file, info) {
  try {
    if ((await stat(file)).size !== info.size) return false;
    const hash = createHash("sha256");
    for await (const block of createReadStream(file)) hash.update(block);
    return "sha256:" + hash.digest("hex") === info.digest;
  } catch {
    return false;
  }
}

export async function prepareUpdate(
  folder,
  info,
  download,
  progress = () => {},
) {
  await mkdir(folder, { recursive: true });
  const file = join(folder, info.name);
  if (await matches(file, info)) return file;
  const part = file + "." + info.digest.slice(7) + ".part";
  let bytes = download.resume
    ? await stat(part).then(
        (s) => s.size,
        () => 0,
      )
    : 0;
  if (bytes > info.size) bytes = 0;
  if (!bytes) await rm(part, { force: true });
  try {
    const handle = await open(part, bytes ? "a" : "wx");
    try {
      progress(Math.floor((100 * bytes) / info.size));
      for await (const block of download(bytes)) {
        bytes += block.length;
        if (bytes > info.size) throw Error("size");
        await handle.writeFile(block);
        progress(Math.floor((100 * bytes) / info.size));
      }
    } finally {
      await handle.close();
    }
    if (bytes !== info.size) throw Error("incomplete");
    if (!(await matches(part, info))) throw Error("integrity");
    await rename(part, file);
    return file;
  } catch (e) {
    if (!download.resume || ["integrity", "size"].includes(e.message))
      await rm(part, { force: true });
    throw e;
  }
}
