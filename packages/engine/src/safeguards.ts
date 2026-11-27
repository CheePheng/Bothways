/**
 * Each protection can be switched off, in the demo and in the tests, to show what it is for.
 * `protects` says what goes wrong without it: wrong data, wasted work, or upsetting an app.
 */
export const SAFEGUARDS = [
  {
    id: "verifySignatures",
    label: "Ignore fake notices",
    how: "Every notice an app sends is signed with a secret key only that app and Bothways know (HMAC-SHA256 with a timestamp). Notices without a valid signature are ignored.",
    protects: "cost",
  },
  {
    id: "dedupeEvents",
    label: "Ignore repeated notices",
    how: "Apps sometimes send the same notice twice. Bothways remembers the notices it handled in the last day and ignores repeats.",
    protects: "cost",
  },
  {
    id: "fetchLatest",
    label: "Always read the latest version",
    how: "A notice only says something changed. Bothways reads the deal as it is now, so a late or out-of-order notice can't bring back an old value.",
    protects: "data",
  },
  {
    id: "onePerRecord",
    label: "One change per deal at a time",
    how: "Changes to the same deal wait for each other and are combined, instead of being copied side by side and overwriting each other.",
    protects: "data",
  },
  {
    id: "echoSuppression",
    label: "Don't bounce changes back",
    how: "Bothways remembers what both apps last agreed on. When its own copy comes back as a notice, nothing differs, so it stops there.",
    protects: "data",
  },
  {
    id: "fieldMerge",
    label: "Keep both people's edits",
    how: "If one person changes the amount in the CRM while another changes the status on the board, both changes are kept. When both change the same thing, the later edit wins.",
    protects: "data",
  },
  {
    id: "idempotentCreate",
    label: "Never add a deal twice",
    how: "Before adding a deal to the other app, Bothways makes a note. If the reply is lost, it looks for the deal there (giving the app's search time to catch up) before trying again.",
    protects: "data",
  },
  {
    id: "conditionalWrites",
    label: "Never overwrite a newer edit",
    how: "Each change Bothways makes says which version it was based on (If-Match). If someone saved in between, the app refuses it and Bothways reads the deal again.",
    protects: "data",
  },
  {
    id: "backoff",
    label: "Slow down when an app is busy",
    how: "When an app says it's busy (429), Bothways waits as long as it asks. Other failures are retried after a growing, randomised wait.",
    protects: "apps",
  },
  {
    id: "catchUp",
    label: "Double-check every 10 minutes",
    how: "Every 10 minutes Bothways asks both apps what changed recently, and each night it compares everything. Changes whose notice never arrived are caught there.",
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
