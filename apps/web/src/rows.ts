import {
  type BoardItem,
  type CrmDeal,
  type Deal,
  FIELDS,
  type Field,
  fromBoards,
  fromCrm,
  MappingError,
} from "@bothways/engine";
import type { World } from "@bothways/sim";

export type RowState =
  | "in-step"
  | "queued"
  | "working"
  | "waiting"
  | "held"
  | "differs"
  | "only-crm"
  | "only-boards"
  | "duplicate"
  | "deleted";

/** One deal: its CRM record on the left, its board item on the right, level with each other. */
export interface Row {
  key: string;
  order: number;
  deal: CrmDeal | null;
  item: BoardItem | null;
  a: Deal | null;
  b: Deal | null;
  diff: Set<Field>;
  state: RowState;
  /** Why the sync is waiting or holding, in its own words. */
  note: string | null;
}

function safe(read: () => Deal): Deal | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof MappingError) return null;
    throw error;
  }
}

export function buildRows(world: World): Row[] {
  const m = world.mapping;
  const store = world.engine.store;
  const itemsByDeal = new Map<string, BoardItem[]>();
  const loose: BoardItem[] = [];
  for (const item of world.boards.items.values()) {
    if (item.archived) continue;
    const crmId = item.columns.crm_id || store.crmIdByBoards.get(item.id);
    if (crmId && world.crm.deals.has(crmId)) {
      itemsByDeal.set(crmId, [...(itemsByDeal.get(crmId) ?? []), item]);
    } else {
      loose.push(item);
    }
  }

  const rows: Row[] = [];
  const add = (deal: CrmDeal | null, item: BoardItem | null, duplicate = false) => {
    // A deal made from a board item keeps that item's row, so rows don't jump when linked.
    const key = duplicate
      ? `dup:${item?.id}`
      : deal?.boardsItemId
        ? `boards:${deal.boardsItemId}`
        : deal
          ? `crm:${deal.id}`
          : `boards:${item?.id}`;
    const a = deal && !deal.archived ? safe(() => fromCrm(deal, m)) : null;
    const b = item ? safe(() => fromBoards(item, m)) : null;
    const diff = new Set<Field>();
    if (a && b) for (const f of FIELDS) if (a[f] !== b[f]) diff.add(f);
    let state: RowState = "in-step";
    if (duplicate) state = "duplicate";
    else if (deal?.archived) state = "deleted";
    else if (!item) state = "only-crm";
    else if (!deal) state = "only-boards";
    else if (!a || !b || diff.size > 0) state = "differs";
    rows.push({
      key,
      order: Math.min(
        deal?.createdAt ?? Number.POSITIVE_INFINITY,
        item?.createdAt ?? Number.POSITIVE_INFINITY,
      ),
      deal,
      item,
      a,
      b,
      diff,
      state,
      note: null,
    });
  };

  for (const deal of world.crm.deals.values()) {
    const items = itemsByDeal.get(deal.id) ?? [];
    if (deal.archived && items.length === 0) continue;
    add(deal, items[0] ?? null);
    for (const extra of items.slice(1)) add(null, extra, true);
  }
  for (const item of loose) {
    if (![...world.crm.deals.values()].some((d) => d.boardsItemId === item.id && !d.archived)) {
      add(null, item);
    }
  }

  // What the sync is doing about each row.
  const now = world.now;
  for (const row of rows) {
    const ids = new Set([row.deal && `crm:${row.deal.id}`, row.item && `boards:${row.item.id}`]);
    const held = [...store.held.values()].find((h) => ids.has(`${h.app}:${h.recordId}`));
    if (held) {
      row.state = "held";
      row.note = held.reason;
      continue;
    }
    const work = store.queue.filter((w) => ids.has(`${w.app}:${w.recordId}`));
    if (work.some((w) => w.running)) row.state = "working";
    else if (work.some((w) => w.notBefore > now)) {
      row.state = "waiting";
      row.note = work.find((w) => w.lastError)?.lastError ?? null;
    } else if (work.length > 0) row.state = "queued";
  }

  rows.sort((x, y) => x.order - y.order || x.key.localeCompare(y.key));
  return rows;
}

/** Row keys by record id, for placing traffic on the right track. */
export function rowIndex(rows: Row[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const row of rows) {
    if (row.deal) index.set(row.deal.id, row.key);
    if (row.item) index.set(row.item.id, row.key);
  }
  return index;
}

export interface Summary {
  deals: number;
  matching: number;
  differing: number;
  held: number;
  queued: number;
}

export function summarise(rows: Row[], world: World): Summary {
  const live = rows.filter((r) => r.state !== "deleted");
  const differing = rows.filter(
    (r) =>
      r.diff.size > 0 ||
      ["only-crm", "only-boards", "duplicate", "deleted", "held"].includes(r.state) ||
      (r.deal && r.item && (!r.a || !r.b)),
  ).length;
  return {
    deals: live.filter((r) => r.state !== "duplicate").length,
    matching: live.length - differing,
    differing,
    held: world.engine.store.held.size,
    queued: world.engine.store.queue.length,
  };
}
