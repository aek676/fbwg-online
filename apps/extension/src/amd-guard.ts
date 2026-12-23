// Wallet extensions such as Backpack inject scripts that call define() without
// a module name. RequireJS then aborts and the game stays black. Every module
// of the game is named, so unnamed calls can be dropped safely.
type Define = ((...args: unknown[]) => unknown) & { amd?: unknown };

let define: Define | undefined;

Object.defineProperty(window, "define", {
  configurable: true,
  get: () => define,
  set(original: Define | undefined) {
    if (typeof original !== "function") {
      define = original;
      return;
    }
    define = (...args) => (typeof args[0] === "string" ? original(...args) : undefined);
    define.amd = original.amd;
  },
});

export {}; // without this it would not be a module
