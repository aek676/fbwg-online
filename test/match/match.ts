// Plays an automatic match. Usage: mise run match [ping ms] [jitter ms] [loss %]
import path from "node:path";

import { buildImage } from "./containers.ts";

const [ping = "50", jitter = "5", loss = "0.25"] = process.argv.slice(2);
const running = new Set<Bun.Subprocess>();
let interrupted = false;
// Each match removes its own containers: wait for them before leaving.
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    interrupted = true;
    for (const child of running) child.kill();
  });

async function play(part: string, output: "inherit" | "pipe") {
  if (interrupted) return false;
  const script = path.join(import.meta.dirname, "play.ts");
  const child = Bun.spawn(["bun", script, ping, jitter, loss, part], {
    stdout: output,
    stderr: output,
    timeout: 120_000,
  });
  running.add(child);
  const texts = [child.stdout, child.stderr].map((stream) => stream && new Response(stream).text());
  const [status, ...printed] = await Promise.all([child.exited, ...texts]);
  running.delete(child);
  process.stdout.write(printed.join(""));
  return status === 0;
}

buildImage(); // so that it does not count against the time of the matches
// "move" measures latency, so it runs alone.
const moved = await play("move", "inherit");
// CI runners are too small for two matches at once: the games drift apart.
const others = process.env.CI
  ? [await play("objects", "inherit"), await play("rules", "inherit")]
  : await Promise.all([play("objects", "pipe"), play("rules", "pipe")]);
process.exit(interrupted ? 130 : moved && others.every(Boolean) ? 0 : 1);
