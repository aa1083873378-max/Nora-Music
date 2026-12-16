import { Dpapi } from "@primno/dpapi";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Both launchers use the same per-Windows-user file, independent of the HTTP port.
export function loginStore(
  folder = join(process.env.LOCALAPPDATA || homedir(), "Nora"),
) {
  const file = join(folder, "login.dat");
  const entropy = Buffer.from("Nora/login/v1");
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
      const temp = file + "." + process.pid + ".tmp";
      try {
        writeFileSync(temp, encrypted, { flag: "wx" });
        renameSync(temp, file);
      } finally {
        rmSync(temp, { force: true });
      }
    },
    clear() {
      rmSync(file, { force: true });
    },
  };
}
