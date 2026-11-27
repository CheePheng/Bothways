import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ProofReport } from "../src/proof.js";

const root = join(import.meta.dirname, "../../..");
const readme = readFileSync(join(root, "README.md"), "utf8");
const proof = JSON.parse(readFileSync(join(root, "data/proof.json"), "utf8")) as ProofReport;
const n = (x: number) => x.toLocaleString("en-US");

// The README quotes the proof. If the proof changes, the README must change with it.
describe("the README", () => {
  it("quotes the all-safeguards-on runs as they are", () => {
    const a = proof.allOn;
    expect(a.failedRuns).toBe(0);
    expect(readme).toContain(`all ${n(a.runs)} runs keep all six`);
    expect(readme).toContain(`${n(a.totals.actions)} changes`);
    expect(readme).toContain(`${n(a.totals.conflicts)} clashing edits`);
    expect(readme).toContain(`${n(a.totals.foundExisting)} creates lost their answer`);
  });

  it("quotes each safeguard's failed runs as they are", () => {
    for (const s of proof.safeguards) {
      const row = readme.split("\n").find((line) => line.startsWith(`| ${s.label} |`));
      expect(row, s.label).toBeDefined();
      expect(row!.split("|")[2]!.trim(), s.label).toBe(String(s.failedRuns));
      if (s.failedRuns === 0) {
        const extra = Math.round((s.requests / s.baselineRequests - 1) * 100);
        expect(row, s.label).toContain(`${extra}% more requests`);
      }
    }
  });
});
