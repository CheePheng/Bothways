import type { AppName } from "./http.js";

/** What the engine did and why, in plain words, with the technical detail alongside. */
export type AuditKind =
  | "accepted"
  | "repeat"
  | "refused"
  | "created"
  | "copied"
  | "conflict"
  | "nothing-to-do"
  | "found-existing"
  | "archived"
  | "waiting"
  | "changed-meanwhile"
  | "gave-up"
  | "held"
  | "released"
  | "catch-up"
  | "check";

export type Tone = "info" | "good" | "warn" | "bad";

export interface AuditEvent {
  at: number;
  kind: AuditKind;
  tone: Tone;
  text: string;
  detail?: string;
  crmId?: string;
  boardsId?: string;
  app?: AppName;
}

export interface EngineStats {
  requests: Record<AppName, number>;
  writes: number;
  creates: number;
  rateLimited: number;
  noAnswer: number;
  serverErrors: number;
  conflicts: number;
  changedMeanwhile: number;
  repeatsSkipped: number;
  refused: number;
  foundExisting: number;
  retries: number;
  deadLetters: number;
  held: number;
  sweeps: number;
  checks: number;
}

export function emptyStats(): EngineStats {
  return {
    requests: { crm: 0, boards: 0 },
    writes: 0,
    creates: 0,
    rateLimited: 0,
    noAnswer: 0,
    serverErrors: 0,
    conflicts: 0,
    changedMeanwhile: 0,
    repeatsSkipped: 0,
    refused: 0,
    foundExisting: 0,
    retries: 0,
    deadLetters: 0,
    held: 0,
    sweeps: 0,
    checks: 0,
  };
}
