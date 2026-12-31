import "./web-build.mjs";
import { startService } from "./server.mjs";
import { execFile } from "node:child_process";

function openBrowser(url) {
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

const { url, server } = await startService();
if (server) console.log("Close this window to stop Nora.");
console.log(url);
openBrowser(url);
