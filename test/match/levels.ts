// Plays something in every level and compares both games.
// Usage: bun levels.ts <ping ms> <jitter ms> <loss %> [forest_01...]
import type { Vec2 } from "../../src/game/types.ts";
import type { Computer } from "./computers.ts";
import type { World } from "./page.ts";
import {
  a,
  args,
  b,
  both,
  check,
  enterRoom,
  hold,
  openMenu,
  playing,
  run,
  until,
} from "./session.ts";

/** Better pushed from a side; on everything else, it is better to stand. */
const PUSHED = ["box", "ball", "lever"];

const computers = [a, b];
const reached = { yes: 0, no: 0 };
const place = ({ page }: Computer, { x, y }: Vec2) =>
  page.evaluate(([x, y]) => helpers.jump(x, y), [x, y] as const);

/** Shows where two worlds differ. */
function differences(one: World, other: World, max: number) {
  const found: string[] = [];
  const compare = (what: string, p: unknown, q: unknown) => {
    const close = typeof p === "number" && typeof q === "number" ? Math.abs(p - q) <= max : p === q;
    if (!close) found.push(`${what}: ${JSON.stringify(p)} / ${JSON.stringify(q)}`);
  };
  const all = (what: string, p: unknown[], q: unknown[]) => {
    compare(`${what} count`, p.length, q.length);
    p.forEach((value, i) => compare(`${what} ${i}`, value, q[i]));
  };
  one.characters.forEach((p, i) => all(`character ${i}`, p, other.characters[i] ?? []));
  compare("object count", one.objects.length, other.objects.length);
  one.objects.forEach(({ type, state, bodies }, i) => {
    const twin = other.objects[i];
    const name = `${type} ${i}`;
    compare(`${name} type`, type, twin?.type);
    compare(`${name} state`, state, twin?.state);
    bodies.forEach((p, j) => all(`${name} body ${j} (x, y, angle)`, p, twin?.bodies[j] ?? []));
  });
  all("diamond taken", one.taken, other.taken);
  all("diamond counts", one.diamonds, other.diamonds);
  return found;
}

/** Waits until nothing moves, then both games must be equal. */
async function compare(name: string) {
  const read = () => both(() => helpers.snapshot());
  let [one, other] = await read();
  let still = false;
  for (let tries = 0; tries < 12 && !still; tries++) {
    await Bun.sleep(500);
    const [next, nextOther] = await read();
    still = !differences(one, next, 0.02).length && !differences(other, nextOther, 0.02).length;
    [one, other] = [next, nextOther];
  }
  const found = differences(one, other, 0.15);
  check(name, found.length === 0, `${still ? "" : "(still moving) "}${found.join("; ")}`);
}

async function startLevel(index: number) {
  const before = await a.page.evaluate(() => window.fbwg?.sync.round ?? 0);
  const file = await a.page.evaluate((index) => {
    const game = helpers.game();
    const temple = game.progress?.get("temples")[0];
    const data = temple?.levels[index];
    if (!data) throw new Error("No such level");
    game.currentTemple = temple;
    if (game.state.current === "level" || game.state.current === "endGame") {
      helpers.level().levelData = data;
      helpers.level().retry();
    } else {
      game.state.add("level", requirejs("States/Level/Level"));
      game.state.fade("level", true, false, data);
    }
    return data.filename;
  }, index);
  await Promise.all(
    computers.map(({ page }) =>
      page.waitForFunction(
        ([file, before]) =>
          window.fbwg?.sync.running &&
          !helpers.game().physics.box2d.paused &&
          window.fbwg.sync.round > before &&
          helpers.level().levelData.filename === file,
        [file, before] as const,
        { timeout: 20_000 },
      ),
    ),
  );
  // Characters often land in the wrong liquid here, and dying would end the level.
  await both(() => {
    for (const character of [helpers.level().pers1, helpers.level().pers2])
      character.kill = () => {};
  });
}

async function takeDiamonds() {
  await Promise.all(
    computers.map(async (computer, player) => {
      const position = await computer.page.evaluate((player) => {
        const color = player ? "wg" : "fb";
        const { children } = helpers.game().layers.underGround;
        // The silver one, which both can take, goes to the host.
        const diamond = children.find(
          (c) => c.grabbed && (c.data?.char === color || (!player && c.data?.char === "silver")),
        );
        return diamond && helpers.where(diamond);
      }, player);
      if (position) await place(computer, position);
    }),
  );
}

/** A player goes to a device, from wherever there is room, and touches it. */
async function use(name: string, player: number, type: string, index: number, spawn: Vec2) {
  const computer = computers[player] as Computer;
  const { page } = computer;
  // Leaving the last device may move this one.
  await place(computer, spawn);
  const position = () => page.evaluate(([t, i]) => helpers.parts(t)[i], [type, index] as const);
  let last: Vec2 | undefined;
  for (let tries = 0; tries < 12; tries++) {
    const now = await position();
    if (last && now && Math.hypot(now.x - last.x, now.y - last.y) < 0.02) break;
    last = now;
    await Bun.sleep(250);
  }

  const state = () => page.evaluate((t) => helpers.device(t)?.state, type);
  const before = await state();
  const beside = [["beside", 1] as const, ["beside", -1] as const];
  const above = [["above", 1] as const, ["above", -1] as const];
  let touched = false;
  for (const [from, side] of PUSHED.includes(type)
    ? [...beside, ...above]
    : [...above, ...beside]) {
    const there = [type, index, from, side] as const;
    if (!(await page.evaluate((args) => helpers.approach(...args), there))) continue;
    const touching = page
      .waitForFunction(([t, i]) => helpers.touches(t, i), [type, index] as const, { timeout: 2000 })
      .then(
        () => true,
        () => false,
      );
    if (from === "beside") {
      await Bun.sleep(200);
      await hold(page, side > 0 ? "d" : "a", 700);
    } else {
      await Bun.sleep(600);
      await hold(page, "w", 80);
    }
    touched = (await touching) || touched;
    // A lever only moves when pushed from the right side.
    if (touched && (type !== "lever" || (await state()) !== before)) break;
  }
  // There may be something in the way, or walls all around.
  reached[touched ? "yes" : "no"]++;
  if (!touched)
    console.log(`     ${name}: ${player ? "the guest" : "the host"} cannot reach ${type} ${index}`);
}

async function testLevel(index: number, name: string) {
  await startLevel(index);
  const [shapeA, shapeB] = await both(() => {
    const { children } = helpers.game().layers.underGround;
    return {
      objects: helpers.level().objects.map((o) => o.options.type),
      diamonds: children.filter((c) => c.grabbed).map((c) => c.data?.char),
    };
  });
  const same = Bun.deepEquals(shapeA, shapeB);
  check(`${name} same objects`, same, same ? "" : [shapeA, shapeB]);
  const [spawn] = await both(() =>
    [helpers.level().pers1, helpers.level().pers2].map(helpers.where),
  );

  await Promise.all([hold(a.page, "d", 400), hold(b.page, "a", 400)]);
  await Promise.all([hold(a.page, "w", 80), hold(b.page, "w", 80)]);
  await takeDiamonds();
  await compare(`${name} start`);

  // Players take turns: odd and even levels swap who uses a lonely device.
  const turn = Number(name.slice(-2)) % 2;
  for (const type of new Set(shapeA.objects)) {
    const count = await a.page.evaluate((t) => helpers.parts(t).length, type);
    const uses: [player: number, index: number][] =
      count > 1
        ? [
            [0, turn * (count - 1)],
            [1, (1 - turn) * (count - 1)],
          ]
        : [[turn, 0]];
    await Promise.all(
      uses.map(([player, index]) => use(name, player, type, index, spawn[player] as Vec2)),
    );
    // Nobody can rest in the wind.
    if (type === "wind") await Promise.all(computers.map((c, i) => place(c, spawn[i] as Vec2)));
    await compare(`${name} ${type}`);
  }
}

await run(async () => {
  await enterRoom();
  await openMenu();
  await until("first screen is ready", () =>
    ["menu", "levelMenu"].includes(helpers.game().state.current) ? true : playing(),
  );
  const names = await a.page.evaluate(() => {
    const levels = helpers.game().progress?.get("temples")[0]?.levels ?? [];
    return levels.map((level) => level.filename.replace(/^.*\/|\.json$/g, ""));
  });
  for (const name of args.length ? args : names) {
    const index = names.indexOf(name);
    if (index < 0) throw new Error(`Unknown level ${name}`);
    await testLevel(index, name);
  }
  const { yes, no } = reached;
  check("players reach most devices", yes > no, `(${yes} of ${yes + no})`);
});
