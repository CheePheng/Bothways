import type { BoardItem, CrmDeal, Deal, Field } from "@bothways/engine";
import { fromCrm } from "@bothways/engine";
import { Rng, randomChange, randomDeal, type World } from "@bothways/sim";
import { SECOND } from "./sim";

const rng = new Rng("visitor");
let turn = 0;

/** A linked deal and item, taking turns so each story uses a different row. */
function pickPair(world: World): { deal: CrmDeal; item: BoardItem } | null {
  const pairs = [...world.engine.store.pairs.values()]
    .map((p) => ({ deal: world.crm.deals.get(p.crmId), item: world.boards.items.get(p.boardsId) }))
    .filter(
      (x): x is { deal: CrmDeal; item: BoardItem } =>
        !!x.deal && !!x.item && !x.deal.archived && !x.item.archived,
    );
  if (pairs.length === 0) return null;
  return pairs[turn++ % pairs.length]!;
}

function change<F extends Field>(world: World, deal: CrmDeal, field: F): Deal[F] {
  return randomChange(
    rng,
    field,
    fromCrm(deal, world.mapping),
    world.now,
    world.mapping,
  ) as Deal[F];
}

export type StoryGroup = "messages" | "apps" | "people";

export interface Story {
  id: string;
  group: StoryGroup;
  label: string;
  /** What to watch for, shown when it runs. */
  watch: string;
  run: (world: World) => void;
}

export const GROUPS: { id: StoryGroup; label: string }[] = [
  { id: "messages", label: "Mess with the messages" },
  { id: "apps", label: "Trouble in the apps" },
  { id: "people", label: "People and the sync" },
];

export const STORIES: Story[] = [
  {
    id: "twice",
    group: "messages",
    label: "Send an update twice",
    watch:
      "A deal's amount changes and the CRM sends its update twice. The second copy is skipped: the sync remembers the updates it has handled.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      world.faults.webhookDuplicate = 1;
      world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount") });
      world.faults.webhookDuplicate = 0;
    },
  },
  {
    id: "order",
    group: "messages",
    label: "Deliver updates out of order",
    watch:
      "A deal's amount changes twice, a second apart, and the first update arrives last. The sync always reads the deal as it is now, so the late update can't undo the newer amount.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      let held = false;
      world.faults.holdWebhook = (app, _type, recordId) => {
        if (held || app !== "crm" || recordId !== p.deal.id) return 0;
        held = true;
        return 7 * SECOND;
      };
      const first = change(world, p.deal, "amount");
      world.editInCrm(p.deal.id, { amount: first });
      world.sched.after(1 * SECOND, () => {
        const deal = world.crm.deals.get(p.deal.id);
        if (deal && !deal.archived)
          world.editInCrm(deal.id, { amount: change(world, deal, "amount") });
        world.faults.holdWebhook = null;
      });
    },
  },
  {
    id: "lose-update",
    group: "messages",
    label: "Lose an update",
    watch:
      "A close date changes on the boards, but the update never reaches the sync. The row stays different until the catch-up that runs every 10 minutes finds it. Skip ahead to see it.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      world.faults.webhookDrop = 1;
      world.editOnBoards(p.item.id, { closeDate: change(world, p.deal, "closeDate") });
      world.faults.webhookDrop = 0;
    },
  },
  {
    id: "forge",
    group: "messages",
    label: "Send a forged update",
    watch:
      "Someone without the secret sends an update setting a deal's amount to RM 13. Its signature doesn't match, so the sync refuses it.",
    run(world) {
      const p = pickPair(world);
      if (p) world.forge("crm", p.deal.id);
    },
  },
  {
    id: "lose-answer",
    group: "apps",
    label: "Lose an app's answer",
    watch:
      "A new deal goes into the CRM. The boards create its item, but their answer is lost, so the sync can't tell it worked. It searches before trying again, finds the item and links it: no duplicate.",
    run(world) {
      let armed = true;
      world.faults.loseAnswer = (app, request) => {
        if (!armed || app !== "boards" || request.method !== "POST" || request.path !== "/items") {
          return false;
        }
        armed = false;
        world.faults.loseAnswer = null;
        return true;
      };
      world.createInCrm(randomDeal(rng, world.now, world.mapping));
    },
  },
  {
    id: "busy",
    group: "apps",
    label: "Overload the boards",
    watch:
      "Three deals change while the boards answer “too busy, wait 30 seconds”. The sync pauses everything it sends them, then catches up on time.",
    run(world) {
      world.busy("boards", 30 * SECOND);
      for (let i = 0; i < 3; i++) {
        const p = pickPair(world);
        if (p) world.editInCrm(p.deal.id, { stage: change(world, p.deal, "stage") });
      }
    },
  },
  {
    id: "down",
    group: "apps",
    label: "Take the boards down for 2 minutes",
    watch:
      "A deal changes while the boards are down. The sync retries with growing waits and copies the change once they're back.",
    run(world) {
      world.outage("boards", 120 * SECOND);
      const p = pickPair(world);
      if (p) world.editInCrm(p.deal.id, { name: change(world, p.deal, "name") });
    },
  },
  {
    id: "both",
    group: "people",
    label: "Edit both apps at once",
    watch:
      "Two people change the same deal at the same moment, one in each app: the amount in the CRM, the stage on the boards, and both change the owner. Both fields survive, and for the owner the later edit wins.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      const current = fromCrm(p.deal, world.mapping).owner;
      const others = world.mapping.people.map((x) => x.key).filter((k) => k !== current);
      world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount"), owner: others[0]! });
      world.editOnBoards(p.item.id, { stage: change(world, p.deal, "stage") });
      world.sched.after(1.5 * SECOND, () => {
        const item = world.boards.items.get(p.item.id);
        if (item && !item.archived) world.editOnBoards(item.id, { owner: others[1]! });
      });
    },
  },
  {
    id: "crash",
    group: "people",
    label: "Crash the sync mid-job",
    watch:
      "The sync dies in the middle of copying a change, and is down for 20 seconds. Its queue and links are saved, so when it restarts it finishes the job.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount") });
      world.sched.after(250, () => world.crash(20 * SECOND));
    },
  },
];

export function story(id: string): Story {
  const found = STORIES.find((s) => s.id === id);
  if (!found) throw new Error(`no story ${id}`);
  return found;
}

export interface TourStep {
  caption: string;
  run?: (world: World) => void;
  /** How fast the clock runs during the step. Real time unless there's a long wait. */
  speed?: number;
  /** Real time to leave the caption up before the next step. */
  readMs: number;
  /** Skip ahead to the 10-minute catch-up after this long (real ms). */
  catchUpAfterMs?: number;
}

export const TOUR: TourStep[] = [
  {
    caption:
      "Two apps one company uses: the sales team's CRM and the delivery team's project boards. Every deal is in both, and the sync in between keeps them matching.",
    readMs: 6_500,
  },
  {
    caption:
      "Someone changes a deal's amount in the CRM. The CRM tells the sync, which reads the deal and copies the new amount to the boards.",
    run(world) {
      const p = pickPair(world);
      if (p) world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount") });
    },
    readMs: 6_500,
  },
  { caption: `Failure 1 of 5. ${story("twice").watch}`, run: story("twice").run, readMs: 8_000 },
  { caption: `Failure 2 of 5. ${story("both").watch}`, run: story("both").run, readMs: 9_000 },
  {
    caption: `Failure 3 of 5. ${story("lose-answer").watch}`,
    run: story("lose-answer").run,
    readMs: 16_000,
  },
  {
    caption: `Failure 4 of 5. ${story("busy").watch} (The clock runs 10 times faster for this one.)`,
    run: story("busy").run,
    speed: 10,
    readMs: 10_000,
  },
  {
    caption:
      "Failure 5 of 5. A close date changes on the boards, but the update never arrives. The row stays different until the catch-up that runs every 10 minutes. Skipping ahead to it.",
    run: story("lose-update").run,
    readMs: 9_000,
    catchUpAfterMs: 3_500,
  },
  {
    caption:
      "Five failures. Nothing lost, nothing doubled. Your turn: click any row to change a deal, or break something below.",
    readMs: 0,
  },
];
