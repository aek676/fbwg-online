// Gets Mozilla's signature for the latest version and adds the .xpi to its release.
// Firefox only keeps signed extensions. Needs WEB_EXT_API_KEY and WEB_EXT_API_SECRET.
import { $ } from "bun";

$.cwd(`${import.meta.dir}/..`);

const { tagName: tag, assets } = await $`gh release view --json tagName,assets`.json();
// Mozilla signs each version once, and not every run publishes a new one.
if (assets.some((asset: { name: string }) => asset.name === "fbwg-online.xpi")) {
  console.log(`${tag} is already signed`);
  process.exit();
}
const version = tag.slice(1);
const signed = "dist-firefox/fbwg-online.xpi";
await $`bun scripts/build.ts`.env({ ...process.env, VERSION: version });
await $`rm -rf dist-firefox`;
// "unlisted": signed for us to hand out, not published in Mozilla's store.
await $`bunx web-ext@10.10.0 sign --channel unlisted --source-dir dist --artifacts-dir dist-firefox`;
await $`mv dist-firefox/*.xpi ${signed}`;
await $`gh release upload ${tag} ${signed} --clobber`;
