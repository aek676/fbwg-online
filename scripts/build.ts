// Builds the extension into dist/, ready for "Load unpacked".
import { rm } from "node:fs/promises";

import { version } from "../package.json";
import manifest from "../static/manifest.json";

const root = `${import.meta.dir}/..`;
await rm(`${root}/dist`, { recursive: true, force: true });
// Content scripts cannot be modules, hence "iife".
await Bun.build({ entrypoints: [`${root}/src/main.ts`], outdir: `${root}/dist`, format: "iife" });
await Bun.write(`${root}/dist/manifest.json`, JSON.stringify({ ...manifest, version }, null, 2));
