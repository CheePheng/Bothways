import type { ReactNode } from "react";
import { ProofDetails } from "./Proof";

export const REPO_URL = "https://github.com/CheePheng/Bothways";

const SIMPLE = [
  {
    title: "Someone saves a change",
    body: "In either app. The app sends Bothways a short notice: “this deal changed”.",
  },
  {
    title: "Bothways looks at the deal in both apps",
    body: "It doesn't trust the notice alone. It reads the deal as it is right now in both apps, and works out what changed, and where.",
  },
  {
    title: "It copies only what changed",
    body: "It checks nobody saved in between, so no one's edit is overwritten. Every 10 minutes and every night it double-checks everything, in case a notice never arrived.",
  },
];

/** How it works, for anyone. The sequence is real, so it's numbered. */
export function HowSimple() {
  return (
    <section id="how" aria-labelledby="how-heading" className="scroll-mt-6">
      <h2 id="how-heading" className="text-[2rem] leading-tight font-extrabold tracking-[-0.015em]">
        How it works
      </h2>
      <ol className="mt-6 grid gap-6 md:grid-cols-3">
        {SIMPLE.map((step, i) => (
          <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
            <span
              className="grid size-8 place-items-center rounded-full bg-strip text-[0.875rem] font-extrabold text-token"
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <div>
              <h3 className="font-bold">{step.title}</h3>
              <p className="mt-0.5 text-ink-soft">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const STEPS = [
  {
    title: "Webhooks are nudges",
    body: "Each app sends a webhook on every save, at least once, so the same one can arrive twice, late or not at all. Bothways checks the HMAC-SHA256 signature and timestamp, drops event ids it has seen in the last day, and queues the deal. Changes to one deal coalesce and never run side by side.",
  },
  {
    title: "Fetch on notify, then a three-way merge per field",
    body: "It reads both records as they are now and compares each field with the last values both apps agreed on. Changed on one side: copy it. Changed on both: the later edit wins, by the apps' own field timestamps. A value changed and changed back still counts, by record version.",
  },
  {
    title: "Conditional writes",
    body: "It PATCHes only the differing fields, each with If-Match. A 412 means someone saved in between: the job reads again instead of overwriting them. The merge base and seen versions are updated after each successful write, so a partial failure retries correctly.",
  },
  {
    title: "Idempotent creates",
    body: "Before creating, it records a pending create; the new record carries the other app's id in a hidden field. If the answer is lost, it searches for that id, waiting out the search index's lag, before creating again.",
  },
  {
    title: "Backoff and catch-up",
    body: "A 429 pauses everything sent to that app for its Retry-After. Other failures back off exponentially with full jitter, up to ten tries, then go to dead letters. A version-based sweep every 10 minutes and a nightly reconciliation repair whatever was missed, and report duplicates for a person.",
  },
  {
    title: "Sans I/O, deterministic tests",
    body: "The engine never touches the network, clock or randomness: it yields effects. A discrete-event simulator answers them on a virtual clock and network with seeded randomness, which is why this page runs in your browser and every failure replays exactly from its seed.",
  },
];

/** The technical version, for engineers. */
export function Engineers({ protections }: { protections: ReactNode }) {
  return (
    <section id="engineers" aria-labelledby="engineers-heading" className="scroll-mt-6">
      <h2
        id="engineers-heading"
        className="text-[2rem] leading-tight font-extrabold tracking-[-0.015em]"
      >
        For engineers
      </h2>
      <p className="mt-2 max-w-[70ch] text-[1.0625rem] text-ink-soft">
        The same thing in technical terms, the protections you can switch off to watch them matter,
        and every test session's result.
      </p>
      <dl className="mt-6 grid gap-x-12 gap-y-5 lg:grid-cols-2">
        {STEPS.map((s) => (
          <div key={s.title}>
            <dt className="font-bold">{s.title}</dt>
            <dd className="mt-0.5 max-w-[64ch] text-ink-soft">{s.body}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-10">{protections}</div>
      <h3 className="mt-10 text-[1.25rem] font-extrabold">Every failed session, by protection</h3>
      <p className="mt-1 max-w-[78ch] text-[0.9375rem] text-ink-soft">
        Runs are deterministic: the same code and seed give the same run, event for event. CI
        regenerates these numbers on every change and fails if they differ. To replay one:{" "}
        <code className="font-mono text-[0.8125rem]">
          npm run replay -- &lt;seed&gt; --off &lt;id&gt;
        </code>
        .
      </p>
      <div className="mt-4">
        <ProofDetails />
      </div>
      <p className="mt-6 flex flex-wrap gap-x-5 gap-y-2 font-semibold">
        <a
          className="underline decoration-line underline-offset-4 hover:decoration-ink"
          href={REPO_URL}
        >
          Read the code
        </a>
        <a
          className="underline decoration-line underline-offset-4 hover:decoration-ink"
          href={`${REPO_URL}/blob/main/docs/solution-design.md`}
        >
          Solution design
        </a>
        <a
          className="underline decoration-line underline-offset-4 hover:decoration-ink"
          href={`${REPO_URL}/blob/main/docs/acceptance-criteria.md`}
        >
          Acceptance criteria
        </a>
        <a
          className="underline decoration-line underline-offset-4 hover:decoration-ink"
          href={`${REPO_URL}/blob/main/docs/runbook.md`}
        >
          Runbook
        </a>
      </p>
    </section>
  );
}
