# Acceptance criteria

Each criterion, and the automated test that checks it. Test names are as they appear in
`packages/sim/test/safeguards.test.ts` (scripted stories) and `random.test.ts` (random runs).
All of them run in CI on every change.

## Everyday sync

| Given / when / then | Test |
| --- | --- |
| When someone changes a deal in the CRM, the board item shows the change within seconds, and the sync stops when its own write comes back. | everyday sync › copies a CRM edit to the boards within seconds, then stops at its own echo |
| When someone creates a deal in either app, the other app gets exactly one matching record, linked both ways. | everyday sync › creates the other side for new records in either app |
| When a deal is deleted in the CRM, its board item is archived. | everyday sync › archives the board item when a deal is deleted in the CRM |

## Edits on both sides

| Given / when / then | Test |
| --- | --- |
| When two people change different fields of one deal at the same time, one in each app, both changes are kept. | edits on both sides › keeps both changes when people edit different fields at once |
| When both apps change the same field, the later edit is the one both apps end with. | edits on both sides › lets the later edit win when both change the same field |

## Webhooks

| Given / when / then | Test |
| --- | --- |
| A webhook delivered twice is handled once. | webhooks › skips webhooks delivered twice |
| A webhook without a valid signature is refused and causes no reads or writes. | webhooks › refuses forged webhooks |
| Webhooks that arrive out of order never bring back an older value. | webhooks › ends with the newest value when webhooks arrive out of order |
| A change whose webhook never arrives is synced by the next 10-minute catch-up. | webhooks › catches a webhook that never arrived in the 10-minute catch-up |

## Lost answers and crashes

| Given / when / then | Test |
| --- | --- |
| When an app creates a record but its answer is lost, no duplicate is created. | lost answers and crashes › doesn't create a duplicate when a create's answer is lost |
| The same, when the sync also crashes at that moment. | lost answers and crashes › doesn't create a duplicate when a create's answer is lost and the sync crashes |
| Changes made while the sync is down are synced after it restarts. | lost answers and crashes › picks up its queue after a crash |

## Busy and broken apps

| Given / when / then | Test |
| --- | --- |
| When an app answers 429, the sync sends it nothing until the wait is over, and is never blocked. | busy and broken apps › pauses when an app says it is busy, and is never blocked |
| When an app is down, changes are copied once it is back. | busy and broken apps › waits out an outage and then catches up |

## Values that can't be translated

| Given / when / then | Test |
| --- | --- |
| When a board status label is renamed, affected deals are held for a person, not written with a guess; once the label is mapped, they sync. | a renamed status label › holds the deal for a person, then syncs once the label is mapped |

## Under random failure

| Given / when / then | Test |
| --- | --- |
| Across random runs with every kind of failure injected, all six rules hold: no duplicates or orphans, both apps match, no lost edits, it goes quiet, no forged data, never blocked. | random runs › keep every invariant with all safeguards on (150 runs in the test suite; 2,000 in `npm run proof`) |
| Each safeguard that protects data or the apps is needed: with it off, some runs fail. | random runs › fail without "…" (one test per safeguard) |
| The two safeguards that only save work do: with them off, runs still pass but make more requests. | random runs › cost more requests without "…" |
| A run is the same every time for the same seed. | random runs › are the same every time for the same seed |
| The sync never reaches the network, clock or randomness directly. | the engine › never reads the clock, randomness or the network directly |
