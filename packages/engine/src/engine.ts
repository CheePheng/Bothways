import type { BoardEvent, BoardItem, CrmDeal, CrmEvent, Page } from "./apis.js";
import {
  type AuditEvent,
  type AuditKind,
  type EngineStats,
  emptyStats,
  type Tone,
} from "./audit.js";
import { call, now, type Op, random, sleep } from "./effects.js";
import { verifyWebhook } from "./hmac.js";
import {
  APP_LABEL,
  type AppName,
  type HttpRequest,
  type HttpResponse,
  json,
  otherApp,
  parseBody,
} from "./http.js";
import {
  changesFromBoards,
  changesFromCrm,
  type Deal,
  describeValue,
  FIELD_LABEL,
  FIELDS,
  type Field,
  fieldTime,
  fromBoards,
  fromCrm,
  type Mapping,
  MappingError,
  toAppInput,
  toBoardsInput,
  toCrmInput,
} from "./model.js";
import type { Safeguards } from "./safeguards.js";
import { type Hint, NEVER_SEEN, type Pair, SyncStore, seenOf, type WorkItem } from "./store.js";

export interface EngineConfig {
  safeguards: Safeguards;
  secrets: Record<AppName, string>;
  mapping: Mapping;
  /** Jobs running at once. */
  concurrency: number;
  /** How long a request may take before the runner reports a timeout. */
  requestTimeoutMs: number;
  /** Tries before a job is given up and left to catch-up. */
  maxAttempts: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  signatureToleranceMs: number;
  dedupeTtlMs: number;
  /** How long an app's search may lag behind its writes. */
  searchSettleMs: number;
  sweepEveryMs: number;
  /** Catch-up rereads this much before its watermark, as clocks and saves can overlap. */
  sweepOverlapMs: number;
  pageSize: number;
}

export const DEFAULT_ENGINE_CONFIG: Omit<EngineConfig, "safeguards" | "secrets" | "mapping"> = {
  concurrency: 3,
  requestTimeoutMs: 10_000,
  maxAttempts: 10,
  backoffBaseMs: 1_000,
  backoffMaxMs: 5 * 60_000,
  signatureToleranceMs: 5 * 60_000,
  dedupeTtlMs: 24 * 60 * 60_000,
  searchSettleMs: 15_000,
  sweepEveryMs: 10 * 60_000,
  sweepOverlapMs: 60_000,
  pageSize: 50,
};

/** Runs that end "again" in a row before it counts as a failed attempt. */
const MAX_BOUNCES = 25;

type Outcome =
  | { kind: "done" }
  | { kind: "retry"; reason: string; detail?: string; retryAfterMs?: number }
  | { kind: "again"; reason: string; at?: number }
  | { kind: "hold"; reason: string; detail?: string };

type Result<T> = { ok: true; value: T } | { ok: false; outcome: Outcome };

const DONE: Outcome = { kind: "done" };

function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

function fail<T>(outcome: Outcome): Result<T> {
  return { ok: false, outcome };
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function pathOf(app: AppName, id: string): string {
  return app === "crm" ? `/deals/${id}` : `/items/${id}`;
}

function listFields(fields: Field[]): string {
  const labels = fields.map((f) => FIELD_LABEL[f]);
  return labels.length <= 1
    ? (labels[0] ?? "")
    : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

function sameDeal(a: Partial<Deal>, b: Partial<Deal>): boolean {
  return FIELDS.every((f) => a[f] === b[f]);
}

export interface ReconcileReport {
  ran: boolean;
  compared: number;
  queued: number;
  duplicates: { crmId: string; boardsIds: string[] }[];
}

/**
 * The sync engine. Webhooks come in through `receiveWebhook`; the runner takes jobs with
 * `takeJob` and runs `process`, plus `sweep` every few minutes and `reconcile` each night.
 */
export class SyncEngine {
  readonly store = new SyncStore();
  readonly stats: EngineStats = emptyStats();
  /** Record keys ("crm:<id>", "boards:<id>") held by running jobs -> work id. */
  private readonly locks = new Map<string, number>();
  /** After a 429, nothing is sent to that app until then. */
  readonly pausedUntil: Record<AppName, number> = { crm: 0, boards: 0 };

  constructor(
    readonly config: EngineConfig,
    private readonly onAudit: (event: AuditEvent) => void = () => {},
  ) {}

  private get sg(): Safeguards {
    return this.config.safeguards;
  }

  private get m(): Mapping {
    return this.config.mapping;
  }

  private emit(at: number, kind: AuditKind, tone: Tone, text: string, extra?: Partial<AuditEvent>) {
    this.onAudit({ at, kind, tone, text, ...extra });
  }

  private *say(kind: AuditKind, tone: Tone, text: string, extra?: Partial<AuditEvent>): Op<void> {
    this.emit(yield* now(), kind, tone, text, extra);
  }

  // ---------- Webhooks in ----------

  receiveWebhook(app: AppName, request: HttpRequest, at: number): HttpResponse {
    const body = request.body ?? "";
    if (this.sg.verifySignatures) {
      const check = verifyWebhook(
        this.config.secrets[app],
        request.headers?.["x-signature"],
        body,
        at,
        this.config.signatureToleranceMs,
      );
      if (check !== "ok") {
        this.stats.refused++;
        this.emit(
          at,
          "refused",
          "warn",
          `Ignored a fake notice that claimed to come from ${APP_LABEL[app]}`,
          {
            detail: `401: signature ${check}`,
            app,
          },
        );
        return json(401, { error: "invalid_signature", message: `signature ${check}` });
      }
    }

    let event: CrmEvent | BoardEvent;
    try {
      event = JSON.parse(body) as CrmEvent | BoardEvent;
    } catch {
      return json(400, { error: "bad_request", message: "body is not JSON" });
    }
    const recordId = app === "crm" ? (event as CrmEvent).dealId : (event as BoardEvent).itemId;
    if (typeof recordId !== "string" || typeof event.eventId !== "string") {
      return json(400, { error: "bad_request", message: "missing ids" });
    }

    if (this.sg.dedupeEvents) {
      if (this.store.seenEvents.size > 5_000) {
        for (const [key, expires] of this.store.seenEvents) {
          if (expires <= at) this.store.seenEvents.delete(key);
        }
      }
      const key = `${app}:${event.eventId}`;
      const expires = this.store.seenEvents.get(key);
      if (expires !== undefined && expires > at) {
        this.stats.repeatsSkipped++;
        this.emit(
          at,
          "repeat",
          "info",
          `Ignored a repeated notice from ${APP_LABEL[app]}: it was already handled`,
          {
            detail: `event ${event.eventId} already handled`,
            app,
            ...(app === "crm" ? { crmId: recordId } : { boardsId: recordId }),
          },
        );
        return json(200, { ok: true, duplicate: true });
      }
      this.store.seenEvents.set(key, at + this.config.dedupeTtlMs);
    }

    let changes: Partial<Deal> | null = null;
    try {
      changes =
        app === "crm"
          ? changesFromCrm((event as CrmEvent).changes ?? {}, this.m)
          : changesFromBoards((event as BoardEvent).changes ?? {}, this.m);
    } catch (error) {
      if (!(error instanceof MappingError)) throw error;
    }
    const hint: Hint = { app, type: event.type, changes, occurredAt: event.occurredAt };
    this.enqueue(app, recordId, event.type, at, app, hint);
    this.emit(
      at,
      "accepted",
      "info",
      `Notice from ${APP_LABEL[app]}: ${NOTICE[event.type] ?? event.type}`,
      {
        detail: `event ${event.eventId}`,
        app,
        ...(app === "crm" ? { crmId: recordId } : { boardsId: recordId }),
      },
    );
    return json(200, { ok: true });
  }

  // ---------- The queue ----------

  private keyFor(app: AppName, id: string): string {
    const pair = this.store.pairFor(app, id);
    return pair ? `pair:${pair.crmId}` : `${app}:${id}`;
  }

  enqueue(
    app: AppName,
    recordId: string,
    reason: string,
    at: number,
    origin: AppName | "check",
    hint?: Hint,
  ): void {
    const key = this.keyFor(app, recordId);
    if (this.sg.onePerRecord) {
      const existing = this.store.queue.find((w) => w.key === key);
      if (existing) {
        existing.reasons = [...existing.reasons, reason].slice(-5);
        existing.origin = origin;
        if (hint) existing.hints.push(hint);
        if (existing.running) existing.dirty = true;
        return;
      }
    }
    const id = this.store.nextWorkId++;
    this.store.queue.push({
      id,
      key: this.sg.onePerRecord ? key : `${key}#${id}`,
      app,
      recordId,
      reasons: [reason],
      origin,
      hints: hint ? [hint] : [],
      attempts: 0,
      bounces: 0,
      notBefore: at,
      queuedAt: at,
      running: false,
      dirty: false,
    });
  }

  /** The next job that can start now, marked running. */
  takeJob(at: number): WorkItem | null {
    let best: WorkItem | null = null;
    for (const work of this.store.queue) {
      if (work.running || work.notBefore > at) continue;
      if (this.sg.onePerRecord && !this.canLock(work)) continue;
      if (!best || work.notBefore < best.notBefore) best = work;
    }
    if (!best) return null;
    best.running = true;
    best.dirty = false;
    if (this.sg.onePerRecord) this.lockKnown(best);
    return best;
  }

  /** When a waiting job becomes ready, if none is ready now. */
  nextWakeAt(): number | null {
    let next: number | null = null;
    for (const work of this.store.queue) {
      if (!work.running && (next === null || work.notBefore < next)) next = work.notBefore;
    }
    return next;
  }

  hasWork(): boolean {
    return this.store.queue.length > 0;
  }

  runningCount(): number {
    return this.store.queue.filter((w) => w.running).length;
  }

  /** After a crash: nothing is running any more, and the queue in the store is the truth. */
  recoverAfterCrash(): void {
    for (const work of this.store.queue) {
      work.running = false;
      work.dirty = false;
    }
    this.locks.clear();
  }

  /** A person fixed whatever held this record. */
  release(key: string, at: number): void {
    const held = this.store.held.get(key);
    if (!held) return;
    this.store.held.delete(key);
    this.enqueue(held.app, held.recordId, "released", at, "check");
    this.emit(at, "released", "info", "Trying again now that a person has decided", {
      app: held.app,
      ...(held.app === "crm" ? { crmId: held.recordId } : { boardsId: held.recordId }),
    });
  }

  releaseAll(at: number): void {
    for (const key of [...this.store.held.keys()]) this.release(key, at);
  }

  // ---------- Locks: one job per deal ----------

  private lockKeys(work: WorkItem): string[] {
    const keys = [`${work.app}:${work.recordId}`];
    const pair = this.store.pairFor(work.app, work.recordId);
    if (pair) keys.push(work.app === "crm" ? `boards:${pair.boardsId}` : `crm:${pair.crmId}`);
    return keys;
  }

  private canLock(work: WorkItem): boolean {
    return this.lockKeys(work).every((k) => {
      const owner = this.locks.get(k);
      return owner === undefined || owner === work.id;
    });
  }

  private lockKnown(work: WorkItem): void {
    for (const k of this.lockKeys(work)) this.locks.set(k, work.id);
  }

  /** Takes the lock on a record found during the job. False if another job holds it. */
  private tryLock(work: WorkItem, app: AppName, id: string): boolean {
    if (!this.sg.onePerRecord) return true;
    const k = `${app}:${id}`;
    const owner = this.locks.get(k);
    if (owner !== undefined && owner !== work.id) return false;
    this.locks.set(k, work.id);
    return true;
  }

  private unlockAll(work: WorkItem): void {
    for (const [k, owner] of this.locks) if (owner === work.id) this.locks.delete(k);
  }

  // ---------- Running a job ----------

  *process(work: WorkItem): Op<void> {
    let outcome: Outcome;
    try {
      outcome = yield* this.syncWork(work);
    } catch (error) {
      if (!(error instanceof MappingError)) throw error;
      outcome = {
        kind: "hold",
        reason: mappingReason(error),
        detail: error.message,
      };
    }
    const at = yield* now();
    this.unlockAll(work);
    work.running = false;

    switch (outcome.kind) {
      case "done":
        work.attempts = 0;
        work.bounces = 0;
        work.lastError = undefined;
        if (work.dirty) {
          work.dirty = false;
          work.notBefore = at;
        } else {
          this.store.removeWork(work);
        }
        return;
      case "again":
        work.bounces++;
        if (work.bounces <= MAX_BOUNCES) {
          work.notBefore = outcome.at ?? at + 250;
          return;
        }
        yield* this.retryLater(work, { kind: "retry", reason: outcome.reason }, at);
        return;
      case "retry":
        yield* this.retryLater(work, outcome, at);
        return;
      case "hold":
        this.store.removeWork(work);
        this.store.held.set(work.key, {
          key: work.key,
          app: work.app,
          recordId: work.recordId,
          reason: outcome.reason,
          since: at,
        });
        this.stats.held++;
        this.emit(at, "held", "bad", `Needs your decision: ${outcome.reason}`, {
          detail: outcome.detail,
          app: work.app,
          ...(work.app === "crm" ? { crmId: work.recordId } : { boardsId: work.recordId }),
        });
        return;
    }
  }

  private *retryLater(
    work: WorkItem,
    outcome: Extract<Outcome, { kind: "retry" }>,
    at: number,
  ): Op<void> {
    work.attempts++;
    work.bounces = 0;
    work.lastError = outcome.reason;
    const ids = work.app === "crm" ? { crmId: work.recordId } : { boardsId: work.recordId };
    if (work.attempts >= this.config.maxAttempts) {
      this.store.removeWork(work);
      this.store.deadLetters.push({
        key: work.key,
        app: work.app,
        recordId: work.recordId,
        reason: outcome.reason,
        attempts: work.attempts,
        at,
      });
      this.stats.deadLetters++;
      this.emit(
        at,
        "gave-up",
        "bad",
        `${outcome.reason}, ${work.attempts} times in a row. Stopped trying for now: ${this.sg.catchUp ? "the 10-minute check will finish the job." : "nothing will try again."}`,
        { detail: outcome.detail, ...ids },
      );
      return;
    }
    const wait = yield* this.backoffDelay(work.attempts, outcome.retryAfterMs);
    work.notBefore = at + wait;
    this.stats.retries++;
    const seconds = Math.max(0, Math.round(wait / 1000));
    this.emit(
      at,
      "waiting",
      "warn",
      `${outcome.reason}. ${wait === 0 ? "Trying again straight away." : `Trying again in ${seconds} s.`}`,
      { detail: outcome.detail, ...ids },
    );
  }

  private *backoffDelay(attempt: number, retryAfterMs?: number): Op<number> {
    if (!this.sg.backoff) return 0;
    const jitter = yield* random();
    if (retryAfterMs !== undefined) return retryAfterMs + Math.floor(jitter * 1_000);
    const cap = Math.min(this.config.backoffMaxMs, this.config.backoffBaseMs * 2 ** attempt);
    return Math.floor(jitter * cap);
  }

  private *syncWork(work: WorkItem): Op<Outcome> {
    const hints = work.hints.splice(0);
    if (!this.sg.fetchLatest && hints.length > 0) {
      const pair = this.store.pairFor(work.app, work.recordId);
      const updates = hints.filter((h) => h.type.endsWith(".updated") && h.changes !== null);
      if (pair && updates.length === hints.length) {
        return yield* this.applyHints(work, pair, updates);
      }
    }

    let crmId = work.app === "crm" ? work.recordId : this.store.crmIdByBoards.get(work.recordId);
    let boardsId =
      work.app === "boards"
        ? work.recordId
        : crmId !== undefined
          ? this.store.pairs.get(crmId)?.boardsId
          : undefined;
    if (crmId !== undefined && this.store.tombstones.has(crmId)) return DONE;
    if (crmId !== undefined && !this.tryLock(work, "crm", crmId)) return busy();
    if (boardsId !== undefined && !this.tryLock(work, "boards", boardsId)) return busy();

    let deal: CrmDeal | null = null;
    if (crmId !== undefined) {
      const r = yield* this.read<CrmDeal>("crm", crmId);
      if (!r.ok) return r.outcome;
      deal = r.value;
    }
    let item: BoardItem | null = null;
    if (boardsId !== undefined) {
      const r = yield* this.read<BoardItem>("boards", boardsId);
      if (!r.ok) return r.outcome;
      item = r.value;
    }

    // Records the sync created carry the other app's id. Without that memory, they look new.
    if (this.sg.idempotentCreate) {
      if (item && crmId === undefined && item.columns.crm_id) {
        crmId = item.columns.crm_id;
        if (this.store.tombstones.has(crmId)) return DONE;
        if (!this.tryLock(work, "crm", crmId)) return busy();
        const r = yield* this.read<CrmDeal>("crm", crmId);
        if (!r.ok) return r.outcome;
        deal = r.value;
        if (deal) {
          const linked = this.store.pairs.get(crmId);
          if (linked && linked.boardsId !== item.id) {
            return {
              kind: "hold",
              reason: `Two items on the project board belong to the same deal, "${deal.title}"`,
              detail: `items ${linked.boardsId} and ${item.id} both have crm_id ${crmId}`,
            };
          }
          if (!linked) {
            const ours = this.store.pendingCreates.has(`crm:${crmId}`);
            this.linkFound(crmId, item.id);
            if (ours) {
              this.stats.foundExisting++;
              yield* this.say(
                "found-existing",
                "good",
                `Found "${deal.title}" already saved on the project board (its reply was lost). Linked it instead of adding it twice.`,
                { crmId, boardsId: item.id },
              );
            }
          }
        }
      }
      if (deal && boardsId === undefined && deal.boardsItemId) {
        boardsId = deal.boardsItemId;
        if (!this.tryLock(work, "boards", boardsId)) return busy();
        const r = yield* this.read<BoardItem>("boards", boardsId);
        if (!r.ok) return r.outcome;
        item = r.value;
        if (item && !this.store.crmIdByBoards.has(item.id) && !this.store.pairs.has(deal.id)) {
          const ours = this.store.pendingCreates.has(`boards:${item.id}`);
          this.linkFound(deal.id, item.id);
          if (ours) {
            this.stats.foundExisting++;
            yield* this.say(
              "found-existing",
              "good",
              `Found "${item.name}" already saved in the CRM (its reply was lost). Linked it instead of adding it twice.`,
              { crmId: deal.id, boardsId: item.id },
            );
          }
        }
      }
    }

    if (deal && !item) {
      if (boardsId !== undefined && this.store.pairs.has(deal.id)) {
        return {
          kind: "hold",
          reason: `The project board item for "${deal.title}" has disappeared`,
        };
      }
      if (deal.archived) return DONE;
      return yield* this.createOnBoards(work, deal);
    }
    if (item && !deal) {
      if (crmId !== undefined && this.store.pairs.has(crmId)) {
        return { kind: "hold", reason: `The CRM deal for "${item.name}" has disappeared` };
      }
      if (item.archived) return DONE;
      return yield* this.createInCrm(work, item);
    }
    if (!deal || !item) return DONE;
    return yield* this.syncPair(work, deal, item);
  }

  private linkFound(crmId: string, boardsId: string): void {
    this.store.link(crmId, boardsId, {}, { crm: NEVER_SEEN, boards: NEVER_SEEN });
    this.store.pendingCreates.delete(`crm:${crmId}`);
    this.store.pendingCreates.delete(`boards:${boardsId}`);
  }

  // ---------- Creating ----------

  /** Checks for a create whose answer was lost. Undefined: go ahead and create. */
  private *checkPending(
    key: string,
    target: AppName,
    sourceId: string,
  ): Op<Result<CrmDeal | BoardItem | undefined>> {
    if (!this.sg.idempotentCreate) return ok(undefined);
    const pending = this.store.pendingCreates.get(key);
    if (pending) {
      const found = yield* this.search(target, sourceId);
      if (!found.ok) return found;
      const live = found.value.filter((r) => !r.archived).sort((a, b) => a.createdAt - b.createdAt);
      if (live[0]) return ok(live[0]);
      const at = yield* now();
      const settled = pending.startedAt + this.config.searchSettleMs;
      if (at < settled) {
        return fail({
          kind: "again",
          reason: `Making sure ${APP_LABEL[target]} didn't already save it before trying again`,
          at: settled,
        });
      }
    }
    this.store.pendingCreates.set(key, { target, startedAt: yield* now() });
    return ok(undefined);
  }

  private *createOnBoards(work: WorkItem, deal: CrmDeal): Op<Outcome> {
    const values = fromCrm(deal, this.m);
    const key = `crm:${deal.id}`;
    const pending = yield* this.checkPending(key, "boards", deal.id);
    if (!pending.ok) return pending.outcome;
    if (pending.value) {
      const item = pending.value as BoardItem;
      this.linkFound(deal.id, item.id);
      this.stats.foundExisting++;
      yield* this.say(
        "found-existing",
        "good",
        `The project board had already saved "${deal.title}", but its reply was lost. Linked it instead of adding it twice.`,
        { crmId: deal.id, boardsId: item.id },
      );
      return yield* this.syncPair(work, deal, item);
    }

    const input = toBoardsInput(values, this.m);
    input.columns = { ...input.columns, crm_id: deal.id };
    const r = yield* this.send("boards", {
      method: "POST",
      path: "/items",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!r.ok) return r.outcome;
    if (r.value.status !== 201) return unexpected("boards", r.value);
    const item = parseBody<BoardItem>(r.value);
    this.store.link(deal.id, item.id, values, { crm: seenOf(deal), boards: seenOf(item) });
    this.store.pendingCreates.delete(key);
    this.stats.creates++;
    yield* this.say("created", "good", `Added "${deal.title}" to the project board`, {
      crmId: deal.id,
      boardsId: item.id,
      detail: `POST /items -> 201 ${item.id}`,
    });
    return DONE;
  }

  private *createInCrm(work: WorkItem, item: BoardItem): Op<Outcome> {
    const values = fromBoards(item, this.m);
    const key = `boards:${item.id}`;
    const pending = yield* this.checkPending(key, "crm", item.id);
    if (!pending.ok) return pending.outcome;
    if (pending.value) {
      const deal = pending.value as CrmDeal;
      this.linkFound(deal.id, item.id);
      this.stats.foundExisting++;
      yield* this.say(
        "found-existing",
        "good",
        `The CRM had already saved "${item.name}", but its reply was lost. Linked it instead of adding it twice.`,
        { crmId: deal.id, boardsId: item.id },
      );
      return yield* this.syncPair(work, deal, item);
    }

    const r = yield* this.send("crm", {
      method: "POST",
      path: "/deals",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...toCrmInput(values, this.m), boardsItemId: item.id }),
    });
    if (!r.ok) return r.outcome;
    if (r.value.status !== 201) return unexpected("crm", r.value);
    const deal = parseBody<CrmDeal>(r.value);
    this.store.link(deal.id, item.id, values, { crm: seenOf(deal), boards: seenOf(item) });
    this.store.pendingCreates.delete(key);
    this.stats.creates++;
    yield* this.say("created", "good", `Added "${item.name}" to the CRM`, {
      crmId: deal.id,
      boardsId: item.id,
      detail: `POST /deals -> 201 ${deal.id}`,
    });
    // The board item gets the deal's id, so it is recognised later.
    return yield* this.syncPair(work, deal, item, true);
  }

  // ---------- Keeping a pair in step ----------

  private *syncPair(work: WorkItem, deal: CrmDeal, item: BoardItem, quiet = false): Op<Outcome> {
    const pair =
      this.store.pairs.get(deal.id) ??
      this.store.link(deal.id, item.id, {}, { crm: NEVER_SEEN, boards: NEVER_SEEN });

    // Deleting a deal in the CRM archives its item. Deletes only flow that way.
    if (deal.archived) {
      if (!item.archived) {
        const r = yield* this.send("boards", {
          method: "POST",
          path: `/items/${item.id}/archive`,
        });
        if (!r.ok) return r.outcome;
        if (r.value.status !== 200 && r.value.status !== 404) return unexpected("boards", r.value);
        yield* this.say(
          "archived",
          "good",
          `"${deal.title}" was deleted in the CRM, so it was archived on the project board`,
          { crmId: deal.id, boardsId: item.id },
        );
      }
      this.store.unlink(deal.id);
      this.store.tombstones.add(deal.id);
      return DONE;
    }
    if (item.archived) {
      return {
        kind: "hold",
        reason: `"${item.name}" was archived on the project board but is still open in the CRM`,
      };
    }

    if (item.columns.crm_id !== deal.id) {
      const w = yield* this.patch("boards", item, { columns: { crm_id: deal.id } });
      if (!w.ok) return w.outcome;
      item = w.value;
    }

    const a = fromCrm(deal, this.m);
    const b = fromBoards(item, this.m);
    const toCrm: Partial<Deal> = {};
    const toBoards: Partial<Deal> = {};
    const set = (target: Partial<Deal>, f: Field, value: Deal[Field]) => {
      (target as Record<Field, unknown>)[f] = value;
    };

    if (!this.sg.echoSuppression) {
      // With no memory of what was agreed, a change is pushed across whole, every time.
      const fromBoardsSide = work.origin === "boards";
      for (const f of FIELDS)
        set(fromBoardsSide ? toCrm : toBoards, f, fromBoardsSide ? b[f] : a[f]);
    } else {
      for (const f of FIELDS) if (a[f] === b[f]) set(pair.base, f, a[f]);
      if (!this.sg.fieldMerge) {
        // The record saved last overwrites the other one whole.
        const crmNewer = deal.updatedAt >= item.updatedAt;
        for (const f of FIELDS) {
          if (a[f] !== b[f]) set(crmNewer ? toBoards : toCrm, f, crmNewer ? a[f] : b[f]);
        }
      } else {
        for (const f of FIELDS) {
          if (a[f] === b[f]) continue;
          // Changed since the last sync: a different value, or a newer edit (even one that put
          // the old value back).
          const base = pair.base[f];
          const tc = fieldTime("crm", deal, f);
          const tb = fieldTime("boards", item, f);
          const crmChanged = base === undefined || a[f] !== base || tc > pair.seen.crm.at;
          const boardsChanged = base === undefined || b[f] !== base || tb > pair.seen.boards.at;
          let winner: AppName;
          if (crmChanged && !boardsChanged) winner = "crm";
          else if (boardsChanged && !crmChanged) winner = "boards";
          else {
            winner = tc >= tb ? "crm" : "boards";
            if (base !== undefined) {
              this.stats.conflicts++;
              const value = winner === "crm" ? a[f] : b[f];
              yield* this.say(
                "conflict",
                "warn",
                `Two people changed the ${FIELD_LABEL[f]} of "${deal.title}". Kept the later edit: ${describeValue(f, value, this.m)}, made in ${APP_LABEL[winner]}.`,
                {
                  crmId: deal.id,
                  boardsId: item.id,
                  detail: `CRM ${describeValue(f, a[f], this.m)} at ${tc}; boards ${describeValue(f, b[f], this.m)} at ${tb}`,
                },
              );
            }
          }
          if (winner === "crm") set(toBoards, f, a[f]);
          else set(toCrm, f, b[f]);
        }
      }
    }

    const boardsFields = Object.keys(toBoards) as Field[];
    const crmFields = Object.keys(toCrm) as Field[];
    if (boardsFields.length === 0 && crmFields.length === 0) {
      // The record that triggered this is still at the version the sync's own write left it at.
      const echo =
        work.origin !== "check" &&
        (work.origin === "crm" ? deal : item).version === pair.seen[work.origin].version;
      pair.base = { ...a };
      pair.seen = { crm: seenOf(deal), boards: seenOf(item) };
      if (work.origin !== "check" && !quiet) {
        yield* this.say(
          "nothing-to-do",
          "info",
          echo
            ? `Checked "${deal.title}" again after the copy: both apps match.`
            : `Checked "${deal.title}": both apps already match.`,
          { crmId: deal.id, boardsId: item.id },
        );
      }
      return DONE;
    }

    if (boardsFields.length > 0) {
      const w = yield* this.patch("boards", item, toBoardsInput(toBoards, this.m));
      if (!w.ok) return w.outcome;
      item = w.value;
      for (const f of boardsFields) set(pair.base, f, toBoards[f] as Deal[Field]);
      pair.seen.boards = seenOf(item);
      this.stats.writes++;
      yield* this.say(
        "copied",
        "good",
        this.copiedText(deal.title, boardsFields, toBoards, "crm"),
        {
          crmId: deal.id,
          boardsId: item.id,
          detail: `PATCH /items/${item.id}${this.sg.conditionalWrites ? ` If-Match: ${item.version - 1}` : ""}`,
        },
      );
    }
    if (crmFields.length > 0) {
      const w = yield* this.patch("crm", deal, toCrmInput(toCrm, this.m));
      if (!w.ok) return w.outcome;
      deal = w.value;
      for (const f of crmFields) set(pair.base, f, toCrm[f] as Deal[Field]);
      pair.seen.crm = seenOf(deal);
      this.stats.writes++;
      yield* this.say("copied", "good", this.copiedText(deal.title, crmFields, toCrm, "boards"), {
        crmId: deal.id,
        boardsId: item.id,
        detail: `PATCH /deals/${deal.id}${this.sg.conditionalWrites ? ` If-Match: ${deal.version - 1}` : ""}`,
      });
    }
    pair.seen = { crm: seenOf(deal), boards: seenOf(item) };
    return DONE;
  }

  private copiedText(title: string, fields: Field[], values: Partial<Deal>, from: AppName): string {
    const what =
      fields.length === 1 && fields[0]
        ? `${FIELD_LABEL[fields[0]]} (${describeValue(fields[0], values[fields[0]] as Deal[Field], this.m)})`
        : listFields(fields);
    return `Copied the ${what} of "${title}" from ${APP_LABEL[from]} to ${APP_LABEL[otherApp(from)]}`;
  }

  /** Without fresh reads: copy what each webhook says, in the order they arrived. */
  private *applyHints(work: WorkItem, pair: Pair, hints: Hint[]): Op<Outcome> {
    for (let i = 0; i < hints.length; i++) {
      const hint = hints[i]!;
      const target = otherApp(hint.app);
      const changes: Partial<Deal> = {};
      for (const f of FIELDS) {
        const value = hint.changes?.[f];
        if (value === undefined) continue;
        if (this.sg.echoSuppression && pair.base[f] === value) continue;
        (changes as Record<Field, unknown>)[f] = value;
      }
      const fields = Object.keys(changes) as Field[];
      if (fields.length === 0) continue;
      const id = target === "crm" ? pair.crmId : pair.boardsId;
      const r = yield* this.send(target, {
        method: "PATCH",
        path: pathOf(target, id),
        headers: { "content-type": "application/json" },
        body: JSON.stringify(toAppInput(target, changes, this.m)),
      });
      if (!r.ok || (r.value.status !== 200 && r.value.status !== 412)) {
        work.hints.unshift(...hints.slice(i));
        return r.ok ? unexpected(target, r.value) : r.outcome;
      }
      for (const f of fields) (pair.base as Record<Field, unknown>)[f] = changes[f];
      this.stats.writes++;
      yield* this.say(
        "copied",
        "good",
        `Copied the ${listFields(fields)} of ${target === "crm" ? `deal ${pair.crmId}` : `item ${pair.boardsId}`} to ${APP_LABEL[target]}, as the notice said`,
        { crmId: pair.crmId, boardsId: pair.boardsId },
      );
    }
    return DONE;
  }

  // ---------- Catch-up ----------

  /** Every few minutes: anything changed since the last look that the sync hasn't seen. */
  *sweep(): Op<number> {
    if (!this.sg.catchUp) return 0;
    this.stats.sweeps++;
    let queued = 0;
    const at = yield* now();
    for (const app of ["crm", "boards"] as const) {
      const since = Math.max(0, this.store.watermarks[app] - this.config.sweepOverlapMs);
      const r = yield* this.list(app, since);
      if (!r.ok) {
        yield* this.say(
          "catch-up",
          "warn",
          `The 10-minute check couldn't reach ${APP_LABEL[app]}. It will try again next time.`,
        );
        return queued;
      }
      let newest = this.store.watermarks[app];
      for (const record of r.value) {
        newest = Math.max(newest, record.updatedAt);
        if (this.missed(app, record)) {
          this.enqueue(app, record.id, "catch-up", at, "check");
          queued++;
        }
      }
      this.store.watermarks[app] = newest;
    }
    if (queued > 0) {
      yield* this.say(
        "catch-up",
        "warn",
        `The 10-minute check found ${queued} change${queued === 1 ? "" : "s"} nobody reported. Copying ${queued === 1 ? "it" : "them"} now.`,
      );
    }
    return queued;
  }

  private missed(app: AppName, record: CrmDeal | BoardItem): boolean {
    if (app === "crm" && this.store.tombstones.has(record.id)) return false;
    const pair = this.store.pairFor(app, record.id);
    if (!pair) return !record.archived && !this.store.held.has(`${app}:${record.id}`);
    return record.version > pair.seen[app].version;
  }

  /** Each night: compare everything, queue whatever differs, report duplicates for a person. */
  *reconcile(): Op<ReconcileReport> {
    const report: ReconcileReport = { ran: false, compared: 0, queued: 0, duplicates: [] };
    if (!this.sg.catchUp) return report;
    this.stats.checks++;
    const deals = yield* this.list("crm", 0);
    const items = yield* this.list("boards", 0);
    if (!deals.ok || !items.ok) {
      yield* this.say(
        "check",
        "warn",
        "The nightly check couldn't reach both apps. It will run again.",
      );
      return report;
    }
    report.ran = true;
    const at = yield* now();
    const deal = new Map(deals.value.map((d) => [d.id, d as CrmDeal]));
    const item = new Map(items.value.map((i) => [i.id, i as BoardItem]));
    const byDeal = new Map<string, BoardItem[]>();
    for (const i of item.values()) {
      if (i.archived || !i.columns.crm_id) continue;
      byDeal.set(i.columns.crm_id, [...(byDeal.get(i.columns.crm_id) ?? []), i]);
    }
    const queue = (app: AppName, id: string) => {
      if (this.store.held.has(`${app}:${id}`)) return;
      this.enqueue(app, id, "nightly check", at, "check");
      report.queued++;
    };

    for (const d of deal.values()) {
      if (this.store.tombstones.has(d.id)) continue;
      const pair = this.store.pairs.get(d.id);
      if (d.archived) {
        if (pair && item.get(pair.boardsId)?.archived === false) queue("crm", d.id);
        continue;
      }
      report.compared++;
      const items = byDeal.get(d.id) ?? [];
      if (items.length > 1)
        report.duplicates.push({ crmId: d.id, boardsIds: items.map((i) => i.id) });
      const linked = pair ? item.get(pair.boardsId) : undefined;
      if (!pair || !linked || linked.archived) {
        queue("crm", d.id);
        continue;
      }
      try {
        if (!sameDeal(fromCrm(d, this.m), fromBoards(linked, this.m))) queue("crm", d.id);
      } catch (error) {
        if (!(error instanceof MappingError)) throw error;
        queue("crm", d.id);
      }
    }
    for (const i of item.values()) {
      if (!i.archived && !this.store.crmIdByBoards.has(i.id)) queue("boards", i.id);
    }
    for (const app of ["crm", "boards"] as const) {
      const records = app === "crm" ? deals.value : items.value;
      for (const r of records) {
        this.store.watermarks[app] = Math.max(this.store.watermarks[app], r.updatedAt);
      }
    }

    const dup = report.duplicates.length;
    yield* this.say(
      "check",
      report.queued === 0 && dup === 0 ? "good" : "warn",
      `Nightly check: compared ${report.compared} deals. ${report.queued === 0 ? "Everything matched." : `${report.queued} needed syncing.`}${dup > 0 ? ` ${dup} deal${dup === 1 ? " has" : "s have"} two items on the project board, for a person to merge.` : ""}`,
    );
    return report;
  }

  // ---------- Talking to the apps ----------

  private *send(app: AppName, request: HttpRequest): Op<Result<HttpResponse>> {
    const name = APP_LABEL[app];
    const what = `${request.method} ${request.path}`;
    if (this.sg.backoff) {
      const at = yield* now();
      if (at < this.pausedUntil[app]) {
        return fail({
          kind: "again",
          reason: `${capitalise(name)} asked Bothways to wait`,
          at: this.pausedUntil[app],
        });
      }
    }
    this.stats.requests[app]++;
    const result = yield* call(app, request);
    if (result.kind === "timeout") {
      this.stats.noAnswer++;
      return fail({
        kind: "retry",
        reason: `No reply from ${name}`,
        detail: `${what}: timed out`,
      });
    }
    if (result.kind === "unreachable") {
      this.stats.noAnswer++;
      return fail({
        kind: "retry",
        reason: `Couldn't reach ${name}`,
        detail: `${what}: connection refused`,
      });
    }
    const response = result.response;
    if (response.status === 429) {
      this.stats.rateLimited++;
      const seconds = Number(response.headers?.["retry-after"]);
      if (this.sg.backoff && Number.isFinite(seconds)) {
        // One busy answer pauses every job talking to that app, not just this one.
        const until = (yield* now()) + seconds * 1000;
        if (until > this.pausedUntil[app]) {
          this.pausedUntil[app] = until;
          yield* this.say(
            "waiting",
            "warn",
            `${capitalise(name)} said it's busy. Pausing everything sent to it for ${seconds} s, as asked.`,
            {
              app,
              detail: `${what}: 429 Too Many Requests, Retry-After: ${seconds}`,
            },
          );
        }
      }
      return fail({
        kind: "retry",
        reason: `${capitalise(name)} said it's busy`,
        detail: `${what}: 429 Too Many Requests${Number.isFinite(seconds) ? `, Retry-After: ${seconds}` : ""}`,
        ...(Number.isFinite(seconds) ? { retryAfterMs: seconds * 1000 } : {}),
      });
    }
    if (response.status >= 500) {
      this.stats.serverErrors++;
      return fail({
        kind: "retry",
        reason: `${capitalise(name)} had a problem`,
        detail: `${what}: ${response.status}`,
      });
    }
    return ok(response);
  }

  private *read<T>(app: AppName, id: string): Op<Result<T | null>> {
    const r = yield* this.send(app, { method: "GET", path: pathOf(app, id) });
    if (!r.ok) return r;
    if (r.value.status === 404) return ok(null);
    if (r.value.status !== 200) return fail(unexpected(app, r.value));
    return ok(parseBody<T>(r.value));
  }

  private *patch<T extends CrmDeal | BoardItem>(
    app: AppName,
    record: T,
    input: object,
  ): Op<Result<T>> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.sg.conditionalWrites) headers["if-match"] = String(record.version);
    const r = yield* this.send(app, {
      method: "PATCH",
      path: pathOf(app, record.id),
      headers,
      body: JSON.stringify(input),
    });
    if (!r.ok) return r;
    if (r.value.status === 412) {
      this.stats.changedMeanwhile++;
      yield* this.say(
        "changed-meanwhile",
        "info",
        `Someone edited it in ${APP_LABEL[app]} while Bothways was copying. Reading it again so their edit isn't lost.`,
        { app, ...(app === "crm" ? { crmId: record.id } : { boardsId: record.id }) },
      );
      return fail({ kind: "again", reason: "changed meanwhile", at: undefined });
    }
    if (r.value.status === 404) return fail({ kind: "again", reason: "record missing" });
    if (r.value.status !== 200) return fail(unexpected(app, r.value));
    return ok(parseBody<T>(r.value));
  }

  private *search(app: AppName, otherId: string): Op<Result<(CrmDeal | BoardItem)[]>> {
    const r = yield* this.send(
      app,
      app === "boards"
        ? { method: "GET", path: "/items/search", query: { crm_id: otherId } }
        : { method: "GET", path: "/deals/search", query: { boardsItemId: otherId } },
    );
    if (!r.ok) return r;
    if (r.value.status !== 200) return fail(unexpected(app, r.value));
    return ok(parseBody<Page<CrmDeal | BoardItem>>(r.value).results);
  }

  private *list(app: AppName, since: number): Op<Result<(CrmDeal | BoardItem)[]>> {
    const out: (CrmDeal | BoardItem)[] = [];
    let after: string | null = null;
    let waits = 0;
    do {
      const query: Record<string, string> = {
        updatedSince: String(since),
        limit: String(this.config.pageSize),
      };
      if (after) query.after = after;
      const r = yield* this.send(app, {
        method: "GET",
        path: app === "crm" ? "/deals" : "/items",
        query,
      });
      // A busy app: wait as asked and read the same page again.
      if (!r.ok && this.sg.backoff && waits < 5) {
        const o = r.outcome;
        const wait =
          o.kind === "again" && o.at !== undefined
            ? o.at - (yield* now())
            : o.kind === "retry" && o.retryAfterMs !== undefined
              ? o.retryAfterMs
              : undefined;
        if (wait !== undefined) {
          waits++;
          yield* sleep(wait + 100);
          continue;
        }
      }
      if (!r.ok) return r;
      if (r.value.status !== 200) return fail(unexpected(app, r.value));
      const page = parseBody<Page<CrmDeal | BoardItem>>(r.value);
      out.push(...page.results);
      after = page.next;
    } while (after);
    return ok(out);
  }
}

/** What each kind of notice means, in plain words. */
const NOTICE: Record<string, string> = {
  "deal.created": "a deal was added",
  "deal.updated": "a deal changed",
  "deal.deleted": "a deal was deleted",
  "item.created": "an item was added",
  "item.updated": "an item changed",
  "item.archived": "an item was archived",
};

/** Why a record waits for a person when one app holds a value the other can't take. */
function mappingReason(error: MappingError): string {
  const value = `"${error.value}"`;
  if (error.field === "stage") {
    return error.app === "boards"
      ? `The project board's status ${value} doesn't match any CRM stage`
      : `The CRM's stage ${value} doesn't match any status on the project board`;
  }
  if (error.field === "owner") return `${value} isn't set up as a person in both apps`;
  if (error.field === "amount") return `The amount ${value} isn't a number`;
  return `${capitalise(APP_LABEL[error.app])} has ${FIELD_LABEL[error.field]} ${value}, which the other app can't take`;
}

function busy(): Outcome {
  return { kind: "again", reason: "Another change to this deal is in progress" };
}

function unexpected(app: AppName, response: HttpResponse): Outcome {
  let message = "";
  try {
    message = parseBody<{ message?: string }>(response)?.message ?? "";
  } catch {
    message = response.body ?? "";
  }
  const name = APP_LABEL[app];
  if (response.status === 401 || response.status === 403) {
    return {
      kind: "hold",
      reason: `${capitalise(name)} refused access: its login needs renewing`,
      detail: message,
    };
  }
  if (response.status === 400 || response.status === 422) {
    return {
      kind: "hold",
      reason: `${capitalise(name)} refused the change: ${message}`,
      detail: `${response.status}`,
    };
  }
  return {
    kind: "retry",
    reason: `${capitalise(name)} had a problem (${response.status})`,
    detail: message,
  };
}
