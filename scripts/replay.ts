/**
 * Replays one random run with its full history and prints what went wrong, then the story of
 * each deal involved: people's edits, webhooks, requests and what the sync decided.
 *
 *   npm run replay -- 37                         # seed 37, every safeguard on
 *   npm run replay -- 12 --off idempotentCreate  # with a safeguard switched off
 *   npm run replay -- 12 --deal "Kestrel"        # only deals whose name contains this
 */
import { allSafeguards, SAFEGUARD_IDS, type SafeguardId } from "@bothways/engine";
import { checkInvariants, planFaults, planPeople, Rng, World } from "@bothways/sim";

const args = process.argv.slice(2);
const seed = Number(args[0]);
if (!Number.isInteger(seed)) {
  console.error("Usage: npm run replay -- <seed> [--off <safeguard>] [--deal <text>]");
  process.exit(1);
}
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const off = option("--off") as SafeguardId | undefined;
if (off && !SAFEGUARD_IDS.includes(off)) {
  console.error(`Unknown safeguard "${off}". One of: ${SAFEGUARD_IDS.join(", ")}`);
  process.exit(1);
}
const only = option("--deal");

// The same construction as runScenario, with history kept.
const safeguards = { ...allSafeguards(), ...(off ? { [off]: false } : {}) };
const rng = new Rng(`scenario-${seed}`);
const world = new World({
  seed,
  safeguards,
  deals: rng.int(4, 10),
  record: true,
  historyLimit: 1e9,
});
world.sched.budget = 50_000;
const activeMs = 45 * 60_000;
const faults = planFaults(world, rng.fork("faults"), activeMs);
planPeople(world, rng.fork("people"), activeMs);
let aborted = false;
try {
  world.advance(activeMs);
  world.clearFaults();
  world.restart();
  world.advance(50 * 60_000);
  for (let i = 0; i < 30 && !world.isQuiet(); i++) world.advance(60_000);
  if (safeguards.catchUp) {
    world.runner.reconcile();
    for (let i = 0; i < 30 && !world.isQuiet(); i++) world.advance(60_000);
  }
} catch {
  aborted = true;
}

const violations = checkInvariants(world, !aborted && world.isQuiet());
console.log(
  `Seed ${seed}${off ? `, without ${off}` : ""}. Failures injected: ${faults.join(", ") || "none"}.`,
);
console.log(
  violations.length === 0
    ? "Every invariant held."
    : violations.map((v) => `  ${v.invariant}: ${v.text}`).join("\n"),
);

// The deals to tell: those named in a violation, or matching --deal.
const ids = new Set<string>();
for (const deal of world.crm.deals.values()) {
  const named = violations.some(
    (v) => v.text.includes(deal.id) || v.text.includes(`"${deal.title}"`),
  );
  if ((only && deal.title.includes(only)) || (!only && named)) ids.add(deal.id);
}
for (const item of world.boards.items.values()) {
  if (ids.has(item.columns.crm_id) || (only && item.name.includes(only))) ids.add(item.id);
}
if (ids.size === 0) process.exit(0);

const start = Math.min(
  ...world.edits.filter((e) => ids.has(e.recordId)).map((e) => e.at),
  world.now,
);
const lines: [number, string][] = [];
for (const e of world.edits) {
  if (ids.has(e.recordId))
    lines.push([
      e.at,
      `person edits ${e.app} ${e.recordId}: ${e.field} = ${JSON.stringify(e.value)}`,
    ]);
}
for (const a of world.audit) {
  if ((a.crmId && ids.has(a.crmId)) || (a.boardsId && ids.has(a.boardsId))) {
    lines.push([a.at, `  sync: ${a.text}${a.detail ? ` (${a.detail})` : ""}`]);
  }
}
for (const w of world.wire) {
  if (w.kind === "webhook" && ids.has(w.recordId)) {
    lines.push([
      w.at,
      `  webhook ${w.app} ${w.type} ${w.recordId}, arrives after ${((w.arrives - w.at) / 1000).toFixed(1)} s${w.copy ? " (a repeat)" : ""}`,
    ]);
  } else if (w.kind === "webhook-dropped" && ids.has(w.recordId)) {
    lines.push([w.at, `  webhook ${w.app} ${w.type} ${w.recordId} LOST`]);
  } else if (w.kind === "request" && w.recordId && ids.has(w.recordId)) {
    lines.push([w.at, `    ${w.method} ${w.app}${w.path}${w.lost ? " LOST" : ""}`]);
  } else if (w.kind === "response" && w.recordId && ids.has(w.recordId) && w.status !== 200) {
    lines.push([w.at, `    answer ${w.status} from ${w.app}`]);
  }
}
lines.sort((x, y) => x[0] - y[0]);
console.log(`\nStory of ${[...ids].join(", ")} (seconds from the first edit):`);
for (const [t, text] of lines)
  console.log(`${((t - start) / 1000).toFixed(2).padStart(9)}  ${text}`);
