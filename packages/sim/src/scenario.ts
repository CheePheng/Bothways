import {
  type AppName,
  allSafeguards,
  type Deal,
  type EngineStats,
  FIELDS,
  type Field,
  fromBoards,
  fromCrm,
  type Safeguards,
} from "@bothways/engine";
import { randomChange, randomDeal } from "./data.js";
import { checkInvariants, type Violation } from "./invariants.js";
import { Rng } from "./rng.js";
import { BudgetExceeded } from "./scheduler.js";
import { World } from "./world.js";

export const FAULT_KINDS = {
  "repeated-webhooks": "Webhooks delivered twice",
  "late-webhooks": "Webhooks delayed and out of order",
  "lost-webhooks": "Webhooks never delivered",
  "lost-answers": "Answers lost after the app did the work",
  "lost-requests": "Requests lost on the way",
  "boards-down": "The boards down for minutes",
  "crm-down": "The CRM down for minutes",
  "boards-busy": "The boards refusing requests (429)",
  "crm-busy": "The CRM refusing requests (429)",
  "sync-crash": "The sync crashing mid-job",
  "forged-webhooks": "Forged webhooks",
} as const;

export type FaultKind = keyof typeof FAULT_KINDS;

export interface ScenarioOptions {
  seed: number;
  safeguards?: Safeguards;
  /** How long people work and things go wrong before the failures stop. */
  activeMinutes?: number;
  record?: boolean;
}

export interface RunResult {
  seed: number;
  violations: Violation[];
  settled: boolean;
  /** The run hit its event budget: something kept going. */
  aborted: boolean;
  stats: EngineStats;
  /** People's actions: edits, creates and deletes. */
  actions: number;
  edits: number;
  faults: FaultKind[];
  events: number;
}

const MINUTE = 60_000;

/** Schedules a random hour of trouble. Returns the kinds of failure used. */
export function planFaults(world: World, rng: Rng, activeMs: number): FaultKind[] {
  const used: FaultKind[] = [];
  const t0 = world.now;
  const window = (): [number, number] => {
    const start = rng.between(0, activeMs * 0.8);
    return [t0 + start, t0 + Math.min(activeMs, start + rng.between(5, 25) * MINUTE)];
  };
  const during = (kind: FaultKind, on: () => void, off: () => void) => {
    const [start, end] = window();
    world.sched.at(start, on);
    world.sched.at(end, off);
    used.push(kind);
  };
  const at = (fn: () => void) => world.sched.at(t0 + rng.between(0, activeMs), fn);

  if (rng.chance(0.5)) {
    const p = rng.between(0.1, 0.5);
    during(
      "repeated-webhooks",
      () => {
        world.faults.webhookDuplicate = p;
      },
      () => {
        world.faults.webhookDuplicate = 0;
      },
    );
  }
  if (rng.chance(0.5)) {
    const ms = rng.between(5_000, 30_000);
    during(
      "late-webhooks",
      () => {
        world.faults.webhookDelayMs = ms;
      },
      () => {
        world.faults.webhookDelayMs = 0;
      },
    );
  }
  if (rng.chance(0.4)) {
    const p = rng.between(0.05, 0.3);
    during(
      "lost-webhooks",
      () => {
        world.faults.webhookDrop = p;
      },
      () => {
        world.faults.webhookDrop = 0;
      },
    );
  }
  if (rng.chance(0.4)) {
    const p = rng.between(0.05, 0.25);
    during(
      "lost-answers",
      () => {
        world.faults.responseLoss = p;
      },
      () => {
        world.faults.responseLoss = 0;
      },
    );
  }
  if (rng.chance(0.3)) {
    const p = rng.between(0.05, 0.2);
    during(
      "lost-requests",
      () => {
        world.faults.requestLoss = p;
      },
      () => {
        world.faults.requestLoss = 0;
      },
    );
  }
  for (const [app, kind, chance] of [
    ["boards", "boards-down", 0.3],
    ["crm", "crm-down", 0.2],
  ] as const) {
    if (rng.chance(chance)) {
      const ms = rng.between(1, 8) * MINUTE;
      at(() => world.outage(app, ms));
      used.push(kind);
    }
  }
  for (const [app, kind, chance] of [
    ["boards", "boards-busy", 0.3],
    ["crm", "crm-busy", 0.15],
  ] as const) {
    if (rng.chance(chance)) {
      const ms = rng.between(20_000, 120_000);
      at(() => world.busy(app, ms));
      used.push(kind);
    }
  }
  if (rng.chance(0.3)) {
    const times = rng.int(1, 2);
    for (let i = 0; i < times; i++) {
      const ms = rng.between(10_000, 120_000);
      at(() => world.crash(ms));
    }
    used.push("sync-crash");
  }
  if (rng.chance(0.3)) {
    const times = rng.int(1, 5);
    for (let i = 0; i < times; i++) {
      at(() => {
        const app: AppName = rng.chance(0.5) ? "crm" : "boards";
        const ids = (app === "crm" ? world.crm.live() : world.boards.live()).map((r) => r.id);
        if (ids.length > 0) world.forge(app, rng.pick(ids));
      });
    }
    used.push("forged-webhooks");
  }
  return used;
}

function pickFields(rng: Rng): Field[] {
  const first = rng.pick(FIELDS);
  if (!rng.chance(0.35)) return [first];
  const second = rng.pick(FIELDS.filter((f) => f !== first));
  return [first, second];
}

function changes(rng: Rng, world: World, current: Deal, fields: Field[]): Partial<Deal> {
  const out: Partial<Deal> = {};
  for (const f of fields) {
    (out as Record<Field, unknown>)[f] = randomChange(rng, f, current, world.now, world.mapping);
  }
  return out;
}

/** People working in both apps: edits, new deals, deletions, and clashing edits. */
export function planPeople(world: World, rng: Rng, activeMs: number): () => number {
  let actions = 0;
  const t0 = world.now;
  const act = () => {
    actions++;
    const roll = rng.next();
    const deals = world.crm.live();
    const items = world.boards.live();
    if (roll < 0.36 && deals.length > 0) {
      const deal = rng.pick(deals);
      world.editInCrm(deal.id, changes(rng, world, fromCrm(deal, world.mapping), pickFields(rng)));
    } else if (roll < 0.72 && items.length > 0) {
      const item = rng.pick(items);
      world.editOnBoards(
        item.id,
        changes(rng, world, fromBoards(item, world.mapping), pickFields(rng)),
      );
    } else if (roll < 0.8) {
      world.createInCrm(randomDeal(rng, world.now, world.mapping));
    } else if (roll < 0.87) {
      world.createOnBoards(randomDeal(rng, world.now, world.mapping));
    } else if (roll < 0.9 && deals.length > 3) {
      world.deleteInCrm(rng.pick(deals).id);
    } else {
      // Two people change the same field of the same deal, one in each app, seconds apart.
      const linked = items.filter(
        (i) => i.columns.crm_id && world.crm.deals.get(i.columns.crm_id)?.archived === false,
      );
      if (linked.length === 0) return;
      const item = rng.pick(linked);
      const deal = world.crm.deals.get(item.columns.crm_id)!;
      const field = rng.pick(FIELDS);
      world.editInCrm(deal.id, changes(rng, world, fromCrm(deal, world.mapping), [field]));
      const gap = rng.chance(0.2) ? 0 : rng.between(0, 4_000);
      world.sched.after(gap, () => {
        const fresh = world.boards.items.get(item.id);
        if (!fresh || fresh.archived) return;
        world.editOnBoards(item.id, changes(rng, world, fromBoards(fresh, world.mapping), [field]));
      });
    }
  };
  let t = t0 + rng.between(5_000, 40_000);
  while (t < t0 + activeMs) {
    world.sched.at(t, act);
    t += rng.between(10_000, 70_000);
  }
  return () => actions;
}

/** Waits until the sync is quiet for two checks in a row, or the time runs out. */
function settle(world: World, maxMs: number): void {
  const end = world.now + maxMs;
  let quietChecks = 0;
  while (world.now < end) {
    world.advance(MINUTE);
    quietChecks = world.isQuiet() ? quietChecks + 1 : 0;
    if (quietChecks >= 2) return;
  }
}

/**
 * One random run: people work in both apps for a while as things go wrong, then the failures
 * stop, the sync catches up, and every invariant is checked.
 */
export function runScenario(options: ScenarioOptions): RunResult {
  const safeguards = options.safeguards ?? allSafeguards();
  const rng = new Rng(`scenario-${options.seed}`);
  const world = new World({
    seed: options.seed,
    safeguards,
    deals: rng.int(4, 10),
    record: options.record ?? false,
  });
  // Normal runs use under 2,000 events; one still going at 50,000 is bouncing updates around.
  world.sched.budget = 50_000;
  const activeMs = (options.activeMinutes ?? 45) * MINUTE;
  const faults = planFaults(world, rng.fork("faults"), activeMs);
  const actions = planPeople(world, rng.fork("people"), activeMs);

  let aborted = false;
  try {
    world.advance(activeMs);
    world.clearFaults();
    world.restart();
    // App webhook retries run for about 45 minutes; catch-up sweeps every 10.
    world.advance(50 * MINUTE);
    settle(world, 30 * MINUTE);
    if (safeguards.catchUp) {
      world.runner.reconcile();
      settle(world, 30 * MINUTE);
    }
  } catch (error) {
    if (!(error instanceof BudgetExceeded)) throw error;
    aborted = true;
  }
  const settled = !aborted && world.isQuiet();
  return {
    seed: options.seed,
    violations: checkInvariants(world, settled),
    settled,
    aborted,
    stats: structuredClone(world.engine.stats),
    actions: actions(),
    edits: world.edits.length,
    faults,
    events: world.sched.processed,
  };
}
