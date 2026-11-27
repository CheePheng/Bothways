/**
 * Each safeguard can be switched off, in the demo and in the tests, to show what it is for.
 * `protects` says what goes wrong without it: wrong data, wasted work, or upsetting an app.
 */
export const SAFEGUARDS = [
  {
    id: "verifySignatures",
    label: "Check each webhook is genuine",
    how: "Every webhook carries an HMAC-SHA256 signature made with a shared secret and a timestamp. Unsigned, wrongly signed or old ones are refused.",
    protects: "cost",
  },
  {
    id: "dedupeEvents",
    label: "Skip repeated webhooks",
    how: "Apps deliver webhooks at least once, so the same one can arrive twice. Event ids already handled in the last day are skipped.",
    protects: "cost",
  },
  {
    id: "fetchLatest",
    label: "Read the latest record, not the webhook",
    how: "A webhook only says something changed. The sync reads the record as it is now, so late or out-of-order webhooks can't bring back old values.",
    protects: "data",
  },
  {
    id: "onePerRecord",
    label: "One change per deal at a time",
    how: "Changes to the same deal queue behind each other and merge, instead of running side by side and overwriting each other.",
    protects: "data",
  },
  {
    id: "echoSuppression",
    label: "Recognise its own changes",
    how: "The sync remembers what both apps last agreed on. When its own write comes back as a webhook, nothing differs, so it stops there.",
    protects: "data",
  },
  {
    id: "fieldMerge",
    label: "Merge field by field",
    how: "If one person changes the amount in the CRM while another changes the stage on the board, both changes survive. When both change the same field, the later edit wins.",
    protects: "data",
  },
  {
    id: "idempotentCreate",
    label: "Remember what it created",
    how: "Before creating a record, the sync notes it. If the app's answer is lost, it searches for the record (waiting for the search to catch up) before trying again.",
    protects: "data",
  },
  {
    id: "conditionalWrites",
    label: "Don't overwrite a newer change",
    how: "Each write says which version it was based on (If-Match). If someone saved in between, the app refuses it and the sync reads again.",
    protects: "data",
  },
  {
    id: "backoff",
    label: "Wait when asked, and back off",
    how: "When an app says it is busy (429) the sync waits as long as it asks. Other failures are retried after a growing, randomised wait.",
    protects: "apps",
  },
  {
    id: "catchUp",
    label: "Catch up on missed changes",
    how: "Every 10 minutes it asks both apps what changed recently, and each night it compares everything. Webhooks that never arrived are caught there.",
    protects: "data",
  },
] as const;

export type SafeguardId = (typeof SAFEGUARDS)[number]["id"];
export type Safeguards = Record<SafeguardId, boolean>;

export const SAFEGUARD_IDS = SAFEGUARDS.map((s) => s.id) as SafeguardId[];

export function allSafeguards(on = true): Safeguards {
  return Object.fromEntries(SAFEGUARD_IDS.map((id) => [id, on])) as Safeguards;
}

export function withSafeguardOff(id: SafeguardId): Safeguards {
  return { ...allSafeguards(), [id]: false };
}
