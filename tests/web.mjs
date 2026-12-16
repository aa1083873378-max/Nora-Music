import { createApp, findService } from "../server.mjs";
import { once } from "node:events";
import { spawn } from "node:child_process";

// All fixtures use temporary profiles. No saved account or personal database.
let server;
for (const port of [17321, 17322]) {
  if (await findService(port))
    throw Error("Close the matching local service before running web tests");
  if (server) continue;
  const app = createApp(undefined, "127.0.0.1:" + port, ":memory:");
  const instance = app.listen(port, "127.0.0.1");
  try {
    await once(instance, "listening");
    server = instance;
  } catch (e) {
    if (e.code !== "EADDRINUSE") throw e;
  }
}
if (!server) throw Error("Both local ports are busy");
const suites = process.argv.slice(2);
try {
  for (const suite of suites.length
    ? suites
    : [
        "shared",
        "cache",
        "artwork",
        "playlist-switch",
        "suggestions",
        "play-next",
        "recommendations",
        "features",
        "update-ui",
      ]) {
    console.log("Testing " + suite);
    const child = spawn(process.execPath, ["tests/" + suite + ".mjs"], {
      stdio: "inherit",
      windowsHide: true,
    });
    const [code] = await once(child, "exit");
    if (code !== 0) process.exitCode = 1;
  }
} finally {
  server.closeAllConnections();
  server.close();
}
