// Publishes the current commit as a new version, with the extension as a zip.
import { $ } from "bun";

import { nextVersion } from "./version.ts";

const root = `${import.meta.dir}/..`;
$.cwd(root);

const [last = ""] = (await $`git tag --list ${"v*"} --sort=-version:refname`.text()).split("\n");
const range = last ? `${last}..HEAD` : "HEAD";
// Only the commits that touch the extension: its folder is the current one.
const subjects = (await $`git log --format=%s ${range} -- .`.text()).split("\n").filter(Boolean);
if (subjects.length === 0) {
  console.log(`Nothing new since ${last}`);
  process.exit();
}

const head = (await $`git rev-parse HEAD`.text()).trim();
const version = nextVersion(last, subjects);
// A fixed name, so that .../releases/latest/download/fbwg-online.zip always works.
const zip = "fbwg-online.zip";
await $`bun scripts/build.ts`.env({ ...process.env, VERSION: version });
await $`rm -f ${zip} && cd dist && zip -qr ../${zip} .`;
const notes = subjects.map((subject) => `- ${subject}`).join("\n");
if (process.argv.includes("--dry-run")) console.log(`v${version}\n${notes}`);
else await $`gh release create v${version} ${zip} --target ${head} --notes ${notes}`;
