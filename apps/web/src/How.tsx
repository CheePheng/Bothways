/** Set once the repository is public. Links to the code and documents are hidden until then. */
export const REPO_URL = "https://github.com/CheePheng/Bothways";

const STEPS = [
  {
    title: "Someone saves in one app",
    body: "The app sends a webhook to the sync: “deal D-1003 changed”. Apps send these at least once, so the same one can arrive twice, late, or not at all.",
  },
  {
    title: "The sync checks it and queues the deal",
    body: "It checks the signature (HMAC-SHA256 with a shared secret), skips webhooks it has already handled, and queues the deal. Changes to one deal wait for each other, so two jobs never write the same deal at once.",
  },
  {
    title: "It reads the deal in both apps, as they are now",
    body: "The webhook is only a nudge. Reading the current record means an old or out-of-order webhook can't bring back an old value, and a forged one can't change anything.",
  },
  {
    title: "It compares each field with what both apps last agreed",
    body: "A field that changed on one side is copied to the other. A field changed on both sides goes to the later edit. A value that changed and changed back still counts as an edit.",
  },
  {
    title: "It writes only what changed, saying which version it read",
    body: "Each write carries If-Match. If someone saved in between, the app refuses it and the job reads again, so a newer change is never overwritten.",
  },
  {
    title: "It notes the new agreement",
    body: "When its own write comes back as a webhook, nothing differs any more, so it stops there instead of bouncing the change back and forth.",
  },
];

const TROUBLE = [
  {
    title: "An answer gets lost",
    body: "Before creating a record it notes that it is about to. If the answer never comes, it searches the other app (waiting out the search's lag) and links what it finds instead of creating a second one.",
  },
  {
    title: "An app is busy or down",
    body: "A 429 pauses everything sent to that app for as long as it asks. Other failures are retried after a growing, randomised wait. After ten tries a change is left to catch-up.",
  },
  {
    title: "A webhook never arrives",
    body: "Every 10 minutes it asks both apps what changed and syncs any record whose version it hasn't seen. Each night it compares everything and reports duplicates for a person to merge.",
  },
  {
    title: "The sync crashes",
    body: "Links, agreed values, the queue and creates in flight are kept in its store, so after a restart it carries on where it stopped.",
  },
];

export function How() {
  return (
    <section id="how" aria-labelledby="how-heading" className="scroll-mt-6">
      <h2 id="how-heading" className="text-[2rem] leading-tight font-extrabold tracking-[-0.015em]">
        How a change gets across
      </h2>
      <div className="mt-6 grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <ol className="grid gap-5">
          {STEPS.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3">
              <span
                className="grid size-8 place-items-center rounded-full bg-strip text-[0.875rem] font-extrabold text-token"
                aria-hidden="true"
              >
                {i + 1}
              </span>
              <div>
                <h3 className="font-bold">{step.title}</h3>
                <p className="mt-0.5 max-w-[62ch] text-ink-soft">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <div>
          <h3 className="text-[1.25rem] font-extrabold">When something goes wrong</h3>
          <dl className="mt-3 grid gap-4">
            {TROUBLE.map((t) => (
              <div key={t.title}>
                <dt className="font-bold">{t.title}</dt>
                <dd className="mt-0.5 max-w-[62ch] text-ink-soft">{t.body}</dd>
              </div>
            ))}
          </dl>
          <h3 className="mt-8 text-[1.25rem] font-extrabold">How it is tested</h3>
          <p className="mt-2 max-w-[62ch] text-ink-soft">
            The sync never touches the network, the clock or randomness itself. Its work is written
            as steps that ask for those things, and a simulator answers them on a virtual clock and
            network with seeded randomness. That is why this page can run both apps and the sync in
            your browser, why any failure can be replayed exactly, and why thousands of runs take
            two minutes. The same steps can be run against real APIs.
          </p>
          {REPO_URL && (
            <p className="mt-4 flex flex-wrap gap-x-5 gap-y-2 font-semibold">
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
                href={`${REPO_URL}/blob/main/docs/runbook.md`}
              >
                Runbook
              </a>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
