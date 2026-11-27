# Runbook

How to tell whether the sync is healthy, and what to do when something needs a person. In the
demo, everything below is visible on the page; on a real deployment the same states would be
exposed as metrics and alerts.

## Healthy

- The queue drains within seconds of each change.
- Catch-up finds nothing most of the time. A few finds a day mean some webhooks are being lost.
- The nightly check reports "Everything matched".

Worth alerting on: the oldest queued change older than 15 minutes, any held record, more than a
handful of dead letters an hour, any 429 that isn't followed by a pause, and duplicates in the
nightly report.

## States a change can be in

| State | Meaning | Action |
| --- | --- | --- |
| Queued | Waiting for a free worker. | None. |
| Working | Reading or writing now. | None. |
| Waiting | An app was busy, down or didn't answer; the job retries after a wait. | None, unless it lasts more than 15 minutes: check the app's status page. |
| Gave up (dead letter) | Ten tries failed. | None: catch-up repairs the data once the app is back. Check the nightly report. |
| Held | The sync won't guess. | See below. |

## When a record is held

The reason is in plain words in the log. The usual ones:

- **A status label has no matching stage.** Someone renamed or added a label on the board. Update
  the stage mapping to the new label, then release the held records. They sync straight away.
- **An item was archived on the boards, but the deal is still open in the CRM.** Restore the item
  on the boards, or close or delete the deal in the CRM, then release it.
- **An app rejected the data** (400): the message says which field. Fix the value in the app, or
  the mapping, then release.
- **An app refused access** (401/403): the credentials have expired or lost permissions. Renew
  them, then release everything held.

## When the nightly check reports duplicates

Two board items point at the same deal. The sync never deletes one itself, as it can't know which
one people have been editing.

1. Open both items. Keep the one with the most recent edits and comments.
2. Copy anything worth keeping from the other, then archive it.
3. Make sure the kept item's `crm_id` holds the deal's id. The next catch-up links it.

## When an app blocks the sync

An app blocks clients that keep sending requests after being told to wait. The sync pauses on
every 429, so a block means the backoff setting was changed or is broken. Requests fail until the
block expires (5 minutes here); catch-up then repairs whatever was missed. Restore backoff before
anything else.

## Replaying a failure

Every simulated run is reproducible from its seed. To see a run from `data/proof.json` step by
step, rebuild its world with the same seed and safeguards (see `runScenario` in
`packages/sim/src/scenario.ts`) with history recording on, and print the audit log and traffic
for the deal concerned.

## Changing secrets

Webhook secrets are shared with each app. This version accepts one secret per app, so a change
needs a short window where webhooks fail and are retried by the app (both apps retry for about 45
minutes). Supporting two secrets during a change is listed in the known limits.
