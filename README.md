# Bothways

A two-way sync between a sales CRM and project boards that stays correct when things go wrong,
and a demo page where you can break it on purpose and watch it recover.

**Try it: https://bothways.doctorwilddoctorwild.workers.dev** (everything runs in your browser)

![The demo: the CRM on the left, the boards on the right, each deal's row level with its partner, and the sync between them](docs/images/demo.png)

Keeping two SaaS apps in step is easy until something fails. Bothways handles:

- webhooks that arrive twice, late, out of order, or never;
- answers lost after an app has done the work, and the sync crashing mid-job;
- apps that rate-limit (429) or go down for minutes;
- people editing the same deal in both apps at once;
- forged webhooks.

Both apps are invented, but they behave like real SaaS APIs: different field names and formats,
webhooks delivered at least once on every save, keyset pagination, search that lags behind writes,
conditional updates, rate limits with a penalty for clients that ignore them, and status labels
that someone can rename.

## How it is tested

`npm run proof` runs 2,000 random scenarios. In each, people work in both apps for 45 simulated
minutes while failures are injected at random; then the failures stop, the sync catches up, and
six invariants are checked:

| Invariant | Meaning |
| --- | --- |
| No duplicates, nothing left behind | Every open deal has exactly one item on the project board, and the board has nothing extra. |
| Both apps match | Each deal's name, amount, stage, close date and owner are the same in both apps. |
| No lost edits | For every field, the latest edit anyone made, in either app, is the value both apps end with. |
| It finishes its work | Once the trouble stops, Bothways finishes instead of copying the same change back and forth. |
| Fake notices change nothing | Values from forged webhooks never reach either app. |
| Never blocked by an app | Neither app ever blocked the sync for ignoring its rate limits. |

With every safeguard on, all 2,000 runs keep all six. Across them, people made 135,372 changes,
including 6,343 clashing edits to the same field in both apps, and 398 creates lost their answer.

The first 300 scenarios are then run again with each of the ten safeguards switched off:

| Without | Runs that went wrong (of 300) | Mostly |
| --- | --- | --- |
| Don't bounce changes back | 299 | never finished (296), edits lost (282) |
| Never add a deal twice | 295 | duplicates or leftovers (295) |
| Always read the latest version | 147 | edits lost (147) |
| Double-check every 10 minutes | 78 | apps left different (60), edits lost (60) |
| Keep both people's edits | 66 | edits lost (66) |
| Never overwrite a newer edit | 28 | edits lost (28) |
| One change per deal at a time | 21 | edits lost (17), duplicates (5) |
| Slow down when an app is busy | 18 | blocked by an app (18) |
| Ignore fake notices | 0 | nothing breaks; 1% more requests |
| Ignore repeated notices | 0 | nothing breaks; 3% more requests |

The last two only save work: because the sync re-reads every record, a forged or repeated webhook
can't change data. The runs are deterministic, so CI regenerates `data/proof.json` and fails if
it differs from the committed file, and a test checks that this README matches it.

There are also unit and scenario tests (`npm test`), including a scripted story for every
failure the demo can trigger.

## Design in brief

- **Webhooks are nudges.** The sync never trusts a webhook's payload: it re-reads the record, so
  late, repeated or forged webhooks can't bring back old values.
- **Three-way merge, field by field.** Each pair remembers what both apps last agreed on. A field
  changed on one side is copied; changed on both, the later edit wins (by the apps' own field
  timestamps). A value changed and changed back still counts, via record versions.
- **No overwriting.** One job per deal at a time, and every write carries `If-Match`. A save in
  between makes the app refuse, and the job reads again.
- **No duplicates.** Before creating, the sync records the intent. If the answer is lost, it
  searches the other app, waiting out the search lag, before trying again; the created record
  carries the other app's id in a hidden column.
- **Polite.** A 429 pauses everything sent to that app for as long as it asks. Other failures
  back off exponentially with full jitter; after ten tries a change is left to catch-up.
- **Catch-up.** Every 10 minutes it lists what changed in each app and syncs any record whose
  version it hasn't seen. Each night it compares everything and reports duplicates for a person.
- **Sans I/O.** The engine never touches the network, clock or randomness. Its work is written as
  generators that yield effects; a discrete-event simulator runs them on a virtual clock and
  network with seeded randomness. That is why the demo runs in the browser and every failure
  replays exactly from its seed.

More in [ARCHITECTURE.md](ARCHITECTURE.md).

## Delivery documents

Written as they would be for a client handover:

- [Solution design](docs/solution-design.md): scope, field mapping, sync rules, failure handling.
- [Acceptance criteria](docs/acceptance-criteria.md): each criterion with the test that checks it.
- [Runbook](docs/runbook.md): what the states mean and what to do when something needs a person.

## Repository

| Path | What it is |
| --- | --- |
| `packages/engine` | The sync engine: webhook intake, queue, merge, creates, retries, catch-up. No I/O. |
| `packages/sim` | The simulator, the two invented apps, faults, random scenarios, invariants, proof. |
| `apps/web` | The demo page (React, Vite, Tailwind), deployed as static assets on Cloudflare Workers. |
| `data/proof.json` | The latest proof run. |
| `docs` | Delivery documents. |

## Running it

Node 22.12 or later.

```sh
npm install
npm test          # unit, scenario and random-run tests (about 5 s)
npm run proof     # 2,000 + 3,000 random runs; writes data/proof.json (about 2 minutes)
npm run dev       # the demo page
```

## License

Apache-2.0
