// Plays a real match between two simulated computers and compares both games.
// Usage: test/net.sh <delay> <jitter> <loss> node test/play.js [move|objects|rules]...
import { twoComputers } from "./computers.js";

const { a, b, close } = await twoComputers({ headless: true });
const both = (fn, arg) => Promise.all([a.evaluate(fn, arg), b.evaluate(fn, arg)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parts = process.argv.slice(2);
const wants = (part) => !parts.length || parts.includes(part);
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};
const until = async (name, fn, arg, timeout = 15000) => {
  const wait = (p) => p.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
  const [okA, okB] = await Promise.all([wait(a), wait(b)]);
  check(name, okA && okB, okA && okB ? "" : `(a: ${okA}, b: ${okB})`);
};
const text = (page) => page.locator("#fbwg-online #status").textContent();
const close2 = (p, q, max) => Math.hypot(p.x - q.x, p.y - q.y) < max;

// Helpers inside the page
const install = () => {
  const body = (o) => o.body.data;
  window.T = {
    level: () => Phaser.GAMES[0].state.states.level,
    where: (o) => { const p = body(o).GetPosition(); return { x: p.x, y: p.y }; },
    // Puts this player's own character somewhere, as if they had walked there.
    jump: (x, y) => {
      body(FBWG.sync.local).SetTransformXYRadians(x, y, 0);
      body(FBWG.sync.local).SetLinearVelocity(new box2d.b2Vec2(0, 0));
      body(FBWG.sync.local).SetAwake(true);
    },
    all: () => {
      const l = T.level();
      return {
        fb: T.where(l.pers1), wg: T.where(l.pers2),
        lever: l.objects.find((o) => o.options.type === "lever").state,
        box: T.where(l.objects.find((o) => o.options.type === "box")),
        platforms: l.objects.filter((o) => o.options.type === "platform").map(T.where),
        gems: FBWG.sync.gems.map((g) => !!g.taken),
        count: [l.pers1.data.diamonds, l.pers2.data.diamonds],
      };
    },
    record: () => {
      T.log = [];
      const tick = () => {
        T.log?.push({ t: performance.timeOrigin + performance.now(), fb: T.where(T.level().pers1), wg: T.where(T.level().pers2) });
        T.raf = requestAnimationFrame(tick);
      };
      tick();
    },
    stop: () => { cancelAnimationFrame(T.raf); return T.log; },
  };
};

try {
  // ---- Room ----
  await both(install);
  await both(() => { Phaser.GAMES[0].config.devSkipAds = true; });
  await a.click("#fbwg-online #create");
  await a.waitForFunction(() => /Sala/.test(document.querySelector("#fbwg-online").shadowRoot.getElementById("status").textContent));
  const code = (await text(a)).match(/Sala (\w+)/)[1];
  await b.fill("#fbwg-online #code", code);
  await b.click("#fbwg-online #join");
  await until("room connects", () => FBWG.sync?.online);

  // ---- Same level on both, chosen by the host ----
  await until("game loads", () => Phaser.GAMES[0].state.current === "load" && Phaser.GAMES[0].load.hasLoaded);
  // The visible button needs a third-party script that the tests block.
  await both(() => h5branding.SplashLoader.getInstance().onPlayButtonClick());
  await until("menu opens", () => ["menu", "levelMenu", "level"].includes(Phaser.GAMES[0].state.current));
  await a.evaluate(() => {
    const game = Phaser.GAMES[0];
    const temple = game.progress.get("temples")[0];
    game.currentTemple = temple;
    game.state.add("level", requirejs("States/Level/Level"));
    game.state.fade("level", true, false, temple.levels[0]);
  });
  const playing = () => FBWG.sync.running && !Phaser.GAMES[0].physics.box2d.paused;
  await until("both start the level", playing, null, 25000);

  // ---- Movement with the keyboard, both at once ----
  if (wants("move")) {
  await both(() => { T.record(); Object.assign(FBWG.sync.stats, { frames: 0, late: 0, snaps: 0 }); });
  await Promise.all([
    (async () => {
      await a.keyboard.down("ArrowRight"); await sleep(700);
      await a.keyboard.press("ArrowUp", { delay: 80 }); await sleep(300);
      await a.keyboard.up("ArrowRight"); await sleep(300);
      await a.keyboard.down("ArrowLeft"); await sleep(600); await a.keyboard.up("ArrowLeft");
    })(),
    (async () => {
      // The guest is Watergirl but may use the arrows too.
      await b.keyboard.down("d"); await sleep(500); await b.keyboard.up("d"); await sleep(200);
      await b.keyboard.press("w", { delay: 80 }); await sleep(500);
      await b.keyboard.down("ArrowLeft"); await sleep(400); await b.keyboard.up("ArrowLeft");
    })(),
  ]);
  await sleep(900);
  const [logA, logB] = await both(() => T.stop());
  const [stA, stB] = await both(() => ({ ...FBWG.sync.stats, delay: Math.round(FBWG.sync.clock.delay), fps: Phaser.GAMES[0].time.fps }));
  const [endA, endB] = await both(() => T.all());
  check("characters end in the same place", close2(endA.fb, endB.fb, 0.1) && close2(endA.wg, endB.wg, 0.1));
  // How far behind each player sees the other: the shift that fits best.
  const lag = (real, seen, who) => {
    let best = { error: Infinity };
    for (let shift = 0; shift <= 600; shift += 5) {
      let sum = 0, n = 0, i = 0;
      for (const s of seen) {
        while (i < real.length - 1 && real[i + 1].t < s.t - shift) i++;
        if (real[i].t > s.t - shift) continue;
        sum += Math.hypot(real[i][who].x - s[who].x, real[i][who].y - s[who].y); n++;
      }
      if (n && sum / n < best.error) best = { shift, error: sum / n };
    }
    return best;
  };
  const step = (log, who) => Math.max(...log.slice(1).map((s, i) => Math.hypot(s[who].x - log[i][who].x, s[who].y - log[i][who].y)));
  const [seenA, seenB] = [lag(logB, logA, "wg"), lag(logA, logB, "fb")];
  const report = (who, l, st) =>
    `${who}: sees the other ${l.shift} ms behind, path error ${l.error.toFixed(3)}, ` +
    `late frames ${((100 * st.late) / st.frames).toFixed(1)}%, snaps ${st.snaps}, buffer ${st.delay} ms, ${st.fps} fps`;
  console.log("     " + report("host ", seenA, stA) + `, biggest step ${step(logA, "wg").toFixed(2)} (real ${step(logB, "wg").toFixed(2)})`);
  console.log("     " + report("guest", seenB, stB) + `, biggest step ${step(logB, "fb").toFixed(2)} (real ${step(logA, "fb").toFixed(2)})`);
  console.log("     " + (await text(a)));

  }

  // ---- Shared objects, moved by the guest ----
  let sa, sb;
  if (wants("objects")) {
  const lever = await b.evaluate(() => T.where(T.level().objects.find((o) => o.options.type === "lever")));
  await b.evaluate(({ x, y }) => T.jump(x - 2.5, y + 0.3), lever);
  await sleep(500);
  await b.keyboard.down("a"); await sleep(900); await b.keyboard.up("a");
  await sleep(1800);
  [sa, sb] = await both(() => T.all());
  check("guest moves the lever", sa.lever === 1 && sb.lever === 1, `(a: ${sa.lever}, b: ${sb.lever})`);
  check("platforms match", sa.platforms.every((p, i) => close2(p, sb.platforms[i], 0.15)), JSON.stringify([sa.platforms, sb.platforms]));

  const before = sb.box;
  await b.evaluate(({ x, y }) => T.jump(x + 2.2, y), before);
  await sleep(400);
  await b.keyboard.down("d"); await sleep(1200); await b.keyboard.up("d");
  await sleep(1200);
  [sa, sb] = await both(() => T.all());
  check("guest moves the box", !close2(before, sb.box, 0.5), `(${(sb.box.x - before.x).toFixed(1)})`);
  check("box matches", close2(sa.box, sb.box, 0.15), JSON.stringify([sa.box, sb.box]));

  }

  // ---- Diamond, taken by the guest ----
  if (wants("rules")) {
  await b.evaluate(() => {
    const gem = FBWG.sync.gems.find((g) => g.data.char === "wg" && !g.taken);
    const p = gem.body.data.GetPosition();
    T.jump(p.x, p.y);
  });
  await sleep(1000);
  [sa, sb] = await both(() => T.all());
  check("diamonds match", sb.gems.includes(true) && `${sa.gems}${sa.count}` === `${sb.gems}${sb.count}`, `(${sb.count})`);

  // ---- Pause ----
  await a.keyboard.press("p");
  await until("pause is shared", () => Phaser.GAMES[0].paused, null, 3000);
  await b.keyboard.press("p");
  await until("resume is shared", () => !Phaser.GAMES[0].paused, null, 3000);

  // ---- Death of the guest, then the guest restarts ----
  await b.evaluate(() => FBWG.sync.local.kill());
  await until("death is shared", () => Phaser.GAMES[0].state.current === "endGame", null, 6000);
  await sleep(500);
  await b.evaluate(() => T.level().retry());
  await until("restart is shared", playing, null, 15000);
  const epochs = await both(() => FBWG.sync.epoch);
  check("same round", epochs[0] === epochs[1], `(${epochs})`);

  // ---- Lost connection ----
  await b.evaluate(() => { for (const c of Object.values(FBWG.peer.connections).flat()) c.close(); });
  await sleep(500);
  await until("reconnects and restarts", () => FBWG.sync.online && FBWG.sync.running && !Phaser.GAMES[0].physics.box2d.paused, null, 20000);

  // ---- Finish ----
  await sleep(500);
  await both(() => {
    const door = FBWG.sync.isHost ? T.level().door1 : T.level().door2;
    const p = door.body.data.GetPosition();
    T.jump(p.x, p.y + 1.2);
  });
  await until("both finish", () => T.level().ended && Phaser.GAMES[0].state.current === "endGame", null, 10000);
  }
} catch (e) {
  failures++;
  console.log("FAIL", e.message.split("\n")[0], `(a: ${await text(a)} | b: ${await text(b)})`);
}
for (const [name, page] of [["a", a], ["b", b]])
  for (const e of new Set(page.errors)) { failures++; console.log(`FAIL page error in ${name}: ${e}`); }
if (process.env.SHOTS) for (const [n, p] of [["a", a], ["b", b]]) await p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }).catch(() => {});
await close();
console.log(failures ? `${failures} failures` : "all ok");
process.exit(failures ? 1 : 0);
