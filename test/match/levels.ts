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
/** What moves is seen a bit later in the other game, in seconds. */
const LAG = 0.15;

const computers = [a, b];
const reached = { yes: 0, no: 0 };
const place = ({ page }: Computer, { x, y }: Vec2) =>
  page.evaluate(([x, y]) => helpers.jump(x, y), [x, y] as const);

/** Shows where two worlds differ. */
function differences(one: World, other: World, max: number) {
  const found: string[] = [];
  const compare = (what: string, p: unknown, q: unknown) => {
    // The state of a slider is a number with decimals.
    const same = typeof p === "number" && typeof q === "number" ? Math.abs(p - q) < 0.01 : p === q;
    if (!same) found.push(`${what}: ${JSON.stringify(p)} / ${JSON.stringify(q)}`);
  };
  const all = (what: string, p: unknown[], q: unknown[]) => {
    compare(`${what} count`, p.length, q.length);
    p.forEach((value, i) => compare(`${what} ${i}`, value, q[i]));
  };
  const near = (what: string, p: Place, q: Place | undefined) => {
    const margin = max + LAG * Math.max(p.speed, q?.speed ?? 0);
    // Balls are round: their angle does not matter, and on ice they never stop spinning.
    const far = p.at
      .slice(0, what.startsWith("ball") ? 2 : 3)
      .some((value, i) => !(Math.abs(value - (q?.at[i] ?? Number.NaN)) <= margin));
    if (far) found.push(`${what}: ${JSON.stringify(p)} / ${JSON.stringify(q)}`);
  };
  one.characters.forEach((p, i) => near(`character ${i}`, p, other.characters[i]));
  compare("object count", one.objects.length, other.objects.length);
  one.objects.forEach(({ type, state, bodies }, i) => {
    const twin = other.objects[i];
    const name = `${type} ${i}`;
    compare(`${name} type`, type, twin?.type);
    compare(`${name} state`, state, twin?.state);
    bodies.forEach((p, j) => near(`${name} body ${j}`, p, twin?.bodies[j]));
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
