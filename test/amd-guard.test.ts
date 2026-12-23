import { afterAll, beforeAll, expect, jest, test } from "bun:test";

type Define = ((...args: unknown[]) => void) & { amd?: object };
const page = globalThis as { window?: unknown; define?: Define };

beforeAll(async () => {
  page.window = page;
  await import("../src/amd-guard.ts");
});
afterAll(() => {
  delete page.define;
  delete page.window;
});

test("other extensions cannot define modules without a name", () => {
  const amd = {};
  const original = Object.assign(jest.fn(), { amd });
  page.define = original; // as RequireJS does
  const factory = () => {};
  page.define?.(factory);
  page.define?.([], factory);
  expect(original).not.toHaveBeenCalled();
  page.define?.("States/Menu", [], factory);
  expect(original).toHaveBeenCalledWith("States/Menu", [], factory);
  expect(page.define?.amd).toBe(amd);
});
