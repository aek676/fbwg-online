import { expect, test } from "bun:test";

import manifest from "../../../extension/static/manifest.json";
import { games } from "./games.ts";

test("the website lists the games of the extension, in the same order", () => {
  const supported = manifest.content_scripts[0]?.matches.map((match) => match.split("/").at(-2));
  expect(games.map((game) => game.id)).toEqual(supported as string[]);
});
