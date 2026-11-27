import {
  type AppName,
  type AuditEvent,
  allSafeguards,
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_MAPPING,
  type Deal,
  type EngineConfig,
  FIELDS,
  type Field,
  formatAmount,
  fromBoards,
  fromCrm,
  type HttpRequest,
  type HttpResponse,
  type HttpResult,
  json,
  type Mapping,
  type Safeguards,
  type Stage,
  SyncEngine,
  seenOf,
  signWebhook,
  toBoardsInput,
  toCrmInput,
} from "@bothways/engine";
import { BoardsApp, CrmApp, FORGED_AMOUNT, type Limits } from "./apps.js";
import { randomDeal } from "./data.js";
import { Rng } from "./rng.js";
import { EngineRunner } from "./runner.js";
import { Scheduler } from "./scheduler.js";

/** Monday 30 November 2026, 09:00 in Kuala Lumpur. */
export const START = Date.UTC(2026, 10, 30, 1, 0, 0);

export const CRM_LIMITS: Limits = {
  capacity: 20,
  perSecond: 10,
  blockAfter: 10,
  blockMs: 5 * 60_000,
};
export const BOARDS_LIMITS: Limits = {
  capacity: 10,
  perSecond: 5,
  blockAfter: 10,
  blockMs: 5 * 60_000,
};

/** When an app retries a webhook the sync didn't accept, as real providers do. */
const WEBHOOK_RETRIES = [10_000, 30_000, 120_000, 600_000, 1_800_000];

export interface Faults {
  /** Chance a request from the sync never reaches the app. */
  requestLoss: number;
  /** Chance the app does the work but its answer is lost. */
  responseLoss: number;
  webhookDuplicate: number;
  webhookDrop: number;
  /** Extra random delay for each webhook, so later ones can overtake earlier ones. */
  webhookDelayMs: number;
  /** The app answers 503 until then. */
  outageUntil: Record<AppName, number>;
  /** Demo and test hook: lose the answer to a particular request. */
  loseAnswer: ((app: AppName, request: HttpRequest) => boolean) | null;
  /** Demo and test hook: hold a particular webhook back this many ms. */
  holdWebhook: ((app: AppName, type: string, recordId: string) => number) | null;
}

export function noFaults(): Faults {
  return {
    requestLoss: 0,
    responseLoss: 0,
    webhookDuplicate: 0,
    webhookDrop: 0,
    webhookDelayMs: 0,
    outageUntil: { crm: 0, boards: 0 },
    loseAnswer: null,
    holdWebhook: null,
  };
}

/** Traffic on the wire, for the demo to draw. `n` counts every entry ever made. */
export type Wire = WireEntry & { n: number };

export type WireEntry =
  | {
      kind: "request";
      id: number;
      app: AppName;
      method: string;
      path: string;
      /** The deal or item it concerns, when there is one. */
      recordId: string | null;
      at: number;
      arrives: number;
      lost: boolean;
    }
  | {
      kind: "response";
      id: number;
      app: AppName;
      recordId: string | null;
      status: number | "lost";
      at: number;
      arrives: number;
    }
  | {
      kind: "webhook";
      id: number;
      app: AppName;
      type: string;
      recordId: string;
      at: number;
      arrives: number;
      copy: number;
      forged: boolean;
    }
  | { kind: "webhook-dropped"; app: AppName; type: string; recordId: string; at: number }
  | {
      kind: "webhook-result";
      id: number;
      app: AppName;
      status: number | "unreachable";
      at: number;
    };

/** A person's edit, recorded so the checks know which value should win. */
export interface HumanEdit {
  seq: number;
  at: number;
  app: AppName;
  recordId: string;
  field: Field;
  value: Deal[Field];
}

export interface WorldOptions {
  seed: string | number;
  safeguards?: Safeguards;
  start?: number;
  /** Deals already in step when the world starts. */
  deals?: number;
  engine?: Partial<Omit<EngineConfig, "safeguards" | "secrets" | "mapping">>;
  /** Keep traffic and audit history for the demo (off in bulk runs). */
  record?: boolean;
  historyLimit?: number;
}

/** The deal or item a request is about: from its path, or for a create, the link it carries. */
function recordOf(app: AppName, request: HttpRequest, response?: HttpResponse): string | null {
  const m = /^\/(?:deals|items)\/([^/]+)/.exec(request.path);
  if (m && m[1] !== "search") return m[1]!;
  if (request.method !== "POST") return null;
  try {
    if (response?.status === 201)
      return (JSON.parse(response.body ?? "{}") as { id?: string }).id ?? null;
    const body = JSON.parse(request.body ?? "{}") as {
      boardsItemId?: string;
      columns?: { crm_id?: string };
    };
    return (app === "boards" ? body.columns?.crm_id : body.boardsItemId) ?? null;
  } catch {
    return null;
  }
}

/** Two apps, the network between them and the sync, on one virtual clock. */
export class World {
  readonly sched: Scheduler;
  readonly rng: Rng;
  private readonly net: Rng;
  readonly mapping: Mapping;
  readonly secrets: Record<AppName, string>;
  readonly crm: CrmApp;
  readonly boards: BoardsApp;
  readonly engine: SyncEngine;
  readonly runner: EngineRunner;
  readonly faults: Faults = noFaults();
  readonly edits: HumanEdit[] = [];
  readonly deletedDeals = new Set<string>();
  readonly audit: (AuditEvent & { n: number })[] = [];
  readonly wire: Wire[] = [];
  private wireN = 0;
  private auditN = 0;
  /** Webhooks scheduled for delivery, retries included. */
  pendingWebhooks = 0;
  forgedSent = 0;
  /** When a crashed sync restarts by itself, if it will. */
  downUntil: number | null = null;
  private wireSeq = 1;
  private editSeq = 1;
  private quiet = false;
  private readonly record: boolean;
  private readonly historyLimit: number;

  constructor(options: WorldOptions) {
    const start = options.start ?? START;
    this.record = options.record ?? false;
    this.historyLimit = options.historyLimit ?? 400;
    this.sched = new Scheduler(start);
    this.rng = new Rng(options.seed);
    this.net = this.rng.fork("network");
    this.mapping = structuredClone(DEFAULT_MAPPING);
    this.secrets = { crm: `whsec_crm_${options.seed}`, boards: `whsec_boards_${options.seed}` };
    this.crm = new CrmApp({
      now: start,
      limits: CRM_LIMITS,
      searchLagMs: 5_000,
      users: this.mapping.people.map((p) => p.crmUserId),
      stages: Object.values(this.mapping.crmStage),
    });
    this.boards = new BoardsApp({
      now: start,
      limits: BOARDS_LIMITS,
      searchLagMs: 8_000,
      labels: Object.values(this.mapping.boardsLabel),
      members: this.mapping.people.map((p) => p.boardsName),
    });
    this.engine = new SyncEngine(
      {
        ...DEFAULT_ENGINE_CONFIG,
        ...options.engine,
        safeguards: { ...(options.safeguards ?? allSafeguards()) },
        secrets: this.secrets,
        mapping: this.mapping,
      },
      (event) => this.keep(this.audit, { ...event, n: ++this.auditN }),
    );
    this.runner = new EngineRunner(
      this.sched,
      this.rng.fork("engine"),
      this.engine,
      (app, r, t, d) => this.transport(app, r, t, d),
    );
    this.crm.emit = (e) => this.dispatch("crm", JSON.stringify(e), e.type, e.dealId);
    this.boards.emit = (e) => this.dispatch("boards", JSON.stringify(e), e.type, e.itemId);

    this.seedDeals(options.deals ?? 8);
    this.runner.start();
  }

  get now(): number {
    return this.sched.now;
  }

  private keep<T>(list: T[], entry: T): void {
    if (!this.record) return;
    list.push(entry);
    if (list.length > this.historyLimit) list.splice(0, list.length - this.historyLimit);
  }

  private note(entry: WireEntry): void {
    if (this.record) this.keep(this.wire, { ...entry, n: ++this.wireN });
  }

  /** Deals that were synced before the story starts: in both apps, linked, nothing pending. */
  private seedDeals(count: number): void {
    const rng = this.rng.fork("seed");
    this.quiet = true;
    for (let i = 0; i < count; i++) {
      const values = randomDeal(rng, this.now, this.mapping);
      const deal = this.crm.create(toCrmInput(values, this.mapping), this.now, "person");
      const input = toBoardsInput(values, this.mapping);
      input.columns = { ...input.columns, crm_id: deal.id };
      const item = this.boards.create(input, this.now, "person");
      this.engine.store.link(deal.id, item.id, values, { crm: seenOf(deal), boards: seenOf(item) });
    }
    this.engine.store.watermarks.crm = this.now;
    this.engine.store.watermarks.boards = this.now;
    this.quiet = false;
  }

  // ---------- The network ----------

  private latency(): number {
    return Math.round(this.net.between(30, 160));
  }

  private transport(
    app: AppName,
    request: HttpRequest,
    timeoutMs: number,
    done: (result: HttpResult) => void,
  ): void {
    const id = this.wireSeq++;
    let settled = false;
    const finish = (result: HttpResult) => {
      if (settled) return;
      settled = true;
      timeout.cancel();
      done(result);
    };
    const timeout = this.sched.after(timeoutMs, () => finish({ kind: "timeout" }));
    const out = this.latency();
    const lost = this.net.chance(this.faults.requestLoss);
    const recordId = this.record ? recordOf(app, request) : null;
    this.note({
      kind: "request",
      id,
      app,
      method: request.method,
      path: request.path,
      recordId,
      at: this.now,
      arrives: this.now + out,
      lost,
    });
    if (lost) return;
    this.sched.after(out, () => {
      const response: HttpResponse =
        this.now < this.faults.outageUntil[app]
          ? json(503, { error: "unavailable", message: "Service unavailable" })
          : (app === "crm" ? this.crm : this.boards).handle(request, this.now);
      const back = this.latency();
      const lostReply =
        this.net.chance(this.faults.responseLoss) ||
        (this.faults.loseAnswer?.(app, request) ?? false);
      this.note({
        kind: "response",
        id,
        app,
        recordId: recordId ?? (this.record ? recordOf(app, request, response) : null),
        status: lostReply ? "lost" : response.status,
        at: this.now,
        arrives: this.now + back,
      });
      if (lostReply) return;
      this.sched.after(back, () => finish({ kind: "response", response }));
    });
  }

  private dispatch(app: AppName, body: string, type: string, recordId: string): void {
    if (this.quiet) return;
    if (this.net.chance(this.faults.webhookDrop)) {
      this.note({ kind: "webhook-dropped", app, type, recordId, at: this.now });
      return;
    }
    const copies = this.net.chance(this.faults.webhookDuplicate) ? 2 : 1;
    for (let copy = 0; copy < copies; copy++)
      this.deliver(app, body, type, recordId, 0, copy, null);
  }

  private deliver(
    app: AppName,
    body: string,
    type: string,
    recordId: string,
    attempt: number,
    copy: number,
    forgedHeader: string | null,
  ): void {
    const sentAt = this.now;
    const extra =
      this.faults.webhookDelayMs > 0 ? this.net.between(0, this.faults.webhookDelayMs) : 0;
    const later =
      copy > 0
        ? this.net.between(200, 5_000)
        : attempt === 0
          ? (this.faults.holdWebhook?.(app, type, recordId) ?? 0)
          : 0;
    const delay = Math.round(this.latency() + extra + later);
    const id = this.wireSeq++;
    this.pendingWebhooks++;
    this.note({
      kind: "webhook",
      id,
      app,
      type,
      recordId,
      at: sentAt,
      arrives: sentAt + delay,
      copy,
      forged: forgedHeader !== null,
    });
    this.sched.after(delay, () => {
      this.pendingWebhooks--;
      const response = this.runner.receive(app, {
        method: "POST",
        path: `/webhooks/${app}`,
        headers: {
          "content-type": "application/json",
          "x-signature": forgedHeader ?? signWebhook(this.secrets[app], sentAt, body),
        },
        body,
      });
      this.note({
        kind: "webhook-result",
        id,
        app,
        status: response ? response.status : "unreachable",
        at: this.now,
      });
      if (forgedHeader !== null) return;
      if ((!response || response.status >= 500) && attempt < WEBHOOK_RETRIES.length) {
        this.pendingWebhooks++;
        this.sched.after(WEBHOOK_RETRIES[attempt]!, () => {
          this.pendingWebhooks--;
          this.deliver(app, body, type, recordId, attempt + 1, 0, null);
        });
      }
    });
  }

  // ---------- People ----------

  /** Logs the fields a person actually changed. Saving a field unchanged isn't an edit. */
  private logEdits(app: AppName, recordId: string, values: Partial<Deal>, before?: Deal): void {
    for (const field of FIELDS) {
      const value = values[field];
      if (value === undefined || (before && before[field] === value)) continue;
      this.edits.push({ seq: this.editSeq++, at: this.now, app, recordId, field, value });
    }
  }

  private current(app: AppName, id: string): Deal | undefined {
    try {
      if (app === "crm") {
        const deal = this.crm.deals.get(id);
        return deal ? fromCrm(deal, this.mapping) : undefined;
      }
      const item = this.boards.items.get(id);
      return item ? fromBoards(item, this.mapping) : undefined;
    } catch {
      return undefined;
    }
  }

  editInCrm(dealId: string, values: Partial<Deal>): void {
    const before = this.current("crm", dealId);
    this.crm.save(dealId, toCrmInput(values, this.mapping), this.now, "person");
    this.logEdits("crm", dealId, values, before);
  }

  editOnBoards(itemId: string, values: Partial<Deal>): void {
    const before = this.current("boards", itemId);
    this.boards.save(itemId, toBoardsInput(values, this.mapping), this.now, "person");
    this.logEdits("boards", itemId, values, before);
  }

  createInCrm(values: Deal): string {
    const deal = this.crm.create(toCrmInput(values, this.mapping), this.now, "person");
    this.logEdits("crm", deal.id, values);
    return deal.id;
  }

  createOnBoards(values: Deal): string {
    const item = this.boards.create(toBoardsInput(values, this.mapping), this.now, "person");
    this.logEdits("boards", item.id, values);
    return item.id;
  }

  deleteInCrm(dealId: string): void {
    this.crm.archive(dealId, this.now, "person");
    this.deletedDeals.add(dealId);
  }

  // ---------- Trouble ----------

  outage(app: AppName, ms: number): void {
    this.faults.outageUntil[app] = Math.max(this.faults.outageUntil[app], this.now + ms);
  }

  busy(app: AppName, ms: number): void {
    const limiter = (app === "crm" ? this.crm : this.boards).limiter;
    limiter.busyUntil = Math.max(limiter.busyUntil, this.now + ms);
  }

  crash(downMs?: number): void {
    this.runner.crash();
    if (downMs === undefined) return;
    this.downUntil = this.now + downMs;
    this.sched.after(downMs, () => this.restart());
  }

  restart(): void {
    this.downUntil = null;
    this.runner.restart();
  }

  /** Someone who doesn't know the secret sends a webhook setting a deal's amount to RM 13. */
  forge(app: AppName, recordId: string): void {
    this.forgedSent++;
    const eventId = `forged-${this.forgedSent}`;
    const event =
      app === "crm"
        ? {
            eventId,
            type: "deal.updated",
            dealId: recordId,
            occurredAt: this.now,
            changes: { value: { amount: FORGED_AMOUNT, currency: this.mapping.currency } },
          }
        : {
            eventId,
            type: "item.updated",
            itemId: recordId,
            occurredAt: this.now,
            changes: { columns: { deal_value: formatAmount(FORGED_AMOUNT) } },
          };
    const header = `t=${this.now},v1=${"0".repeat(64)}`;
    this.deliver(app, JSON.stringify(event), event.type, recordId, 0, 0, header);
  }

  /** A person renames a status label on the board. */
  renameLabel(from: string, to: string): number {
    return this.boards.renameLabel(from, to);
  }

  /** A person tells the sync which label a CRM stage now maps to, and releases what was held. */
  mapLabel(stage: Stage, label: string): void {
    this.mapping.boardsLabel[stage] = label;
    this.engine.releaseAll(this.now);
    this.runner.pump();
  }

  clearFaults(): void {
    Object.assign(this.faults, noFaults());
    this.crm.limiter.busyUntil = 0;
    this.boards.limiter.busyUntil = 0;
  }

  // ---------- Time ----------

  advance(ms: number): void {
    this.sched.runUntil(this.now + ms);
  }

  runUntil(t: number): void {
    this.sched.runUntil(t);
  }

  /** Nothing queued, running or on its way. */
  isQuiet(): boolean {
    return (
      this.runner.up && !this.runner.busy && !this.engine.hasWork() && this.pendingWebhooks === 0
    );
  }
}
