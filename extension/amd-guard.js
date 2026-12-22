// Wallet extensions such as Backpack inject scripts that call define() without
// a module name. RequireJS then aborts and the game stays black. Every module
// of the game is named, so unnamed calls can be dropped safely.
(() => {
  let define;
  Object.defineProperty(window, "define", {
    configurable: true,
    get: () => define,
    set(original) {
      if (typeof original !== "function") return void (define = original);
      define = (name, ...rest) => {
        if (typeof name === "string") return original(name, ...rest);
      };
      define.amd = original.amd;
    },
  });
})();
