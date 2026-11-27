import { INVARIANTS, type InvariantId, type ProofReport } from "@bothways/sim";
import data from "../../../data/proof.json";
import { plural } from "./format";

export const proof = data as ProofReport;

/** The rules broken most often, most first. */
function ranked(byInvariant: Record<InvariantId, number>): InvariantId[] {
  return (Object.entries(byInvariant) as [InvariantId, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
}

const byFailures = () => [...proof.safeguards].sort((x, y) => y.failedRuns - x.failedRuns);
const extraWork = (s: (typeof proof.safeguards)[number]) =>
  Math.round((s.requests / s.baselineRequests - 1) * 100);

/** The test results, for anyone. */
export function Reliability() {
  const a = proof.allOn;
  const t = a.totals;
  const all = a.runs.toLocaleString("en-MY");
  return (
    <section id="reliability" aria-labelledby="reliability-heading" className="scroll-mt-6">
      <h2
        id="reliability-heading"
        className="text-[2rem] leading-tight font-extrabold tracking-[-0.015em]"
      >
        Tested on {all} simulated work sessions
      </h2>
      <div className="mt-3 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
        <div className="max-w-[62ch] text-[1.0625rem] text-ink-soft">
          <p>
            In each session, people work in both apps for {proof.activeMinutes} minutes while things
            go wrong at random: notices get lost, repeated or delayed, replies get cut off, the apps
            go down or get busy, Bothways restarts, and fake notices arrive. Then the trouble stops
            and the result is checked.
          </p>
          <p className="mt-3 text-ink">
            {a.failedRuns === 0 ? `All ${all}` : (a.runs - a.failedRuns).toLocaleString("en-MY")}{" "}
            sessions ended with every rule here kept. Between them, people made{" "}
            {plural(t.actions, "change")}, including {plural(t.conflicts, "clash", "clashes")} where
            two people edited the same thing at once.
          </p>
        </div>
        <ul className="grid content-start gap-2.5">
          {(Object.keys(INVARIANTS) as InvariantId[]).map((id) => (
            <li key={id} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
              <span className="font-extrabold text-good" aria-hidden="true">
                ✓
              </span>
              <span>
                <span className="font-bold">{INVARIANTS[id].label}.</span>{" "}
                <span className="text-ink-soft">{INVARIANTS[id].meaning}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <h3 className="mt-12 text-[1.375rem] font-extrabold tracking-[-0.01em]">
        Why each protection matters
      </h3>
      <p className="mt-1 max-w-[70ch] text-ink-soft">
        The first {proof.safeguards[0]?.runs} sessions again, each time with one of Bothways'
        protections switched off. Most of them keep the data right. Two only save work.
      </p>
      <ul className="mt-4 grid gap-x-10 gap-y-3 md:grid-cols-2">
        {byFailures().map((s) => {
          const top = ranked(s.byInvariant)[0];
          return (
            <li key={s.id} className="rounded-lg bg-paper px-4 py-3 ring-1 ring-line">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-bold">{s.label}</span>
                <span className="tnum shrink-0 text-[0.875rem] font-semibold">
                  {s.failedRuns} of {s.runs} failed without it
                </span>
              </div>
              <span className="mt-2 block h-2 rounded-full bg-line-soft" aria-hidden="true">
                <span
                  className={`block h-2 rounded-full ${s.failedRuns > 0 ? "bg-stop" : "bg-clear"}`}
                  style={{
                    width: `${Math.max((s.failedRuns / s.runs) * 100, s.failedRuns > 0 ? 2 : 0)}%`,
                  }}
                />
              </span>
              <p className="mt-1.5 text-[0.875rem] text-ink-soft">
                {s.failedRuns === 0
                  ? `Nothing broke without it, but Bothways did ${extraWork(s)}% more work.`
                  : `Without it, ${top ? INVARIANTS[top].broken : "things went wrong"}.`}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The same results with an example failure for each protection, for engineers. */
export function ProofDetails() {
  return (
    <div className="overflow-x-auto rounded-[10px] bg-paper ring-1 ring-line">
      <table className="w-full min-w-[44rem] text-left text-[0.9375rem]">
        <thead className="text-[0.8125rem] text-ink-soft">
          <tr className="border-b border-line-soft">
            <th className="px-4 py-2.5 font-semibold">Without</th>
            <th className="w-[9rem] px-4 py-2.5 font-semibold">Sessions failed</th>
            <th className="px-4 py-2.5 font-semibold">First failure of the commonest kind</th>
          </tr>
        </thead>
        <tbody>
          {byFailures().map((s) => {
            const top = ranked(s.byInvariant)[0];
            const example = (top && s.examples[top]) ?? s.example;
            return (
              <tr key={s.id} className="border-b border-line-soft align-top last:border-b-0">
                <td className="px-4 py-3 font-semibold">
                  {s.label}{" "}
                  <span className="block font-mono text-[0.75rem] font-normal text-ink-soft">
                    {s.id}
                  </span>
                </td>
                <td className="tnum px-4 py-3">
                  {s.failedRuns} of {s.runs}
                </td>
                <td className="px-4 py-3 text-ink-soft">
                  {example ? (
                    <>
                      Seed {example.seed}: {example.text}
                    </>
                  ) : (
                    <>None. {extraWork(s)}% more requests.</>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
