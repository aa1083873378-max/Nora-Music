import "./web-build.mjs";
import { startService } from "./server.mjs";
import { execFile } from "node:child_process";
const { url, server } = await startService();
if (server) console.log("Close this window to stop Nora.");
console.log(url);
execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
  windowsHide: true,
});
