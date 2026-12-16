import { once } from "node:events";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import upstream from "NeteaseCloudMusicApi";
import logger from "NeteaseCloudMusicApi/util/logger.js";
import { createMusicApi, requestError } from "./music-api.mjs";
import { musicStore } from "./shared.mjs";
import { loginStore } from "./login-store.mjs";
import { audioProbes } from "./audio-info.mjs";
// Upstream errors can contain Set-Cookie headers.
logger.error = () => {};

// The backend stays resident, while Vite can replace dist during a session.
// Its index includes content-hashed script and stylesheet names.
const backend = createHash("sha256");
for (const file of [
  "server.mjs",
  "music-api.mjs",
  "listenbrainz.mjs",
  "shared.mjs",
  "audio-info.mjs",
  "login-store.mjs",
]) {
  backend.update(readFileSync(new URL(file, import.meta.url)));
}
function serviceBuild() {
  try {
    return backend
      .copy()
      .update(readFileSync(new URL("./dist/index.html", import.meta.url)))
      .digest("hex");
  } catch {
    return null;
  }
}

export function createApp(
  ncm = upstream,
  host = "127.0.0.1:17321",
  folder,
  logins,
) {
  const app = express();
  const store = musicStore(folder);
  const probes = audioProbes();
  const clients = new Set();
  app.locals.clients = clients;
  function notify(req, change) {
    const event = JSON.stringify({ change, origin: req.get("X-Nora-Client") });
    for (const res of clients) res.write("data: " + event + "\n\n");
  }

  const api = createMusicApi(ncm, logins, probes);
  app.use((req, res, next) => {
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    )
      return res.sendStatus(403);
    res.set({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; connect-src 'self' https://*.music.126.net; img-src 'self' data: blob: https://*.126.net; font-src 'self' data:; media-src https://*.126.net https://*.163.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    });
    next();
  });
  app.get("/events", (req, res) => {
    if (req.get("Sec-Fetch-Site") !== "same-origin") return res.sendStatus(403);
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    });
    res.write(": connected\n\n");
    clients.add(res);
    res.on("close", () => clients.delete(res));
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.get("X-Nora") !== "1") return res.sendStatus(403);
    next();
  });
  app.post("/api/cache", express.json({ limit: "16mb" }), (req, res) => {
    const { key, op } = req.body;
    const scope = api.scope;
    if (typeof key !== "string" || !key.startsWith(scope + ":"))
      return res.sendStatus(403);
    const result = store(scope, req.body);
    if (op !== "read") notify(req, key.slice(scope.length + 1));
    res.json(
      req.body.ackOnly && op === "write" ? { saved: result.saved } : result,
    );
  });
  app.post("/api/:action", express.json(), async (req, res) => {
    const action = req.params.action;
    const result = await api.run(action, req.body, (change = "account") =>
      notify(req, change),
    );
    res.json(
      action === "service" ? { ...result, build: serviceBuild() } : result,
    );
  });
  app.use(
    express.static(fileURLToPath(new URL("./dist/", import.meta.url)), {
      setHeaders(res, file) {
        if (file.endsWith("index.html"))
          res.setHeader("Cache-Control", "no-store");
        else if (/[-\w]+-[\w-]{8}\.(?:js|css|woff2|svg)$/.test(file))
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );
  app.use((err, req, res, next) =>
    res
      .status(err.publicMessage ? err.status : 502)
      .json({ error: requestError(err) }),
  );
  return app;
}
// Older desktop builds also speak protocol 2, but serve their own older UI.
export async function findService(port) {
  const url = "http://127.0.0.1:" + port + "/";
  const existing = await fetch(url + "api/service", {
    method: "POST",
    headers: { "X-Nora": "1" },
    signal: AbortSignal.timeout(1500),
    redirect: "error",
  })
    .then((r) => r.json())
    .catch(() => null);
  if (
    existing?.name === "Nora" &&
    existing.protocol === 2 &&
    existing.build &&
    existing.build === serviceBuild()
  )
    return url;
}
export async function startService(testing = false) {
  const ports = testing ? [17329] : [17321, 17322];
  if (!testing) {
    for (const port of ports) {
      const url = await findService(port);
      if (url) return { url };
    }
  }
  for (const port of ports) {
    const host = "127.0.0.1:" + port;
    const service = createApp(
      undefined,
      host,
      testing ? ":memory:" : undefined,
      testing ? undefined : loginStore(),
    );
    const server = service.listen(port, "127.0.0.1");
    try {
      await once(server, "listening");
      return { url: "http://" + host + "/", server, service };
    } catch (error) {
      if (testing || error.code !== "EADDRINUSE") throw error;
      const url = await findService(port);
      if (url) return { url };
    }
  }
  throw Object.assign(Error("Nora ports are busy"), { code: "EADDRINUSE" });
}
if (import.meta.main) {
  await import("./web-build.mjs");
  const { url } = await startService();
  console.log("Nora " + url);
}
