import { describe, expect, test } from "bun:test";

import { simulate } from "./simulation.ts";

// The buffer limit is the most delay we accept to add on top of the network.
const NETWORKS = [
  { delay: 25, jitter: 5, loss: 0.5, buffer: 42 },
  { delay: 50, jitter: 20, loss: 3, buffer: 60 },
  { delay: 100, jitter: 10, loss: 1, buffer: 57 },
];

describe.each(NETWORKS)("match with $delay ms, $jitter ms jitter, $loss % loss", (network) => {
  const results = [1, 2].map((seed) => simulate(network, seed));

  test("the replay stays close to the real path without adding much delay", () => {
    for (const { replays } of results)
      for (const { late, error, worst, buffer } of replays) {
        expect(late).toBeLessThan(0.004);
        expect(error).toBeLessThan(0.002);
        expect(worst).toBeLessThan(0.12);
        expect(buffer).toBeLessThan(network.buffer);
      }
  });

  test("both agree on who owns each object", () => {
    for (const { owners, lastAlone } of results) {
      const indexes = [...owners.host, ...owners.guest].map((o) => o.index).sort();
      expect(indexes).toEqual([0, 1, 2]);
      // The last one to touch an object once the other let go of it keeps it.
      lastAlone.forEach((who, index) => {
        const mine = who === 0 ? owners.host : owners.guest;
        expect(mine.map((o) => o.index)).toContain(index);
      });
    }
  });
});
