// Entry point for the prebuilt Web ZIP. Source checkouts use launch.mjs.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  readFile,
  mkdir,
  mkdtemp,
  rename,
  writeFile,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
  findRelease,
  prepareUpdate,
  selectUpdate,
  matches,
} from "./windows/updates.mjs";

const run = promisify(execFile);
const local = join(import.meta.dirname, ".updates");
const version = JSON.parse(
  await readFile(new URL("./package.json", import.meta.url), "utf8"),
).version;

function launchBrowser(url) {
  if (process.platform === "win32")
    execFile(
      "rundll32.exe",
      ["url.dll,FileProtocolHandler", url],
      { windowsHide: true },
      () => {},
    );
  else if (process.platform === "darwin") execFile("open", [url], () => {});
  else execFile("xdg-open", [url], () => {});
}

async function extractZip(file, staging) {
  if (process.platform === "win32") {
    const tar = join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "tar.exe",
    );
    await run(tar, ["-xf", file, "-C", staging], { windowsHide: true });
    return;
  }
  if (process.platform === "darwin") {
    await run("/usr/bin/ditto", ["-x", "-k", file, staging]);
    return;
  }
  try {
    await run("unzip", ["-q", file, "-d", staging]);
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
    await run("python3", ["-m", "zipfile", "-e", file, staging]);
  }
}

// The running service never changes under a player. Stage the complete signed
// archive first, then publish just its manifest via an atomic rename.
export async function stage(folder, current, result) {
  if (!result.update) return false;
  const { update, download, manifest } = result;
  const verified = selectUpdate(manifest, current, undefined, true);
  if (
    !verified ||
    verified.digest !== update.digest ||
    verified.name !== update.name
  )
    throw Error("signature");
  await prepareUpdate(folder, verified, download);
  const temp = join(folder, crypto.randomUUID() + ".tmp");
  await writeFile(temp, JSON.stringify(manifest), { flag: "wx" });
  await rename(temp, join(folder, "ready.json"));
  return true;
}

export async function resolveRuntime(folder, current) {
  const ready = join(folder, "ready.json");
  if (!existsSync(ready)) return;
  const releases = JSON.parse(await readFile(ready, "utf8"));
  const info = selectUpdate(releases, current, undefined, true);
  if (!info) return;
  const file = join(folder, info.name);
  if (!(await matches(file, info))) throw Error("integrity");
  const dest = join(folder, info.version + "-" + info.digest.slice(7, 23));
  const entry = join(dest, "web-runtime.mjs");
  if (!existsSync(entry)) {
    const staging = await mkdtemp(join(folder, "unpack-"));
    try {
      await extractZip(file, staging);
      const pkg = JSON.parse(
        await readFile(join(staging, "package.json"), "utf8"),
      );
      if (
        pkg.version !== info.version ||
        !existsSync(join(staging, "dist", "index.html")) ||
        !existsSync(join(staging, "web-runtime.mjs"))
      )
        throw Error("archive");
      await rename(staging, dest);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  return pathToFileURL(entry).href;
}

export async function launch(folder, openBrowser = true) {
  const { startService } = await import("./server.mjs");
  const { url, server, service } = await startService();
  console.log("Nora Web " + version + "  " + url);
  if (openBrowser) launchBrowser(url);
  if (!server || process.env.NORA_NO_UPDATE === "1") return;
  const route =
    process.env.NORA_UPDATE_ROUTE === "mirror" ? "mirror" : "system";
  try {
    await mkdir(folder, { recursive: true });
    const result = await findRelease(
      version,
      route,
      AbortSignal.timeout(30 * 60000),
      fetch,
      true,
    );
    if (await stage(folder, version, result)) {
      console.log(
        "Nora Web " + result.update.version + " 已就绪，下次启动时更新",
      );
      for (const client of service.locals.clients)
        client.write(
          "data: " +
            JSON.stringify({
              change: "web-update",
              version: result.update.version,
            }) +
            "\n\n",
        );
    }
  } catch {
    console.warn("Nora Web 更新未完成，下次启动时重试");
  }
}

if (import.meta.main) {
  let runtime;
  try {
    const entry = await resolveRuntime(local, version);
    if (entry) runtime = await import(entry);
  } catch {
    console.warn("网页更新不可用，启动原版本");
  }
  const openBrowser = !process.argv.includes("--no-browser");
  if (runtime) {
    try {
      await runtime.launch(local, openBrowser);
    } catch {
      await launch(local, openBrowser);
    }
  } else await launch(local, openBrowser);
}
