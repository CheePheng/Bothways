import {
  type BoardItem,
  type CrmDeal,
  type Deal,
  describeValue,
  FIELD_LABEL,
  FIELDS,
  fromBoards,
  fromCrm,
  MappingError,
} from "@bothways/engine";
import { FORGED_AMOUNT } from "./apps.js";
import type { HumanEdit, World } from "./world.js";

export const INVARIANTS = {
  "one-to-one": {
    label: "No duplicates, nothing left behind",
    broken: "deals were duplicated or left behind",
    meaning:
      "Every open deal has exactly one item on the project board, and the board has nothing extra.",
  },
  "in-step": {
    label: "Both apps match",
    broken: "the two apps ended up different",
    meaning: "Each deal's name, amount, stage, close date and owner are the same in both apps.",
  },
  "no-lost-edits": {
    label: "No lost edits",
    broken: "people's edits were lost",
    meaning:
      "For every field, the latest edit anyone made, in either app, is the value both apps end with.",
  },
  settles: {
    label: "It finishes its work",
    broken: "it kept copying changes back and forth",
    meaning:
      "Once the trouble stops, Bothways finishes instead of copying the same change back and forth.",
  },
  "no-forged-data": {
    label: "Fake notices change nothing",
    broken: "fake data got in",
    meaning: "Values from fake notices never reach either app.",
  },
  polite: {
    label: "Never blocked by an app",
    broken: "an app blocked it for sending too much",
    meaning: "Neither app ever blocked Bothways for sending too much while it was busy.",
  },
} as const;

export type InvariantId = keyof typeof INVARIANTS;

export const INVARIANT_IDS = Object.keys(INVARIANTS) as InvariantId[];

export interface Violation {
  invariant: InvariantId;
  text: string;
}

function safe<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof MappingError) return null;
    throw error;
  }
}

/** The edit that should win: the latest; at the same moment the CRM's (as the engine decides). */
function latest(edits: HumanEdit[]): HumanEdit | undefined {
  let best: HumanEdit | undefined;
  for (const e of edits) {
    if (
      !best ||
      e.at > best.at ||
      (e.at === best.at && e.app === best.app && e.seq > best.seq) ||
      (e.at === best.at && e.app === "crm" && best.app === "boards")
    ) {
      best = e;
    }
  }
  return best;
}

/** Checks the world against every invariant. `settled` says whether the run went quiet. */
export function checkInvariants(world: World, settled: boolean): Violation[] {
  const out: Violation[] = [];
  const m = world.mapping;
  const deals = [...world.crm.deals.values()];
  const items = [...world.boards.items.values()];
  const liveDeals = deals.filter((d) => !d.archived);
  const liveItems = items.filter((i) => !i.archived);
  const dealById = new Map(deals.map((d) => [d.id, d]));

  // One to one.
  const itemsFor = new Map<string, BoardItem[]>();
  for (const item of liveItems) {
    const deal = item.columns.crm_id ? dealById.get(item.columns.crm_id) : undefined;
    if (!item.columns.crm_id) {
      out.push({
        invariant: "one-to-one",
        text: `The board item "${item.name}" (${item.id}) isn't linked to any deal.`,
      });
    } else if (!deal) {
      out.push({
        invariant: "one-to-one",
        text: `Board item "${item.name}" (${item.id}) points at deal ${item.columns.crm_id}, which doesn't exist.`,
      });
    } else if (deal.archived) {
      out.push({
        invariant: "one-to-one",
        text: `Board item "${item.name}" (${item.id}) was left open after its deal was deleted.`,
      });
    } else {
      itemsFor.set(deal.id, [...(itemsFor.get(deal.id) ?? []), item]);
    }
  }
  const pairs: [CrmDeal, BoardItem][] = [];
  for (const deal of liveDeals) {
    const linked = itemsFor.get(deal.id) ?? [];
    if (linked.length === 0) {
      out.push({
        invariant: "one-to-one",
        text: `Deal "${deal.title}" (${deal.id}) has no board item.`,
      });
    } else if (linked.length > 1) {
      out.push({
        invariant: "one-to-one",
        text: `Deal "${deal.title}" (${deal.id}) has ${linked.length} board items: ${linked.map((i) => i.id).join(", ")}.`,
      });
    } else {
      pairs.push([deal, linked[0]!]);
    }
  }
  const fromSameItem = new Map<string, CrmDeal[]>();
  for (const deal of liveDeals) {
    if (!deal.boardsItemId) continue;
    fromSameItem.set(deal.boardsItemId, [...(fromSameItem.get(deal.boardsItemId) ?? []), deal]);
  }
  for (const [itemId, list] of fromSameItem) {
    if (list.length > 1) {
      out.push({
        invariant: "one-to-one",
        text: `Board item ${itemId} was copied into the CRM ${list.length} times: ${list.map((d) => d.id).join(", ")}.`,
      });
    }
  }

  // In step, and no lost edits.
  const editsByRecord = new Map<string, HumanEdit[]>();
  for (const edit of world.edits) {
    const key = `${edit.app}:${edit.recordId}`;
    editsByRecord.set(key, [...(editsByRecord.get(key) ?? []), edit]);
  }
  for (const [deal, item] of pairs) {
    if (world.crm.createdByApi.has(deal.id) && world.boards.createdByApi.has(item.id)) {
      out.push({
        invariant: "one-to-one",
        text: `Deal "${deal.title}" (${deal.id}) and board item ${item.id} were both made by the sync: a copy of a deal someone created once.`,
      });
      continue;
    }
    const a = safe(() => fromCrm(deal, m));
    const b = safe(() => fromBoards(item, m));
    if (!a || !b) {
      out.push({
        invariant: "in-step",
        text: `"${deal.title}" has a value one app can't translate for the other.`,
      });
      continue;
    }
    const differing = FIELDS.filter((f) => a[f] !== b[f]);
    if (differing.length > 0) {
      out.push({
        invariant: "in-step",
        text: `"${deal.title}" differs: ${differing
          .map(
            (f) =>
              `${FIELD_LABEL[f]} is ${describeValue(f, a[f], m)} in the CRM but ${describeValue(f, b[f], m)} on the boards`,
          )
          .join("; ")}.`,
      });
    }
    const edits = [
      ...(editsByRecord.get(`crm:${deal.id}`) ?? []),
      ...(editsByRecord.get(`boards:${item.id}`) ?? []),
    ];
    for (const field of FIELDS) {
      const winner = latest(edits.filter((e) => e.field === field));
      if (!winner) continue;
      const expected = winner.value as Deal[typeof field];
      for (const [app, values] of [
        ["CRM", a],
        ["boards", b],
      ] as const) {
        if (values[field] !== expected) {
          out.push({
            invariant: "no-lost-edits",
            text: `The ${FIELD_LABEL[field]} of "${deal.title}" should be ${describeValue(field, expected, m)} (the latest edit, made in ${winner.app === "crm" ? "the CRM" : "the boards"}), but the ${app} has ${describeValue(field, values[field], m)}.`,
          });
          break;
        }
      }
    }
  }

  if (!settled) {
    out.push({
      invariant: "settles",
      text: "After the trouble stopped, Bothways was still copying changes back and forth: it never finished.",
    });
  }

  const forged =
    world.crm.forgedWrites +
    world.boards.forgedWrites +
    liveDeals.filter((d) => d.value.amount === FORGED_AMOUNT).length;
  if (forged > 0) {
    out.push({
      invariant: "no-forged-data",
      text: `A fake notice's amount (RM 13) was written ${forged} time${forged === 1 ? "" : "s"}.`,
    });
  }

  const blocks = world.crm.limiter.blocks + world.boards.limiter.blocks;
  if (blocks > 0) {
    out.push({
      invariant: "polite",
      text: `An app blocked Bothways ${blocks} time${blocks === 1 ? "" : "s"} for sending too much while it was busy.`,
    });
  }
  return out;
}

/** Deals that differ between the apps right now, as an all-seeing observer would count them. */
export function countDifferences(world: World): number {
  return checkInvariants(world, true).filter(
    (v) => v.invariant === "in-step" || v.invariant === "one-to-one",
  ).length;
}
