import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const limits = {
  library: 1,
  history: 1,
  quality: 1,
  playlist: 60,
  lyrics: 200,
};
export function defaultDataDir(
  platform = process.platform,
  env = process.env,
  home = homedir(),
) {
  if (platform === "win32") return join(env.LOCALAPPDATA || home, "Nidal", "Data");
  if (platform === "darwin")
    return join(home, "Library", "Application Support", "Nora", "Data");
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), "nora");
}
export function musicStore(folder = defaultDataDir()) {
  let db;
  return function access(scope, { key, op, data, saved, preload }) {
    const match =
      /^(guest|\d+):(library|history|quality|playlist:\d+|lyrics:\d+)$/.exec(
        key,
      );
    if (!match || match[1] !== scope) throw Error("Wrong account");
    const kind = match[2].split(":")[0];
    if (!db) {
      if (folder !== ":memory:") mkdirSync(folder, { recursive: true });
      db = new DatabaseSync(
        folder === ":memory:" ? folder : join(folder, "music.sqlite"),
      );
      db.exec(
        "CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, bucket TEXT, saved INTEGER, value TEXT)",
      );
    }
    if (op === "expire" && kind === "playlist") {
      db.prepare("UPDATE cache SET saved=0 WHERE key=?").run(key);
      return null;
    }
    if (op === "read" && preload) {
      // Keep startup independent of the size of a user's playlist collection.
      // SQLite can measure TEXT bytes without reading overflow pages.
      const entries = [];
      const read = db.prepare("SELECT value FROM cache WHERE key=?");
      let budget = 512 * 1024;
      for (const row of db
        .prepare(
          `
        SELECT key,saved,octet_length(value) AS bytes,
               bucket IN (?, ?, ?) AS essential
        FROM cache WHERE key GLOB ? ORDER BY essential DESC,saved DESC,rowid DESC
      `,
        )
        .iterate(
          scope + ":library",
          scope + ":history",
          scope + ":quality",
          scope + ":*",
        )) {
        if (!row.essential && row.bytes > budget) continue;
        budget -= row.bytes;
        const { key, saved } = row;
        entries.push({ key, saved, data: JSON.parse(read.get(key).value) });
      }
      return { entries };
    }
    const row =
      op !== "write" &&
      db.prepare("SELECT saved,value FROM cache WHERE key=?").get(key);
    const old = row ? { saved: row.saved, data: JSON.parse(row.value) } : null;
    if (op === "read") return old;
    if (op === "import" && old) {
      if (kind !== "history") return old;
      const [first, last] =
        saved > old.saved ? [data, old.data] : [old.data, data];
      const seen = new Set();
      data = [...first, ...last]
        .filter((t) => !seen.has(t.id) && seen.add(t.id))
        .slice(0, 100);
      saved = Math.max(saved, old.saved);
    } else if (op === "play" && kind === "history") {
      data = [data, ...(old?.data ?? []).filter((t) => t.id !== data.id)].slice(
        0,
        100,
      );
    } else if (!["write", "import"].includes(op))
      throw Error("Invalid operation");
    if (
      kind === "quality" &&
      !["standard", "exhigh", "lossless", "hires"].includes(data)
    )
      throw Error("Invalid quality");
    if (kind === "history" && !Array.isArray(data))
      throw Error("Invalid history");
    const when =
      op === "import" && Number.isSafeInteger(saved)
        ? Math.min(saved, Date.now())
        : Date.now();
    const bucket = scope + ":" + kind;
    db.prepare("INSERT OR REPLACE INTO cache VALUES(?,?,?,?)").run(
      key,
      bucket,
      when,
      JSON.stringify(data),
    );
    db.prepare(
      "DELETE FROM cache WHERE key IN (SELECT key FROM cache WHERE bucket=? ORDER BY saved DESC,rowid DESC LIMIT -1 OFFSET ?)",
    ).run(bucket, limits[kind]);
    return { saved: when, data };
  };
}
