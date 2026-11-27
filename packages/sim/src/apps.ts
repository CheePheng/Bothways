import {
  type ApiError,
  type BoardColumns,
  type BoardEvent,
  type BoardField,
  type BoardItem,
  type BoardItemInput,
  CRM_FIELDS,
  type CrmDeal,
  type CrmDealInput,
  type CrmEvent,
  type CrmField,
  formatAmount,
  type HttpRequest,
  type HttpResponse,
  json,
  type Page,
  parseAmount,
} from "@bothways/engine";

/** An amount no person ever enters (RM 13.00), carried by forged webhooks to see if it leaks. */
export const FORGED_AMOUNT = 1300;

export interface Limits {
  /** Requests that can be made in a burst. */
  capacity: number;
  perSecond: number;
  /** Refusals within 10 seconds before the client is blocked. */
  blockAfter: number;
  blockMs: number;
}

export type Gate = { ok: true } | { ok: false; retryAfterS: number; blocked: boolean };

/** A token bucket, plus the penalty real APIs give clients that ignore 429s. */
export class RateLimiter {
  private tokens: number;
  private last: number;
  private refusals: number[] = [];
  blockedUntil = 0;
  /** Times the client was blocked. A polite client is never blocked. */
  blocks = 0;
  /** Set by the "busy" fault: refuse everything until then. */
  busyUntil = 0;

  constructor(
    private readonly limits: Limits,
    now: number,
  ) {
    this.tokens = limits.capacity;
    this.last = now;
  }

  take(now: number): Gate {
    if (now < this.blockedUntil) {
      return { ok: false, retryAfterS: Math.ceil((this.blockedUntil - now) / 1000), blocked: true };
    }
    if (now < this.busyUntil) return this.refuse(now, Math.ceil((this.busyUntil - now) / 1000));
    this.tokens = Math.min(
      this.limits.capacity,
      this.tokens + ((now - this.last) / 1000) * this.limits.perSecond,
    );
    this.last = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return { ok: true };
    }
    return this.refuse(now, Math.max(1, Math.ceil((1 - this.tokens) / this.limits.perSecond)));
  }

  private refuse(now: number, retryAfterS: number): Gate {
    this.refusals = this.refusals.filter((t) => t > now - 10_000);
    this.refusals.push(now);
    if (this.refusals.length > this.limits.blockAfter) {
      this.refusals = [];
      this.blockedUntil = now + this.limits.blockMs;
      this.blocks++;
      return { ok: false, retryAfterS: Math.ceil(this.limits.blockMs / 1000), blocked: true };
    }
    return { ok: false, retryAfterS, blocked: false };
  }
}

function error(status: number, code: string, message: string, headers?: Record<string, string>) {
  const body: ApiError = { error: code, message };
  return json(status, body, headers);
}

function parse<T>(request: HttpRequest): T | null {
  try {
    return JSON.parse(request.body ?? "") as T;
  } catch {
    return null;
  }
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Keyset pagination over (updatedAt, id), so records changing mid-scan aren't skipped. */
function listPage<T extends { id: string; updatedAt: number }>(
  records: Iterable<T>,
  query: Record<string, string>,
): Page<T> {
  const since = Number(query.updatedSince ?? 0);
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 50)));
  const sorted = [...records]
    .filter((r) => r.updatedAt >= since)
    .sort((a, b) => a.updatedAt - b.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let start = 0;
  if (query.after) {
    const at = query.after.indexOf(":");
    const t = Number(query.after.slice(0, at));
    const id = query.after.slice(at + 1);
    start = sorted.findIndex((r) => r.updatedAt > t || (r.updatedAt === t && r.id > id));
    if (start < 0) start = sorted.length;
  }
  const results = sorted.slice(start, start + limit);
  const last = results.at(-1);
  const next = last && start + limit < sorted.length ? `${last.updatedAt}:${last.id}` : null;
  return { results: results.map(copy), next };
}

function routeId(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  return rest && !rest.includes("/") ? rest : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface AppOptions {
  now: number;
  limits: Limits;
  /** How long a new or relinked record takes to show up in search. */
  searchLagMs: number;
}

type Writer = "api" | "person";

// ---------------------------------------------------------------------------------------------

/** The invented sales CRM. Deleting a deal archives it; webhooks fire on every save. */
export class CrmApp {
  readonly deals = new Map<string, CrmDeal>();
  readonly limiter: RateLimiter;
  /** Writes from the API that carried the forged amount. */
  forgedWrites = 0;
  /** Records created through the API (by the sync), as opposed to by people. */
  readonly createdByApi = new Set<string>();
  private nextId = 1001;
  private searchableAt = new Map<string, number>();
  emit: (event: CrmEvent) => void = () => {};
  private eventSeq = 1;

  constructor(readonly options: AppOptions & { users: string[]; stages: string[] }) {
    this.limiter = new RateLimiter(options.limits, options.now);
  }

  handle(request: HttpRequest, now: number): HttpResponse {
    const gate = this.limiter.take(now);
    if (!gate.ok) {
      return error(
        429,
        "rate_limited",
        gate.blocked ? "Blocked for ignoring rate limits" : "Too many requests",
        { "retry-after": String(gate.retryAfterS) },
      );
    }
    const { method, path } = request;
    const query = request.query ?? {};
    if (method === "GET" && path === "/deals")
      return json(200, listPage(this.deals.values(), query));
    if (method === "GET" && path === "/deals/search") {
      const results = [...this.deals.values()].filter(
        (d) =>
          d.boardsItemId === query.boardsItemId &&
          (this.searchableAt.get(d.id) ?? Number.POSITIVE_INFINITY) <= now,
      );
      return json(200, { results: results.map(copy), next: null });
    }
    if (method === "POST" && path === "/deals") {
      const input = parse<CrmDealInput>(request);
      const problem = input ? this.validate(input, true) : "body is not JSON";
      if (problem || !input) return error(400, "invalid", problem ?? "invalid");
      return json(201, this.create(input, now, "api"));
    }
    const id = routeId(path, "/deals/");
    if (id === null) return error(404, "not_found", "no such route");
    const deal = this.deals.get(id);
    if (!deal) return error(404, "not_found", `deal ${id} not found`);
    if (method === "GET") return json(200, deal);
    if (method === "DELETE") {
      this.archive(id, now, "api");
      return { status: 204 };
    }
    if (method === "PATCH") {
      const ifMatch = request.headers?.["if-match"];
      if (ifMatch !== undefined && ifMatch !== String(deal.version)) {
        return error(412, "precondition_failed", `deal ${id} is at version ${deal.version}`);
      }
      const input = parse<CrmDealInput>(request);
      const problem = input ? this.validate(input, false) : "body is not JSON";
      if (problem || !input) return error(400, "invalid", problem ?? "invalid");
      return json(200, this.save(id, input, now, "api"));
    }
    return error(405, "method_not_allowed", `${method} ${path}`);
  }

  private validate(input: CrmDealInput, creating: boolean): string | null {
    if (
      creating &&
      (!input.title || !input.value || !input.stageId || !input.closesOn || !input.ownerId)
    ) {
      return "title, value, stageId, closesOn and ownerId are required";
    }
    if (input.title !== undefined && !input.title.trim()) return "title can't be empty";
    if (input.value !== undefined && !Number.isInteger(input.value.amount)) {
      return "value.amount must be an integer in minor units";
    }
    if (input.stageId !== undefined && !this.options.stages.includes(input.stageId)) {
      return `unknown stage ${input.stageId}`;
    }
    if (input.closesOn !== undefined && !DATE.test(input.closesOn))
      return "closesOn must be YYYY-MM-DD";
    if (input.ownerId !== undefined && !this.options.users.includes(input.ownerId)) {
      return `unknown user ${input.ownerId}`;
    }
    return null;
  }

  create(input: CrmDealInput, now: number, by: Writer): CrmDeal {
    const id = `D-${this.nextId++}`;
    const times = Object.fromEntries(CRM_FIELDS.map((f) => [f, now])) as Record<CrmField, number>;
    const deal: CrmDeal = {
      id,
      title: input.title ?? "",
      value: input.value ?? { amount: 0, currency: "MYR" },
      stageId: input.stageId ?? "",
      closesOn: input.closesOn ?? "",
      ownerId: input.ownerId ?? "",
      boardsItemId: input.boardsItemId ?? null,
      archived: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
      fieldTimes: times,
    };
    this.deals.set(id, deal);
    if (by === "api") this.createdByApi.add(id);
    this.searchableAt.set(id, now + this.options.searchLagMs);
    if (by === "api" && deal.value.amount === FORGED_AMOUNT) this.forgedWrites++;
    this.emit({
      eventId: `crm-${this.eventSeq++}`,
      type: "deal.created",
      dealId: id,
      occurredAt: now,
      changes: pick(deal),
    });
    return copy(deal);
  }

  save(id: string, input: CrmDealInput, now: number, by: Writer): CrmDeal {
    const deal = this.deals.get(id);
    if (!deal) throw new Error(`no deal ${id}`);
    const changes: Partial<Pick<CrmDeal, CrmField>> = {};
    for (const field of CRM_FIELDS) {
      const value = input[field];
      if (value === undefined) continue;
      if (JSON.stringify(value) !== JSON.stringify(deal[field])) deal.fieldTimes[field] = now;
      (deal as unknown as Record<string, unknown>)[field] = copy(value);
      (changes as Record<string, unknown>)[field] = copy(value);
    }
    if (input.boardsItemId !== undefined && input.boardsItemId !== deal.boardsItemId) {
      deal.boardsItemId = input.boardsItemId;
      this.searchableAt.set(id, now + this.options.searchLagMs);
    }
    if (by === "api" && input.value?.amount === FORGED_AMOUNT) this.forgedWrites++;
    deal.version++;
    deal.updatedAt = now;
    this.emit({
      eventId: `crm-${this.eventSeq++}`,
      type: "deal.updated",
      dealId: id,
      occurredAt: now,
      changes,
    });
    return copy(deal);
  }

  archive(id: string, now: number, _by: Writer): void {
    const deal = this.deals.get(id);
    if (!deal || deal.archived) return;
    deal.archived = true;
    deal.version++;
    deal.updatedAt = now;
    this.emit({
      eventId: `crm-${this.eventSeq++}`,
      type: "deal.deleted",
      dealId: id,
      occurredAt: now,
      changes: {},
    });
  }

  live(): CrmDeal[] {
    return [...this.deals.values()].filter((d) => !d.archived);
  }
}

function pick(deal: CrmDeal): Partial<Pick<CrmDeal, CrmField>> {
  return copy({
    title: deal.title,
    value: deal.value,
    stageId: deal.stageId,
    closesOn: deal.closesOn,
    ownerId: deal.ownerId,
  });
}

// ---------------------------------------------------------------------------------------------

const BOARD_FIELDS: BoardField[] = ["name", "status", "deal_value", "due", "person"];

/** The invented project boards. Status labels belong to the board and can be renamed. */
export class BoardsApp {
  readonly items = new Map<string, BoardItem>();
  readonly limiter: RateLimiter;
  forgedWrites = 0;
  readonly createdByApi = new Set<string>();
  private nextId = 5001;
  private searchableAt = new Map<string, number>();
  emit: (event: BoardEvent) => void = () => {};
  private eventSeq = 1;

  constructor(readonly options: AppOptions & { labels: string[]; members: string[] }) {
    this.limiter = new RateLimiter(options.limits, options.now);
  }

  handle(request: HttpRequest, now: number): HttpResponse {
    const gate = this.limiter.take(now);
    if (!gate.ok) {
      return error(
        429,
        "rate_limited",
        gate.blocked ? "Blocked for ignoring rate limits" : "Too many requests",
        { "retry-after": String(gate.retryAfterS) },
      );
    }
    const { method, path } = request;
    const query = request.query ?? {};
    if (method === "GET" && path === "/items")
      return json(200, listPage(this.items.values(), query));
    if (method === "GET" && path === "/items/search") {
      const results = [...this.items.values()].filter(
        (i) =>
          i.columns.crm_id === query.crm_id &&
          (this.searchableAt.get(i.id) ?? Number.POSITIVE_INFINITY) <= now,
      );
      return json(200, { results: results.map(copy), next: null });
    }
    if (method === "POST" && path === "/items") {
      const input = parse<BoardItemInput>(request);
      const problem = input ? this.validate(input, true) : "body is not JSON";
      if (problem || !input) return error(400, "invalid", problem ?? "invalid");
      return json(201, this.create(input, now, "api"));
    }
    const archiveMatch = /^\/items\/([^/]+)\/archive$/.exec(path);
    if (method === "POST" && archiveMatch) {
      const id = archiveMatch[1]!;
      if (!this.items.has(id)) return error(404, "not_found", `item ${id} not found`);
      this.archive(id, now, "api");
      return json(200, this.items.get(id));
    }
    const id = routeId(path, "/items/");
    if (id === null) return error(404, "not_found", "no such route");
    const item = this.items.get(id);
    if (!item) return error(404, "not_found", `item ${id} not found`);
    if (method === "GET") return json(200, item);
    if (method === "PATCH") {
      const ifMatch = request.headers?.["if-match"];
      if (ifMatch !== undefined && ifMatch !== String(item.version)) {
        return error(412, "precondition_failed", `item ${id} is at version ${item.version}`);
      }
      const input = parse<BoardItemInput>(request);
      const problem = input ? this.validate(input, false) : "body is not JSON";
      if (problem || !input) return error(400, "invalid", problem ?? "invalid");
      return json(200, this.save(id, input, now, "api"));
    }
    return error(405, "method_not_allowed", `${method} ${path}`);
  }

  private validate(input: BoardItemInput, creating: boolean): string | null {
    const c = input.columns ?? {};
    if (creating && (!input.name || !c.status || !c.deal_value || !c.due || !c.person)) {
      return "name and the status, deal_value, due and person columns are required";
    }
    if (input.name !== undefined && !input.name.trim()) return "name can't be empty";
    if (c.status !== undefined && !this.options.labels.includes(c.status)) {
      return `there's no status called "${c.status}" on this board`;
    }
    if (c.deal_value !== undefined && parseAmount(c.deal_value) === null) {
      return `deal_value "${c.deal_value}" is not a number`;
    }
    if (c.due !== undefined && !DATE.test(c.due)) return "due must be YYYY-MM-DD";
    if (c.person !== undefined && !this.options.members.includes(c.person)) {
      return `"${c.person}" is not a member of this board`;
    }
    return null;
  }

  private normalise(columns: Partial<BoardColumns>): Partial<BoardColumns> {
    const out = { ...columns };
    if (out.deal_value !== undefined)
      out.deal_value = formatAmount(parseAmount(out.deal_value) ?? 0);
    return out;
  }

  create(input: BoardItemInput, now: number, by: Writer): BoardItem {
    const id = `I-${this.nextId++}`;
    const columns = this.normalise(input.columns ?? {});
    const item: BoardItem = {
      id,
      name: input.name ?? "",
      columns: {
        status: columns.status ?? "",
        deal_value: columns.deal_value ?? "0.00",
        due: columns.due ?? "",
        person: columns.person ?? "",
        crm_id: columns.crm_id ?? "",
      },
      archived: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
      fieldTimes: Object.fromEntries(BOARD_FIELDS.map((f) => [f, now])) as Record<
        BoardField,
        number
      >,
    };
    this.items.set(id, item);
    if (by === "api") this.createdByApi.add(id);
    this.searchableAt.set(id, now + this.options.searchLagMs);
    if (by === "api" && parseAmount(item.columns.deal_value) === FORGED_AMOUNT) this.forgedWrites++;
    this.emit({
      eventId: `boards-${this.eventSeq++}`,
      type: "item.created",
      itemId: id,
      occurredAt: now,
      changes: { name: item.name, columns: copy(item.columns) },
    });
    return copy(item);
  }

  save(id: string, input: BoardItemInput, now: number, by: Writer): BoardItem {
    const item = this.items.get(id);
    if (!item) throw new Error(`no item ${id}`);
    const changes: BoardItemInput = {};
    if (input.name !== undefined) {
      if (input.name !== item.name) item.fieldTimes.name = now;
      item.name = input.name;
      changes.name = input.name;
    }
    if (input.columns) {
      const columns = this.normalise(input.columns);
      changes.columns = {};
      for (const [key, value] of Object.entries(columns) as [keyof BoardColumns, string][]) {
        if (value === undefined) continue;
        if (key !== "crm_id" && value !== item.columns[key]) item.fieldTimes[key] = now;
        if (key === "crm_id" && value !== item.columns.crm_id) {
          this.searchableAt.set(id, now + this.options.searchLagMs);
        }
        item.columns[key] = value;
        changes.columns[key] = value;
      }
      if (
        by === "api" &&
        columns.deal_value !== undefined &&
        parseAmount(columns.deal_value) === FORGED_AMOUNT
      ) {
        this.forgedWrites++;
      }
    }
    item.version++;
    item.updatedAt = now;
    this.emit({
      eventId: `boards-${this.eventSeq++}`,
      type: "item.updated",
      itemId: id,
      occurredAt: now,
      changes,
    });
    return copy(item);
  }

  archive(id: string, now: number, _by: Writer): void {
    const item = this.items.get(id);
    if (!item || item.archived) return;
    item.archived = true;
    item.version++;
    item.updatedAt = now;
    this.emit({
      eventId: `boards-${this.eventSeq++}`,
      type: "item.archived",
      itemId: id,
      occurredAt: now,
      changes: {},
    });
  }

  /** A person renames a status label. Items keep their status under the new name; no webhooks. */
  renameLabel(from: string, to: string): number {
    const at = this.options.labels.indexOf(from);
    if (at < 0) return 0;
    this.options.labels[at] = to;
    let moved = 0;
    for (const item of this.items.values()) {
      if (item.columns.status === from) {
        item.columns.status = to;
        moved++;
      }
    }
    return moved;
  }

  live(): BoardItem[] {
    return [...this.items.values()].filter((i) => !i.archived);
  }
}
