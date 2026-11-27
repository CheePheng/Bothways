# Solution design: keeping the CRM and the project boards in step

Written as it would be for a client before the build. The client, both apps and all data are
invented.

## The problem

Sales works in the CRM. Delivery works on project boards. Today someone copies each deal across
by hand, so the two drift: amounts differ, closed deals stay open on the boards, and delivery
finds out about changes late. The client wants one deal to look the same in both places, whichever
team changes it.

## Goals

- A change in either app appears in the other within seconds in normal running.
- No deal is ever duplicated, and no one's edit is silently lost.
- When an app is down, slow or misbehaving, the sync waits and catches up by itself.
- When something needs a person, it says so in plain words and waits.

Out of scope for this phase: contacts, companies and line items; history and comments; more
than one board.

## What is synced

One CRM deal is one board item.

| Field | CRM | Boards | Translation |
| --- | --- | --- | --- |
| Name | `title` | item `name` | trimmed |
| Amount | `value.amount` (minor units) + currency | `deal_value` column (text, two decimals) | `1200000` <-> `"12000.00"` |
| Stage | `stageId` (`stg_new` ... `stg_lost`) | `status` label (New, Qualified, Proposal, Won, Lost) | by a mapping table the client can change |
| Close date | `closesOn` (YYYY-MM-DD) | `due` | same calendar date |
| Owner | `ownerId` (`usr_...`) | `person` (display name) | by a people table |
| Link | `boardsItemId` (custom property) | `crm_id` (hidden text column) | the other app's id |

## Rules

- **Both directions.** A change in either app is copied to the other.
- **Clashes.** If both apps change the same field before the sync has copied either, the later
  edit wins, by each app's own record of when that field changed. Each clash is logged.
- **New records.** A deal created in the CRM gets a board item, and an item created on the boards
  gets a CRM deal. The new record carries the other's id in the link field.
- **Deletes.** Deleting a deal in the CRM archives its board item. Archiving an item on the boards
  does not delete the deal: the record is held for a person (restore the item, or close the deal
  in the CRM).
- **Values with no mapping.** If someone renames a status label, deals using it are held until the
  mapping is updated. Nothing is written with a guessed value.

## How it works

The sync listens to both apps' webhooks, but treats each one only as a sign that a record changed:
it reads the record from both apps, compares each field with the values both last agreed on, and
writes only what differs, with a version check (If-Match) so that a newer change is never
overwritten. Its own writes come back as webhooks; it recognises them because nothing differs.
Every 10 minutes it asks both apps what changed recently, and each night it compares everything.
The full design is in [ARCHITECTURE.md](../ARCHITECTURE.md).

## Failure handling

| What happens | What the sync does |
| --- | --- |
| A webhook arrives twice | Skips it (event ids are kept for a day). |
| Webhooks arrive late or out of order | Harmless: it always reads the current record. |
| A webhook never arrives | The 10-minute catch-up finds the change. |
| An app's answer is lost | Retries; before creating again, searches for what it may already have created. |
| An app answers 429 | Pauses everything sent to that app for as long as it asks. |
| An app is down | Retries with growing, randomised waits; after ten tries leaves it to catch-up. |
| The sync stops mid-job | Its queue and links are stored; it carries on after a restart. |
| A forged webhook arrives | Refused: the signature (HMAC-SHA256 over timestamp and body) doesn't match. |
| Two board items point at one deal | Reported in the nightly check for a person to merge. |

## Security

- Webhooks must carry a valid signature made with a shared secret, no older than five minutes.
- The sync's API credentials and webhook secrets are stored as secrets, never in code.
- The sync only reads and writes deals and items; it never deletes CRM data.

## Acceptance

Each criterion and the automated test that checks it: [acceptance-criteria.md](acceptance-criteria.md).
On top of those, 2,000 random runs with failures injected must all keep six rules (no duplicates,
both apps match, no lost edits, it goes quiet, no forged data, never blocked).

## Assumptions and open questions

- Both apps report when each field last changed, and their clocks agree to within a second.
- Both apps support conditional updates (If-Match). Where one doesn't, a small window remains in
  which a save between the sync's read and write can be overwritten; the nightly check limits how
  long any resulting difference lasts.
- Who should be told when a record is held, and how (email, chat)? Not decided.
