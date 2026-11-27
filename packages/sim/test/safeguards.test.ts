import {
  allSafeguards,
  type BoardItem,
  type CrmDeal,
  fromBoards,
  fromCrm,
  type Safeguards,
  withSafeguardOff,
} from "@bothways/engine";
import { describe, expect, it } from "vitest";
import { FORGED_AMOUNT } from "../src/apps.js";
import { checkInvariants } from "../src/invariants.js";
import { World } from "../src/world.js";

const SECOND = 1_000;
const MINUTE = 60_000;

function makeWorld(safeguards: Safeguards = allSafeguards(), deals = 3): World {
  return new World({ seed: "scripted", safeguards, deals, record: true });
}

function firstPair(world: World): { deal: CrmDeal; item: BoardItem } {
  const deal = world.crm.live()[0]!;
  const pair = world.engine.store.pairs.get(deal.id)!;
  return { deal, item: world.boards.items.get(pair.boardsId)! };
}

function settle(world: World, ms = 20 * MINUTE): void {
  world.advance(ms);
}

function itemsFor(world: World, dealId: string): BoardItem[] {
  return world.boards.live().filter((i) => i.columns.crm_id === dealId);
}

describe("everyday sync", () => {
  it("copies a CRM edit to the boards within seconds, then stops at its own echo", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.editInCrm(deal.id, { amount: 4_200_000 });
    world.advance(5 * SECOND);
    expect(world.boards.items.get(item.id)!.columns.deal_value).toBe("42000.00");
    expect(world.audit.some((a) => a.kind === "nothing-to-do")).toBe(true);
    expect(world.engine.stats.writes).toBe(1);
    expect(world.isQuiet()).toBe(true);
  });

  it("creates the other side for new records in either app", () => {
    const world = makeWorld();
    const dealId = world.createInCrm({
      name: "Bayview Dental pilot",
      amount: 900_000,
      stage: "new",
      closeDate: "2027-01-15",
      owner: "ravi",
    });
    const itemId = world.createOnBoards({
      name: "Lantern Coffee Co. rollout",
      amount: 2_500_000,
      stage: "qualified",
      closeDate: "2027-02-01",
      owner: "meiling",
    });
    world.advance(30 * SECOND);
    expect(itemsFor(world, dealId)).toHaveLength(1);
    const created = world.boards.items.get(itemId)!;
    expect(created.columns.crm_id).toMatch(/^D-/);
    expect(fromCrm(world.crm.deals.get(created.columns.crm_id)!, world.mapping).name).toBe(
      "Lantern Coffee Co. rollout",
    );
    expect(checkInvariants(world, world.isQuiet())).toEqual([]);
  });

  it("archives the board item when a deal is deleted in the CRM", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.deleteInCrm(deal.id);
    world.advance(10 * SECOND);
    expect(world.boards.items.get(item.id)!.archived).toBe(true);
  });
});

describe("edits on both sides", () => {
  it("keeps both changes when people edit different fields at once", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.editInCrm(deal.id, { amount: 7_700_000 });
    world.editOnBoards(item.id, { stage: "won" });
    world.advance(20 * SECOND);
    const a = fromCrm(world.crm.deals.get(deal.id)!, world.mapping);
    expect(a.amount).toBe(7_700_000);
    expect(a.stage).toBe("won");
    expect(fromBoards(world.boards.items.get(item.id)!, world.mapping)).toEqual(a);
  });

  it("lets the later edit win when both change the same field", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    const current = fromCrm(deal, world.mapping).owner;
    const [first, second] = world.mapping.people.map((p) => p.key).filter((k) => k !== current);
    world.editInCrm(deal.id, { owner: first! });
    world.advance(10);
    world.editOnBoards(item.id, { owner: second! });
    world.advance(20 * SECOND);
    expect(fromCrm(world.crm.deals.get(deal.id)!, world.mapping).owner).toBe(second);
    expect(world.engine.stats.conflicts).toBeGreaterThanOrEqual(1);
  });

  it("without field-by-field merging, one of two simultaneous edits is lost", () => {
    const world = makeWorld(withSafeguardOff("fieldMerge"));
    const { deal, item } = firstPair(world);
    world.editInCrm(deal.id, { amount: 7_700_000 });
    world.editOnBoards(item.id, { stage: "won" });
    world.advance(20 * SECOND);
    const lost = checkInvariants(world, true).filter((v) => v.invariant === "no-lost-edits");
    expect(lost.length).toBeGreaterThan(0);
  });
});

describe("webhooks", () => {
  it("skips webhooks delivered twice", () => {
    const world = makeWorld();
    world.faults.webhookDuplicate = 1;
    const { deal } = firstPair(world);
    world.editInCrm(deal.id, { stage: "proposal" });
    world.advance(30 * SECOND);
    expect(world.engine.stats.repeatsSkipped).toBeGreaterThanOrEqual(1);
    expect(checkInvariants(world, true)).toEqual([]);
  });

  it("refuses forged webhooks", () => {
    const world = makeWorld();
    const { deal } = firstPair(world);
    world.forge("crm", deal.id);
    world.advance(10 * SECOND);
    expect(world.engine.stats.refused).toBe(1);
    expect(world.engine.stats.requests.crm + world.engine.stats.requests.boards).toBe(0);
  });

  it("can't be fooled by a forged webhook even unsigned, because it reads the real record", () => {
    const world = makeWorld(withSafeguardOff("verifySignatures"));
    const { deal } = firstPair(world);
    world.forge("crm", deal.id);
    world.advance(10 * SECOND);
    expect(world.crm.forgedWrites + world.boards.forgedWrites).toBe(0);
  });

  it("writes the forged amount when it neither checks signatures nor reads the record", () => {
    const world = makeWorld({
      ...allSafeguards(),
      verifySignatures: false,
      fetchLatest: false,
    });
    const { deal } = firstPair(world);
    world.forge("crm", deal.id);
    world.advance(10 * SECOND);
    expect(world.boards.live().some((i) => i.columns.deal_value === "13.00")).toBe(true);
    expect(world.boards.forgedWrites).toBeGreaterThan(0);
    expect(FORGED_AMOUNT).toBe(1300);
  });

  it("ends with the newest value when webhooks arrive out of order", () => {
    for (const fetchLatest of [true, false]) {
      const world = makeWorld({ ...allSafeguards(), fetchLatest });
      const { deal, item } = firstPair(world);
      let first = true;
      world.faults.holdWebhook = (app) => {
        if (app !== "crm" || !first) return 0;
        first = false;
        return 8 * SECOND;
      };
      world.editInCrm(deal.id, { amount: 1_000_000 });
      world.advance(1 * SECOND);
      world.editInCrm(deal.id, { amount: 2_000_000 });
      world.advance(30 * SECOND);
      const boardsAmount = world.boards.items.get(item.id)!.columns.deal_value;
      if (fetchLatest) expect(boardsAmount).toBe("20000.00");
      else expect(boardsAmount).not.toBe("20000.00");
    }
  });

  it("catches a webhook that never arrived in the 10-minute catch-up", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.faults.webhookDrop = 1;
    world.editInCrm(deal.id, { closeDate: "2027-06-30" });
    world.faults.webhookDrop = 0;
    world.advance(1 * MINUTE);
    expect(world.boards.items.get(item.id)!.columns.due).not.toBe("2027-06-30");
    world.advance(10 * MINUTE);
    expect(world.boards.items.get(item.id)!.columns.due).toBe("2027-06-30");
    expect(world.audit.some((a) => a.kind === "catch-up")).toBe(true);
  });
});

describe("lost answers and crashes", () => {
  function loseFirstCreate(world: World, crash: boolean) {
    let armed = true;
    world.faults.loseAnswer = (app, request) => {
      if (!armed || app !== "boards" || request.method !== "POST") return false;
      armed = false;
      if (crash) world.sched.after(0, () => world.crash(5 * SECOND));
      return true;
    };
  }

  for (const crash of [false, true]) {
    it(`doesn't create a duplicate when a create's answer is lost${crash ? " and the sync crashes" : ""}`, () => {
      const world = makeWorld();
      loseFirstCreate(world, crash);
      const dealId = world.createInCrm({
        name: "Orchid Freight expansion",
        amount: 5_000_000,
        stage: "qualified",
        closeDate: "2027-03-01",
        owner: "aisha",
      });
      settle(world, 2 * MINUTE);
      expect(itemsFor(world, dealId)).toHaveLength(1);
      expect(world.engine.stats.foundExisting).toBe(1);
    });
  }

  it("without remembering its creates, a lost answer makes a duplicate", () => {
    const world = makeWorld(withSafeguardOff("idempotentCreate"));
    loseFirstCreate(world, false);
    const before = world.crm.live().length + world.boards.live().length;
    world.createInCrm({
      name: "Orchid Freight expansion",
      amount: 5_000_000,
      stage: "qualified",
      closeDate: "2027-03-01",
      owner: "aisha",
    });
    settle(world, 2 * MINUTE);
    // One new deal should mean one new deal and one new item. Something was made twice.
    expect(world.crm.live().length + world.boards.live().length).toBeGreaterThan(before + 2);
    expect(checkInvariants(world, true).some((v) => v.invariant === "one-to-one")).toBe(true);
  });

  it("picks up its queue after a crash", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.crash();
    world.editInCrm(deal.id, { name: "Kept after the crash" });
    world.advance(30 * SECOND);
    expect(world.boards.items.get(item.id)!.name).not.toBe("Kept after the crash");
    world.restart();
    world.advance(2 * MINUTE);
    expect(world.boards.items.get(item.id)!.name).toBe("Kept after the crash");
  });
});

describe("busy and broken apps", () => {
  it("pauses when an app says it is busy, and is never blocked", () => {
    const world = makeWorld(allSafeguards(), 6);
    const versions = new Map(world.boards.live().map((i) => [i.id, i.version]));
    world.busy("boards", 30 * SECOND);
    for (const deal of world.crm.live()) world.editInCrm(deal.id, { name: `${deal.title} (busy)` });
    world.advance(5 * SECOND);
    expect(world.engine.stats.rateLimited).toBeGreaterThanOrEqual(1);
    expect(world.boards.live().every((i) => i.version === versions.get(i.id))).toBe(true);
    settle(world, 2 * MINUTE);
    expect(world.boards.limiter.blocks).toBe(0);
    expect(checkInvariants(world, world.isQuiet())).toEqual([]);
  });

  it("gets blocked if it ignores the app's requests to wait", () => {
    const world = makeWorld(withSafeguardOff("backoff"), 6);
    world.busy("boards", 60 * SECOND);
    for (const deal of world.crm.live()) world.editInCrm(deal.id, { name: `${deal.title} (busy)` });
    world.advance(30 * SECOND);
    expect(world.boards.limiter.blocks).toBeGreaterThanOrEqual(1);
  });

  it("waits out an outage and then catches up", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.outage("boards", 3 * MINUTE);
    world.editInCrm(deal.id, { amount: 3_300_000 });
    world.advance(1 * MINUTE);
    expect(world.boards.items.get(item.id)!.columns.deal_value).not.toBe("33000.00");
    settle(world, 15 * MINUTE);
    expect(world.boards.items.get(item.id)!.columns.deal_value).toBe("33000.00");
  });
});

describe("a renamed status label", () => {
  it("holds the deal for a person, then syncs once the label is mapped", () => {
    const world = makeWorld();
    const { deal, item } = firstPair(world);
    world.renameLabel("Proposal", "Proposal sent");
    world.editInCrm(deal.id, { stage: "proposal" });
    world.advance(10 * SECOND);
    expect(world.engine.store.held.size).toBe(1);
    expect(world.audit.some((a) => a.kind === "held")).toBe(true);
    world.mapLabel("proposal", "Proposal sent");
    world.advance(10 * SECOND);
    expect(world.engine.store.held.size).toBe(0);
    expect(world.boards.items.get(item.id)!.columns.status).toBe("Proposal sent");
  });
});
