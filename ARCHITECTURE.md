# Architecture

## Pieces

```
            webhooks (at least once)                 webhooks (at least once)
 Sales CRM  ───────────────────────►  SyncEngine  ◄─────────────────────────  Project boards
            ◄───────────────────────   (no I/O)   ───────────────────────────►
            reads, writes, lists, searches   │    reads, writes, lists, searches
                                             │ yields effects
                                             ▼
                                   runner: simulator (here) or a server
```

- `packages/engine`: `SyncEngine` and its durable `SyncStore`. Webhooks come in through
  `receiveWebhook`; the runner takes jobs with `takeJob` and runs `process(job)`, runs `sweep()`
  every 10 minutes and `reconcile()` each night.
- `packages/sim`: a discrete-event `Scheduler` (virtual clock), seeded `Rng`, the two apps
  (`CrmApp`, `BoardsApp`), a `World` that wires them with a lossy network and fault controls,
  random scenarios, invariants and `prove()`.
- `apps/web`: the demo. It runs a `World` in the browser and draws it.

## Effects instead of I/O

Engine code is written as generators that yield effects: `http`, `sleep`, `now`, `random`. The
runner performs each effect and resumes the generator with the result. The simulator turns an
`http` effect into scheduled events (latency, loss, timeouts) and answers `now` and `random` from
the virtual clock and a seeded generator. A server runner would use `fetch`, real timers and
storage. A test checks that the engine source never reads `Date.now`, `Math.random`, timers or
`fetch` directly.

This is what makes the proof possible: a run depends only on its seed, so thousands of runs take
minutes, every failure replays exactly, and CI can regenerate the published numbers.

## The store

Everything the engine must not lose in a crash:

- `pairs`: CRM deal id to board item id, with the merge base (values both apps last agreed on,
  field by field) and `seen` (each record's version and time at the last sync).
- `queue`: work items, one per deal when coalescing is on, with attempts and a `notBefore` time.
- `seenEvents`: webhook event ids handled in the last day.
- `pendingCreates`: creates sent whose answer hasn't come back.
- `held`: records waiting for a person; `deadLetters`: work given up after ten tries.
- `watermarks`: how far catch-up has read each app's change list.

In the simulator the store survives a crash of the engine (running jobs are dropped mid-step).
On a server it would live in a Durable Object's SQLite storage, written in the same steps.

## A job

1. Resolve the records: the deal and its linked item, or an unlinked record (found by the hidden
   id column `crm_id` on the boards, or `boardsItemId` in the CRM, when it was the sync's own).
2. Lock both records for this job (one job per deal).
3. Read both as they are now.
4. Missing on one side: create it (below). Deleted in the CRM: archive the item.
5. Translate both into the engine's own `Deal` (amounts in minor units, stage keys, people keys).
   A value with no mapping (a renamed status label) holds the record for a person.
6. For each field that differs: changed on one side since the last sync (a different value from
   the base, or a field timestamp newer than `seen`) wins; changed on both, the later field
   timestamp wins (the CRM on a tie).
7. Write only the differing fields, each write with `If-Match`. A 412 sends the job round again.
8. Update the base and `seen` after each successful write, so a partial failure is retried
   correctly.

When its own write comes back as a webhook, step 6 finds nothing to do: that is echo suppression.

## Creates

Before creating, the engine records a pending create. The created record carries the source id
(`crm_id` on the boards, `boardsItemId` in the CRM). If the answer is lost, the next attempt
searches the target app for that id. Search lags behind writes (5 s in the CRM, 8 s on the
boards), so if nothing is found the engine waits until the lag has passed since the first try
before creating again. If the created record's own webhook arrives first, the hidden id links it.

## Failures and retries

- Timeouts, unreachable apps and 5xx: retry with exponential backoff and full jitter (1 s base,
  5 min cap), up to 10 tries; then the work goes to dead letters and catch-up repairs the data.
- 429: the whole app is paused for its Retry-After, so other jobs don't keep knocking.
- 400 and unmapped values: hold for a person with the reason in plain words.

## Catch-up

- Sweep, every 10 minutes: list each app's records changed since the watermark (minus a minute of
  overlap, keyset pagination over `(updatedAt, id)`), and queue any record whose version is newer
  than `seen`, or that isn't linked. Versions rather than timestamps: an edit in the same
  millisecond as the last sync was invisible when this compared times (found by a scripted test).
- Reconcile, nightly: list everything, queue whatever differs, and report deals with more than one
  board item for a person to merge. It never deletes a duplicate itself: it can't know which copy
  holds the edits people care about.

## Decisions

- **Re-read on every webhook** costs one GET per side per change, but makes ordering, duplicates
  and forged payloads harmless to data. Signature checks and dedupe then save requests rather
  than protect correctness, and the proof shows exactly that.
- **Last edit wins per field**, by the apps' own field timestamps, rather than a conflict queue for
  people: the clashing edits are real but rare, and a person can always change the value again.
  Clashes are logged.
- **Deletes flow from the CRM only.** Archiving an item on the boards while the deal is open holds
  it for a person, rather than deleting sales data.
- **No clock skew between the apps** in the simulator. With skew, last-edit-wins would need a
  tolerance window or vector clocks; that is out of scope.

## The fault model

Each random run draws from: repeated webhooks (10-50% of webhooks for 5-25 minutes), late
webhooks (up to 5-30 s extra, so they overtake each other), lost webhooks (5-30%), lost answers
(5-25%), lost requests (5-20%), the boards down 1-8 minutes, the CRM down, either app answering
429 for 20-120 s, the sync crashing for 10-120 s (once or twice), and up to five forged webhooks.
People act every 10-70 s: edits in either app (one or two fields), new deals on either side,
deletes in the CRM, and clashing edits to the same field in both apps up to 4 s apart.

## Known limits

- One CRM, one board, one record type with five fields. Real syncs also carry associations
  (contacts, companies, line items), which need parent-before-child ordering.
- No webhook secret rotation (it would need two secrets accepted during the change).
- The demo's clock and network are simulated; the engine has not been run against real APIs here.
