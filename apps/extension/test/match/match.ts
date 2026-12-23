// Plays an automatic match. Usage: mise run match [ping ms] [jitter ms] [loss %] [game]
import path from "node:path";

import { buildImage } from "./containers.ts";

const [ping = "50", jitter = "5", loss = "0.25", game = "1"] = process.argv.slice(2);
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
  const child = Bun.spawn(["bun", script, ping, jitter, loss, game, part], {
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
const special: Record<string, string[]> = { 1: ["objects"], 6: ["fairies"], 7: ["friends"] };
const parts = ["rules", ...(special[game] ?? [])];
// CI runners are too small for two matches at once: the games drift apart.
const others: boolean[] = [];
if (process.env.CI) for (const part of parts) others.push(await play(part, "inherit"));
else others.push(...(await Promise.all(parts.map((part) => play(part, "pipe")))));
process.exit(interrupted ? 130 : moved && others.every(Boolean) ? 0 : 1);
