import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const entropy = Buffer.from("Nora/login/v1");
const magic = Buffer.from("NORA1");
const keyringService = "music.nidal.desktop";
const keyringAccount = "login-key";

export function defaultLoginDir(
  platform = process.platform,
  env = process.env,
  home = homedir(),
) {
  if (platform === "win32") return join(env.LOCALAPPDATA || home, "Nora");
  if (platform === "darwin")
    return join(home, "Library", "Application Support", "Nora");
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "nora");
}

function writeAtomic(file, content, mode = 0o600) {
  const temp = file + "." + process.pid + ".tmp";
  try {
    writeFileSync(temp, content, { flag: "wx", mode });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function aesLoginStore(folder, getKey) {
  const file = join(folder, "login.dat");
  return {
    read() {
      try {
        const blob = readFileSync(file);
        if (blob.length < magic.length + 12 + 16) return "";
        if (!blob.subarray(0, magic.length).equals(magic)) return "";
        const iv = blob.subarray(magic.length, magic.length + 12);
        const tag = blob.subarray(magic.length + 12, magic.length + 28);
        const ciphertext = blob.subarray(magic.length + 28);
        const key = Buffer.from(getKey());
        if (key.length !== 32) return "";
        const decipher = createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAAD(entropy);
        decipher.setAuthTag(tag);
        return Buffer.concat([
          decipher.update(ciphertext),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        // A missing or unreadable record must never block a new QR login.
        return "";
      }
    },
    save(value) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const key = Buffer.from(getKey());
      if (key.length !== 32) throw Error("Invalid login key");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(entropy);
      const encrypted = Buffer.concat([
        cipher.update(Buffer.from(value, "utf8")),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      writeAtomic(file, Buffer.concat([magic, iv, tag, encrypted]), 0o600);
    },
    clear() {
      rmSync(file, { force: true });
    },
  };
}

function decodeKey(encoded) {
  if (!encoded) return null;
  const raw = Buffer.from(encoded, "base64");
  return raw.length === 32 ? raw : null;
}

function posixKey(folder, useKeyring) {
  if (
    useKeyring &&
    process.env.CI !== "true" &&
    process.env.NORA_NO_KEYRING !== "1"
  ) {
    if (process.platform === "darwin") {
      try {
        const existing = decodeKey(
          execFileSync(
            "/usr/bin/security",
            [
              "find-generic-password",
              "-s",
              keyringService,
              "-a",
              keyringAccount,
              "-w",
            ],
            {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
              timeout: 2000,
            },
          ).trim(),
        );
        if (existing) return existing;
      } catch {
        // Entry may not exist yet or Keychain may be locked/unavailable.
      }
      try {
        const raw = randomBytes(32);
        execFileSync(
          "/usr/bin/security",
          [
            "add-generic-password",
            "-U",
            "-s",
            keyringService,
            "-a",
            keyringAccount,
            "-w",
            raw.toString("base64"),
          ],
          { stdio: "ignore", timeout: 2000 },
        );
        return raw;
      } catch {
        // Fall through to local 0600 key file.
      }
    } else if (
      process.platform === "linux" &&
      process.env.DBUS_SESSION_BUS_ADDRESS
    ) {
      try {
        const existing = decodeKey(
          execFileSync(
            "secret-tool",
            [
              "lookup",
              "application",
              keyringService,
              "usage",
              keyringAccount,
            ],
            {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
              timeout: 1500,
            },
          ).trim(),
        );
        if (existing) return existing;
      } catch {
        // Entry may not exist yet or secret-tool/keyring may be unavailable.
      }
      try {
        const raw = randomBytes(32);
        execFileSync(
          "secret-tool",
          [
            "store",
            "--label=Nora Login Key",
            "application",
            keyringService,
            "usage",
            keyringAccount,
          ],
          {
            input: raw.toString("base64"),
            stdio: ["pipe", "ignore", "ignore"],
            timeout: 1500,
          },
        );
        return raw;
      } catch {
        // Fall through to local 0600 key file.
      }
    }
  }
  const keyFile = join(folder, ".login.key");
  try {
    const existing = readFileSync(keyFile);
    if (existing.length === 32) return existing;
  } catch {
    // Missing key file will be created below.
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const raw = randomBytes(32);
  writeAtomic(keyFile, raw, 0o600);
  return raw;
}

// All platforms store encrypted login data outside the HTTP port so desktop and web share it.
export function loginStore(folder = defaultLoginDir()) {
  if (process.platform === "win32") {
    let Dpapi;
    try {
      ({ Dpapi } = require("@primno/dpapi"));
    } catch {
      return aesLoginStore(folder, () => posixKey(folder, false));
    }
    const file = join(folder, "login.dat");
    return {
      read() {
        try {
          const bytes = Dpapi.unprotectData(
            readFileSync(file),
            entropy,
            "CurrentUser",
          );
          return Buffer.from(bytes).toString("utf8");
        } catch {
          // A missing or unreadable record must never block a new QR login.
          return "";
        }
      },
      save(value) {
        const encrypted = Dpapi.protectData(
          Buffer.from(value),
          entropy,
          "CurrentUser",
        );
        mkdirSync(folder, { recursive: true });
        writeAtomic(file, encrypted, 0o600);
      },
      clear() {
        rmSync(file, { force: true });
      },
    };
  }
  return aesLoginStore(folder, () =>
    posixKey(folder, folder === defaultLoginDir()),
  );
}
