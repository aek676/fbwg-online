// Builds the extension into dist/, ready for "Load unpacked".
import { rm } from "node:fs/promises";

import manifest from "../static/manifest.json";

// Only releases have a version, see release.ts.
const version = process.env.VERSION ?? "0.0.0";
const root = `${import.meta.dir}/..`;
await rm(`${root}/dist`, { recursive: true, force: true });
// Content scripts cannot be modules, hence "iife".
await Bun.build({
  entrypoints: [`${root}/src/main.ts`],
  outdir: `${root}/dist`,
  format: "iife",
  define: { VERSION: JSON.stringify(version) },
});
await Bun.write(`${root}/dist/manifest.json`, JSON.stringify({ ...manifest, version }, null, 2));
