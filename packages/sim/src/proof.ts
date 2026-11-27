import { allSafeguards, SAFEGUARDS, type SafeguardId, withSafeguardOff } from "@bothways/engine";
import { INVARIANT_IDS, type InvariantId } from "./invariants.js";
import { FAULT_KINDS, type FaultKind, type RunResult, runScenario } from "./scenario.js";

export interface Failure {
  seed: number;
  invariant: InvariantId;
  text: string;
}

export interface Tally {
  runs: number;
  failedRuns: number;
  byInvariant: Record<InvariantId, number>;
  /** The first failing run, to replay. */
  example: Failure | null;
  /** The first run that broke each rule. */
  examples: Partial<Record<InvariantId, Failure>>;
}

export interface SafeguardProof extends Tally {
  id: SafeguardId;
  label: string;
  protects: string;
  /** Requests made with it off, and with every safeguard on, over the same seeds. */
  requests: number;
  baselineRequests: number;
}

export interface ProofReport {
  version: 1;
  activeMinutes: number;
  firstSeed: number;
  allOn: Tally & {
    totals: {
      actions: number;
      edits: number;
      requests: number;
      writes: number;
      creates: number;
      conflicts: number;
      changedMeanwhile: number;
      rateLimited: number;
      noAnswer: number;
      retries: number;
      repeatsSkipped: number;
      refused: number;
      foundExisting: number;
      deadLetters: number;
      events: number;
    };
    faults: Record<FaultKind, number>;
  };
  safeguards: SafeguardProof[];
}

export interface ProofOptions {
  runs: number;
  perSafeguard: number;
  firstSeed?: number;
  activeMinutes?: number;
  onProgress?: (label: string, done: number, total: number) => void;
}

function emptyTally(): Tally {
  return {
    runs: 0,
    failedRuns: 0,
    byInvariant: Object.fromEntries(INVARIANT_IDS.map((id) => [id, 0])) as Record<
      InvariantId,
      number
    >,
    example: null,
    examples: {},
  };
}

function count(tally: Tally, result: RunResult): void {
  tally.runs++;
  if (result.violations.length === 0) return;
  tally.failedRuns++;
  const seen = new Set<InvariantId>();
  for (const v of result.violations) {
    if (seen.has(v.invariant)) continue;
    seen.add(v.invariant);
    tally.byInvariant[v.invariant]++;
    tally.examples[v.invariant] ??= { seed: result.seed, invariant: v.invariant, text: v.text };
  }
  if (!tally.example) {
    const first = result.violations[0]!;
    tally.example = { seed: result.seed, invariant: first.invariant, text: first.text };
  }
}

function requestsOf(result: RunResult): number {
  return result.stats.requests.crm + result.stats.requests.boards;
}

/**
 * Runs the random scenarios with every safeguard on (they must all pass), then with each
 * safeguard off in turn, to show what each one is for. Deterministic: same code, same report.
 */
export function prove(options: ProofOptions): ProofReport {
  const firstSeed = options.firstSeed ?? 1;
  const activeMinutes = options.activeMinutes ?? 45;
  const allOn = {
    ...emptyTally(),
    totals: {
      actions: 0,
      edits: 0,
      requests: 0,
      writes: 0,
      creates: 0,
      conflicts: 0,
      changedMeanwhile: 0,
      rateLimited: 0,
      noAnswer: 0,
      retries: 0,
      repeatsSkipped: 0,
      refused: 0,
      foundExisting: 0,
      deadLetters: 0,
      events: 0,
    },
    faults: Object.fromEntries(Object.keys(FAULT_KINDS).map((k) => [k, 0])) as Record<
      FaultKind,
      number
    >,
  };
  const baselineRequests: number[] = [];

  for (let i = 0; i < options.runs; i++) {
    const seed = firstSeed + i;
    const result = runScenario({ seed, safeguards: allSafeguards(), activeMinutes });
    count(allOn, result);
    const t = allOn.totals;
    const s = result.stats;
    t.actions += result.actions;
    t.edits += result.edits;
    t.requests += requestsOf(result);
    t.writes += s.writes;
    t.creates += s.creates;
    t.conflicts += s.conflicts;
    t.changedMeanwhile += s.changedMeanwhile;
    t.rateLimited += s.rateLimited;
    t.noAnswer += s.noAnswer;
    t.retries += s.retries;
    t.repeatsSkipped += s.repeatsSkipped;
    t.refused += s.refused;
    t.foundExisting += s.foundExisting;
    t.deadLetters += s.deadLetters;
    t.events += result.events;
    for (const kind of result.faults) allOn.faults[kind]++;
    if (i < options.perSafeguard) baselineRequests.push(requestsOf(result));
    options.onProgress?.("all safeguards on", i + 1, options.runs);
  }

  const safeguards: SafeguardProof[] = SAFEGUARDS.map((s) => {
    const tally = emptyTally();
    let requests = 0;
    let baseline = 0;
    for (let i = 0; i < options.perSafeguard; i++) {
      const seed = firstSeed + i;
      const result = runScenario({ seed, safeguards: withSafeguardOff(s.id), activeMinutes });
      count(tally, result);
      requests += requestsOf(result);
      baseline +=
        baselineRequests[i] ??
        requestsOf(runScenario({ seed, safeguards: allSafeguards(), activeMinutes }));
      options.onProgress?.(`without "${s.label}"`, i + 1, options.perSafeguard);
    }
    return {
      id: s.id,
      label: s.label,
      protects: s.protects,
      ...tally,
      requests,
      baselineRequests: baseline,
    };
  });

  return { version: 1, activeMinutes, firstSeed, allOn, safeguards };
}
