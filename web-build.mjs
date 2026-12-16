// Only the source checkout has a compiler. Packaged clients use bundled assets.
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dirname;
const output = join(root, "dist");
const index = join(output, "index.html");

function needsBuild() {
  const built = statSync(index, { throwIfNoEntry: false });
  if (!built) return true;
  const assets = [
    ...readFileSync(index, "utf8").matchAll(
      /(?:src|href)="\.?(\/assets\/[^"]+)"/g,
    ),
  ];
  if (
    !assets.length ||
    assets.some(
      ([, file]) => !statSync(join(output, file), { throwIfNoEntry: false }),
    )
  )
    return true;
  const inputs = readdirSync(root).filter((name) =>
    /\.(?:tsx?|css|svg)$|^(?:index\.html|vite\.config\.js|package-lock\.json)$/.test(
      name,
    ),
  );
  inputs.push(
    "windows/settings.html",
    "windows/settings.css",
    "windows/settings.js",
  );
  return inputs.some(
    (name) => statSync(join(root, name)).mtimeMs > built.mtimeMs,
  );
}

if (needsBuild()) execSync("npm run build", { cwd: root, stdio: "inherit" });
