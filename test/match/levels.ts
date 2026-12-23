// Plays something in every level and compares both games.
// Usage: bun levels.ts <ping ms> <jitter ms> <loss %> <game> [forest_01...]
import type { Vec2 } from "../../src/game/types.ts";
import type { Computer } from "./computers.ts";
import type { Place, World } from "./page.ts";
import {
  a,
  args,
  b,
  both,
  check,
  enterRoom,
  hold,
  levelFiles,
  openMenu,
  playing,
  run,
  startLevel,
  until,
} from "./session.ts";

/** Better reached from a side; on everything else, it is better to stand. */
const BESIDE = ["ball", "box", "boxheavy", "boxmirror", "lever", "portal", "slider"];
/** Nobody can touch these. */
const FAR = ["beamer", "cover", "window"];

const computers = [a, b];
const reached = { yes: 0, no: 0 };
const place = ({ page }: Computer, { x, y }: Vec2) =>
  page.evaluate(([x, y]) => helpers.jump(x, y), [x, y] as const);

/**
 * What a world has different from all the moments of another one. What moves is seen
 * a bit later in the other game, so any moment of a short film is good.
 */
function differences(one: World, film: World[], max: number) {
  const found: string[] = [];
  const compare = <T>(what: string, pick: (world: World) => T, same: (p: T, q: T) => boolean) => {
    const p = pick(one);
    if (film.some((world) => same(p, pick(world)))) return;
    found.push(`${what}: ${JSON.stringify(p)} / ${JSON.stringify(pick(film[0] as World))}`);
  };
  const near = (p?: Place, q?: Place) =>
    p?.at.every((value, i) => {
      const margin = max + p.speed / 60; // what it moves from one frame to the next
      return Math.abs(value - (q?.at[i] ?? Number.NaN)) <= margin;
    }) ?? false;
  one.characters.forEach((_, i) => compare(`character ${i}`, (w) => w.characters[i], near));
  one.objects.forEach(({ type, bodies }, i) => {
    // The state of a slider is a number with decimals, and some devices have none.
    const same = (p?: number, q?: number) => p === q || Math.abs(Number(p) - Number(q)) < 0.01;
    compare(`${type} ${i} state`, (w) => w.objects[i]?.state, same);
    bodies.forEach((_, j) =>
      compare(`${type} ${i} body ${j} (x, y, angle)`, (w) => w.objects[i]?.bodies[j], near),
    );
  });
  compare("diamonds", ({ taken, diamonds }) => [taken, diamonds], Bun.deepEquals);
  return found;
}

/** Waits until nothing moves, if that ever happens, and then both games must be equal. */
async function compare(name: string) {
  let found: string[] = [];
  let still = false;
  for (let tries = 0; tries < 14 && !still; tries++) {
    const films = await both(() => helpers.film());
    const middle = films[0].at(films[0].length / 2) as World;
    found = differences(middle, films[1], 0.15);
    still = films.every((film) => !differences(film[0] as World, film.slice(-1), 0.02).length);
  }
  check(name, found.length === 0, `${still ? "" : "(still moving) "}${found.join("; ")}`);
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
  for (const [from, side] of BESIDE.includes(type)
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

async function testLevel(file: string, turn: number) {
  const name = file.replace("levels/", "").replace(".json", "");
  await startLevel(file);
  // Characters often land in the wrong liquid here, and dying would end the level.
  await both(() => {
    for (const character of [helpers.level().pers1, helpers.level().pers2])
      character.kill = () => {};
  });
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

  for (const type of new Set(shapeA.objects)) {
    const count = await a.page.evaluate((t) => helpers.parts(t).length, type);
    if (count === 0 || FAR.includes(type)) continue;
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
  const files = await levelFiles();
  const wanted = args.length
    ? files.filter((file) => args.some((name) => `/${file}`.endsWith(`/${name}.json`)))
    : files;
  check("levels found", wanted.length >= args.length, String(wanted.length));
  // Players take turns: from one level to the next, they swap who uses a lonely device.
  for (const file of wanted) await testLevel(file, files.indexOf(file) % 2);
  const { yes, no } = reached;
  check("players reach most devices", yes > no, `(${yes} of ${yes + no})`);
});
