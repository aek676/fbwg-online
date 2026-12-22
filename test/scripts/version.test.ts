import { expect, test } from "bun:test";

import { nextVersion } from "../../scripts/version.ts";

test.each([
  ["", ["feat: anything"], "0.1.0"],
  ["v0.1.0", ["fix(net): a bug"], "0.1.1"],
  ["v0.1.9", ["docs: a page", "ci: a job"], "0.1.10"],
  ["v0.1.3", ["fix: a bug", "feat(room): a room"], "0.2.0"],
  ["v0.2.3", ["refactor(net)!: another protocol"], "0.3.0"],
  ["v1.2.3", ["fix: explain feat: and !: in the text"], "1.2.4"],
])("after %p comes the right version", (last, subjects, expected) => {
  expect(nextVersion(last, subjects)).toBe(expected);
});
