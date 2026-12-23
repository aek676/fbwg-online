// Gets Mozilla's signature for the latest version and adds the .xpi to its release.
// Firefox only keeps signed extensions. Needs WEB_EXT_API_KEY and WEB_EXT_API_SECRET.
import { $ } from "bun";

$.cwd(`${import.meta.dir}/..`);

const tag = (await $`gh release view --json tagName --jq .tagName`.text()).trim();
const version = tag.slice(1);
const signed = `dist-firefox/fbwg-online-${version}.xpi`;
await $`bun scripts/build.ts`.env({ ...process.env, VERSION: version });
await $`rm -rf dist-firefox`;
// "unlisted": signed for us to hand out, not published in Mozilla's store.
await $`bunx web-ext@10.10.0 sign --channel unlisted --source-dir dist --artifacts-dir dist-firefox`;
await $`mv dist-firefox/*.xpi ${signed}`;
await $`gh release upload ${tag} ${signed} --clobber`;
