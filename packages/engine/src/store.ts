import type { AppName } from "./http.js";
import type { Deal } from "./model.js";

/** A linked CRM deal and board item. */
export interface Pair {
  crmId: string;
  boardsId: string;
  /** The values both apps last agreed on, field by field: the base of the three-way merge. */
  base: Partial<Deal>;
  /** Each record as of the last sync: catch-up skips records still at that version, and a field
   *  edited after `at` counts as changed even if it holds the old value again. */
  seen: Record<AppName, Seen>;
}

export interface Seen {
  at: number;
  version: number;
}

export const NEVER_SEEN: Seen = { at: 0, version: 0 };

export function seenOf(record: { updatedAt: number; version: number }): Seen {
  return { at: record.updatedAt, version: record.version };
}

/** A webhook's payload, kept only for when fresh reads are switched off. */
export interface Hint {
  app: AppName;
  type: string;
  changes: Partial<Deal> | null;
  occurredAt: number;
}

export interface WorkItem {
  id: number;
  /** Changes to the same deal share a key, so they queue behind each other and merge. */
  key: string;
  app: AppName;
  recordId: string;
  /** Why it was queued, newest last (kept short). */
  reasons: string[];
  /** The app whose change queued it, or a catch-up check. */
  origin: AppName | "check";
  hints: Hint[];
  attempts: number;
  /** Runs in a row that ended "again" (a newer change, a busy deal, search catching up). */
  bounces: number;
  notBefore: number;
  queuedAt: number;
  running: boolean;
  /** A new change arrived while it ran, so it runs once more. */
  dirty: boolean;
  lastError?: string;
}

export interface DeadLetter {
  key: string;
  app: AppName;
  recordId: string;
  reason: string;
  attempts: number;
  at: number;
}

export interface Held {
  key: string;
  app: AppName;
  recordId: string;
  reason: string;
  since: number;
}

export interface PendingCreate {
  target: AppName;
  startedAt: number;
}

/**
 * Everything the engine must not lose in a crash: links, merge bases, the work queue, event ids
 * already seen, creates in flight. In the simulator it outlives a crash of the engine; on a server
 * it would be a database (Durable Object storage or D1).
 */
export class SyncStore {
  readonly pairs = new Map<string, Pair>();
  readonly crmIdByBoards = new Map<string, string>();
  /** CRM deals deleted and archived on the boards. Late webhooks about them are ignored. */
  readonly tombstones = new Set<string>();
  /** Event key -> when it can be forgotten. */
  readonly seenEvents = new Map<string, number>();
  readonly queue: WorkItem[] = [];
  /** `<source app>:<source id>` -> a create in flight in the other app. */
  readonly pendingCreates = new Map<string, PendingCreate>();
  readonly deadLetters: DeadLetter[] = [];
  readonly held = new Map<string, Held>();
  /** How far catch-up has read each app's change list. */
  readonly watermarks: Record<AppName, number> = { crm: 0, boards: 0 };
  nextWorkId = 1;

  link(crmId: string, boardsId: string, base: Partial<Deal>, seen: Record<AppName, Seen>): Pair {
    const pair: Pair = {
      crmId,
      boardsId,
      base: { ...base },
      seen: { crm: { ...seen.crm }, boards: { ...seen.boards } },
    };
    this.pairs.set(crmId, pair);
    this.crmIdByBoards.set(boardsId, crmId);
    return pair;
  }

  unlink(crmId: string): void {
    const pair = this.pairs.get(crmId);
    if (!pair) return;
    this.pairs.delete(crmId);
    this.crmIdByBoards.delete(pair.boardsId);
  }

  pairFor(app: AppName, id: string): Pair | undefined {
    const crmId = app === "crm" ? id : this.crmIdByBoards.get(id);
    return crmId === undefined ? undefined : this.pairs.get(crmId);
  }

  removeWork(item: WorkItem): void {
    const at = this.queue.indexOf(item);
    if (at >= 0) this.queue.splice(at, 1);
  }
}
