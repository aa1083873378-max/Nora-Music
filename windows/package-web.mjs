import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { extractAll } from "@electron/asar";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
mkdirSync(".local", { recursive: true });
const folder = mkdtempSync(resolve(".local", "web-package-"));
// Use the exact runtime and production dependencies checked by electron-builder.
// Only explicitly listed entries are included in the web distribution.
const asar = resolve("release/win-unpacked/resources/app.asar");
extractAll(asar, folder);
if (
  JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version !==
  version
)
  throw Error("Rebuild the Windows package first");
cpSync("web-runtime.mjs", join(folder, "web-runtime.mjs"));
writeFileSync(
  join(folder, "Nora.cmd"),
  [
    "@echo off",
    'cd /d "%~dp0"',
    "node web-runtime.mjs %*",
    "if errorlevel 1 pause",
    "",
  ].join("\r\n"),
);
const file = resolve("release", "Nora-Web-" + version + ".zip");
execFileSync(
  "tar.exe",
  [
    "-a",
    "-cf",
    file,
    "-C",
    folder,
    "Nora.cmd",
    "package.json",
    "web-runtime.mjs",
    "windows/updates.mjs",
    "server.mjs",
    "shared.mjs",
    "audio-info.mjs",
    "login-store.mjs",
    "music-api.mjs",
    "listenbrainz.mjs",
    "dist",
    "node_modules",
  ],
  { windowsHide: true, stdio: "inherit" },
);
console.log(file);
