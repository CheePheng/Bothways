import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allSafeguards, SAFEGUARDS, withSafeguardOff } from "@bothways/engine";
import { describe, expect, it } from "vitest";
import { runScenario } from "../src/scenario.js";

const requests = (r: ReturnType<typeof runScenario>) =>
  r.stats.requests.crm + r.stats.requests.boards;

describe("random runs", () => {
  it("are the same every time for the same seed", () => {
    const a = runScenario({ seed: 7 });
    const b = runScenario({ seed: 7 });
    expect(a).toEqual(b);
    expect(a.actions).toBeGreaterThan(20);
    expect(a.events).toBeGreaterThan(200);
  });

  it("keep every invariant with all safeguards on", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const result = runScenario({ seed, safeguards: allSafeguards() });
      expect({ seed, violations: result.violations }).toEqual({ seed, violations: [] });
    }
  });

  // Each safeguard that protects data or the apps must be needed: without it, some run fails.
  for (const s of SAFEGUARDS.filter((s) => s.protects !== "cost")) {
    it(`fail without "${s.label}"`, () => {
      let failed = 0;
      for (let seed = 1; seed <= 120 && failed === 0; seed++) {
        if (runScenario({ seed, safeguards: withSafeguardOff(s.id) }).violations.length > 0)
          failed++;
      }
      expect(failed).toBeGreaterThan(0);
    });
  }

  // The others save work: the runs still pass, with more requests.
  for (const s of SAFEGUARDS.filter((s) => s.protects === "cost")) {
    it(`cost more requests without "${s.label}"`, () => {
      let off = 0;
      let on = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const without = runScenario({ seed, safeguards: withSafeguardOff(s.id) });
        expect(without.violations).toEqual([]);
        off += requests(without);
        on += requests(runScenario({ seed }));
      }
      expect(off).toBeGreaterThan(on);
    });
  }
});

describe("the engine", () => {
  it("never reads the clock, randomness or the network directly", () => {
    const dir = join(import.meta.dirname, "../../engine/src");
    for (const file of readdirSync(dir)) {
      const source = readFileSync(join(dir, file), "utf8");
      for (const banned of ["Date.now", "Math.random", "setTimeout", "setInterval", "fetch("]) {
        expect({ file, uses: source.includes(banned) }).toEqual({ file, uses: false });
      }
    }
  });
});
