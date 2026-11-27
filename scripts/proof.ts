/**
 * Runs the random scenarios and writes data/proof.json, which the demo shows. The runs are
 * deterministic, so CI regenerates the file and fails if it differs from the committed one.
 *
 *   npm run proof                  # the published numbers
 *   npm run proof -- --runs 200    # a quicker look, not saved
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { INVARIANTS, prove } from "@bothways/sim";

const RUNS = 2_000;
const PER_SAFEGUARD = 300;

const args = process.argv.slice(2);
const runsArg = args.indexOf("--runs");
const quick = runsArg >= 0;
const runs = quick ? Number(args[runsArg + 1]) : RUNS;
const perSafeguard = quick ? Math.min(runs, 100) : PER_SAFEGUARD;

const started = performance.now();
let last = "";
const report = prove({
  runs,
  perSafeguard,
  onProgress: (label, done, total) => {
    if (label !== last && process.stdout.isTTY) process.stdout.write("\n");
    last = label;
    if (process.stdout.isTTY) process.stdout.write(`\r${label}: ${done}/${total}`);
  },
});
if (process.stdout.isTTY) process.stdout.write("\n\n");

const a = report.allOn;
console.log(
  `All safeguards on: ${a.runs - a.failedRuns} of ${a.runs} runs kept every invariant ` +
    `(${a.totals.actions} actions by people, ${a.totals.conflicts} clashing edits, ` +
    `${a.totals.foundExisting} creates whose answer was lost).`,
);
for (const s of report.safeguards) {
  const failures = Object.entries(s.byInvariant)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => `${INVARIANTS[id as keyof typeof INVARIANTS].broken} in ${n}`)
    .join(", ");
  const extra = Math.round((s.requests / s.baselineRequests - 1) * 100);
  console.log(
    `Without "${s.label}": ${s.failedRuns}/${s.runs} runs failed${failures ? ` (${failures})` : ""}; ${extra >= 0 ? "+" : ""}${extra}% requests.`,
  );
}
console.log(`\n${((performance.now() - started) / 1000).toFixed(1)} s`);

if (a.failedRuns > 0) {
  console.error(
    `\n${a.failedRuns} runs failed with every safeguard on. First: seed ${a.example?.seed}: ${a.example?.text}`,
  );
  process.exit(1);
}
if (!quick) {
  writeFileSync(
    join(import.meta.dirname, "..", "data", "proof.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log("saved data/proof.json");
}
