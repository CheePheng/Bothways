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

function topFailures(byInvariant: Record<InvariantId, number>): string {
  const text = ranked(byInvariant)
    .slice(0, 2)
    .map((id) => `${INVARIANTS[id].broken} in ${byInvariant[id]}`)
    .join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Proof() {
  const a = proof.allOn;
  const t = a.totals;
  const kept = a.runs - a.failedRuns;
  const rows = [...proof.safeguards].sort((x, y) => y.failedRuns - x.failedRuns);
  return (
    <section id="proof" aria-labelledby="proof-heading" className="scroll-mt-6">
      <h2
        id="proof-heading"
        className="text-[2rem] leading-tight font-extrabold tracking-[-0.015em]"
      >
        Tested on {a.runs.toLocaleString("en-MY")} random runs
      </h2>
      <div className="mt-3 grid gap-x-10 gap-y-4 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
        <div className="max-w-[64ch] text-[1.0625rem] text-ink-soft">
          <p>
            Each run is {proof.activeMinutes} simulated minutes of people working in both apps while
            things break at random: webhooks repeat, arrive late or vanish, answers get lost, the
            apps go down or get busy, the sync crashes, and forged webhooks arrive. Then the trouble
            stops, the sync catches up, and six rules are checked.
          </p>
          <p className="mt-3 text-ink">
            With every safeguard on, {kept === a.runs ? "all" : kept.toLocaleString("en-MY")}{" "}
            {a.runs.toLocaleString("en-MY")} runs kept all six. Between them, people made{" "}
            {plural(t.actions, "change")}, {plural(t.conflicts, "clashing edit")} to the same field
            in both apps, and {plural(t.foundExisting, "create")} lost its answer. Nothing was
            duplicated and no edit was lost.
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
                <span className="text-ink-soft">{INVARIANTS[id].meaning}</span>{" "}
                <span className="tnum text-[0.875rem] whitespace-nowrap text-good">
                  {(a.runs - a.byInvariant[id]).toLocaleString("en-MY")} of{" "}
                  {a.runs.toLocaleString("en-MY")}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <h3 className="mt-12 text-[1.375rem] font-extrabold tracking-[-0.01em]">
        Switch one safeguard off and runs start to fail
      </h3>
      <p className="mt-1 max-w-[70ch] text-ink-soft">
        The first {proof.safeguards[0]?.runs} runs again, each time with one safeguard switched off.
        Two of them only save work: without them nothing breaks, it just costs more requests.
      </p>
      <div className="mt-4 overflow-x-auto rounded-[10px] bg-paper ring-1 ring-line">
        <table className="w-full min-w-[44rem] text-left text-[0.9375rem]">
          <thead className="text-[0.8125rem] text-ink-soft">
            <tr className="border-b border-line-soft">
              <th className="px-4 py-2.5 font-semibold">Without</th>
              <th className="w-[14rem] px-4 py-2.5 font-semibold">Runs that went wrong</th>
              <th className="px-4 py-2.5 font-semibold">What went wrong, for example</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const share = s.failedRuns / s.runs;
              const top = ranked(s.byInvariant)[0];
              const example = (top && s.examples[top]) ?? s.example;
              const extra = Math.round((s.requests / s.baselineRequests - 1) * 100);
              return (
                <tr key={s.id} className="border-b border-line-soft align-top last:border-b-0">
                  <td className="px-4 py-3 font-semibold">{s.label}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="tnum w-[4.5rem] shrink-0 font-bold">
                        {s.failedRuns} of {s.runs}
                      </span>
                      <span className="h-2 flex-1 rounded-full bg-line-soft" aria-hidden="true">
                        <span
                          className={`block h-2 rounded-full ${s.failedRuns > 0 ? "bg-stop" : "bg-clear"}`}
                          style={{ width: `${Math.max(share * 100, s.failedRuns > 0 ? 2 : 0)}%` }}
                        />
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-ink-soft">
                    {s.failedRuns === 0 ? (
                      <>Nothing broke. It cost {extra}% more requests.</>
                    ) : (
                      <>
                        <span className="text-ink">{topFailures(s.byInvariant)}.</span>{" "}
                        {example && (
                          <>
                            Run {example.seed}: {example.text}
                          </>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-[78ch] text-[0.875rem] text-ink-soft">
        The runs are deterministic: the same code and seed give the same run, event for event. The
        build regenerates these numbers on every change and fails if they differ from the ones
        shown.
      </p>
    </section>
  );
}
