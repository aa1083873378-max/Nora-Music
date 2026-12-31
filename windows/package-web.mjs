import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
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
const asarCandidates = [
  resolve("release/win-unpacked/resources/app.asar"),
  resolve("release/linux-unpacked/resources/app.asar"),
  resolve("release/mac-arm64/Nora.app/Contents/Resources/app.asar"),
  resolve("release/mac/Nora.app/Contents/Resources/app.asar"),
];
const asar = asarCandidates.find((p) => existsSync(p));
if (!asar) throw Error("Rebuild a packaged app first");
extractAll(asar, folder);
if (
  JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version !==
  version
)
  throw Error("Rebuild the packaged app first");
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
writeFileSync(
  join(folder, "nora.sh"),
  '#!/usr/bin/env sh\ncd "$(dirname "$0")"\nexec node web-runtime.mjs "$@"\n',
  { mode: 0o755 },
);
writeFileSync(
  join(folder, "Nora.command"),
  '#!/usr/bin/env sh\ncd "$(dirname "$0")"\nnode web-runtime.mjs "$@"\n',
  { mode: 0o755 },
);
const entries = [
  "Nora.cmd",
  "nora.sh",
  "Nora.command",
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
];
const file = resolve("release", "Nora-Web-" + version + ".zip");
if (process.platform === "win32") {
  execFileSync("tar.exe", ["-a", "-cf", file, "-C", folder, ...entries], {
    windowsHide: true,
    stdio: "inherit",
  });
} else {
  try {
    execFileSync("zip", ["-qry", file, ...entries], {
      cwd: folder,
      stdio: "inherit",
    });
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
    const script =
      "import os,sys,zipfile\nout,root,*items=sys.argv[1:]\nwith zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:\n for item in items:\n  p=os.path.join(root,item)\n  if os.path.isdir(p):\n   for d,_,fs in os.walk(p):\n    for f in fs:\n     fp=os.path.join(d,f); z.write(fp,os.path.relpath(fp,root))\n  else: z.write(p,item)";
    execFileSync("python3", ["-c", script, file, folder, ...entries], {
      stdio: "inherit",
    });
  }
}

// Mark POSIX launchers executable (0100755) in the ZIP central directory so
// unzipping on macOS and Linux preserves +x regardless of the packing OS.
const buf = readFileSync(file);
let eocd = -1;
for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
  if (buf.readUInt32LE(i) === 0x06054b50) {
    eocd = i;
    break;
  }
}
if (eocd === -1) throw Error("Invalid ZIP archive: EOCD not found");
const count = buf.readUInt16LE(eocd + 10);
let pos = buf.readUInt32LE(eocd + 16);
let patched = 0;
for (let i = 0; i < count; i++) {
  if (buf.readUInt32LE(pos) !== 0x02014b50)
    throw Error("Invalid ZIP archive: bad central directory entry");
  const nameLen = buf.readUInt16LE(pos + 28);
  const extraLen = buf.readUInt16LE(pos + 30);
  const commentLen = buf.readUInt16LE(pos + 32);
  const name = buf
    .subarray(pos + 46, pos + 46 + nameLen)
    .toString("utf8")
    .replace(/^\.\//, "");
  if (name === "nora.sh" || name === "Nora.command") {
    buf[pos + 5] = 3; // UNIX version made by
    buf.writeUInt32LE((0o100755 << 16) >>> 0, pos + 38);
    patched++;
  }
  pos += 46 + nameLen + extraLen + commentLen;
}
if (patched !== 2) throw Error("Expected both POSIX launchers in Web ZIP");
writeFileSync(file, buf);
console.log(file);
