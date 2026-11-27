import type { BoardItem, CrmDeal, Deal, Field } from "@bothways/engine";
import { fromCrm } from "@bothways/engine";
import { Rng, randomChange, randomDeal, type World } from "@bothways/sim";
import { SECOND } from "./sim";

const rng = new Rng("visitor");
let turn = 0;

/** A linked deal and item, taking turns so each situation uses a different row. */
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

/** A real-world problem a sync has to survive, staged on the demo. */
export interface Story {
  id: string;
  /** "What happens if…" plus this. */
  title: string;
  /** The situation, in one line. */
  situation: string;
  /** What Bothways does about it, shown once it runs. */
  outcome: string;
  /** Some only resolve at the next 10-minute check. */
  needsCatchUp?: boolean;
  run: (world: World) => void;
}

export const STORIES: Story[] = [
  {
    id: "both",
    title: "Two people edit the same deal",
    situation: "Sales changes the amount while delivery changes the status, at the same moment.",
    outcome:
      "Both edits were kept: the new amount and the new status. Where both people changed the same thing (the owner), the later edit won.",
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
    id: "down",
    title: "The project board goes offline",
    situation: "A deal is renamed while the board can't be reached, for two minutes.",
    outcome:
      "Bothways kept trying, waiting a little longer each time, and copied the change as soon as the board was back.",
    run(world) {
      world.outage("boards", 120 * SECOND);
      const p = pickPair(world);
      if (p) world.editInCrm(p.deal.id, { name: change(world, p.deal, "name") });
    },
  },
  {
    id: "lose-answer",
    title: "A save gets cut off",
    situation: "A new deal reaches the project board, but the board's reply never comes back.",
    outcome:
      "Bothways couldn't tell whether the deal was saved. Before trying again it looked on the board, found it, and linked it, so there's no duplicate.",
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
    title: "The board gets overloaded",
    situation: "It asks Bothways to wait 30 seconds, just as three deals change.",
    outcome:
      "Bothways paused everything it sends the board for 30 seconds, as asked, then caught up.",
    run(world) {
      world.busy("boards", 30 * SECOND);
      for (let i = 0; i < 3; i++) {
        const p = pickPair(world);
        if (p) world.editInCrm(p.deal.id, { stage: change(world, p.deal, "stage") });
      }
    },
  },
  {
    id: "rename",
    title: "Someone renames a status",
    situation: "On the board, “Proposal” becomes “Proposal sent”. Then a deal moves to Proposal.",
    outcome:
      "Bothways won't guess what the new name means. It holds the deal and asks you, under “Needs your decision”. Choose the matching status to finish.",
    run(world) {
      const proposal = world.mapping.boardsLabel.proposal;
      if (world.boards.options.labels.includes(proposal))
        world.renameLabel(proposal, `${proposal} sent`);
      for (let i = 0; i < 8; i++) {
        const p = pickPair(world);
        if (p && fromCrm(p.deal, world.mapping).stage !== "proposal") {
          world.editInCrm(p.deal.id, { stage: "proposal" });
          return;
        }
      }
    },
  },
  {
    id: "lose-update",
    title: "A change notice goes missing",
    situation: "A close date changes on the board, but the board never tells Bothways.",
    outcome:
      "The deal stays different until Bothways' 10-minute check finds the change and copies it. Fast-forward to see it fixed.",
    needsCatchUp: true,
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      world.faults.webhookDrop = 1;
      world.editOnBoards(p.item.id, { closeDate: change(world, p.deal, "closeDate") });
      world.faults.webhookDrop = 0;
    },
  },
  {
    id: "twice",
    title: "A notice arrives twice",
    situation: "A deal's amount changes, and the CRM sends the same notice two times.",
    outcome: "Bothways recognised the second notice and ignored it.",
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
    title: "Notices arrive out of order",
    situation: "A deal's amount changes twice, a second apart, and the older notice arrives last.",
    outcome:
      "Bothways always reads the deal as it is now, so the late notice couldn't bring back the old amount.",
    run(world) {
      const p = pickPair(world);
      if (!p) return;
      let held = false;
      world.faults.holdWebhook = (app, _type, recordId) => {
        if (held || app !== "crm" || recordId !== p.deal.id) return 0;
        held = true;
        return 7 * SECOND;
      };
      world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount") });
      world.sched.after(1 * SECOND, () => {
        const deal = world.crm.deals.get(p.deal.id);
        if (deal && !deal.archived)
          world.editInCrm(deal.id, { amount: change(world, deal, "amount") });
        world.faults.holdWebhook = null;
      });
    },
  },
  {
    id: "forge",
    title: "Someone sends a fake notice",
    situation: "An outsider tries to change a deal's amount to RM 13.",
    outcome: "The notice wasn't signed with the CRM's secret key, so Bothways ignored it.",
    run(world) {
      const p = pickPair(world);
      if (p) world.forge("crm", p.deal.id);
    },
  },
  {
    id: "crash",
    title: "Bothways restarts mid-copy",
    situation: "The sync stops for 20 seconds in the middle of copying a change.",
    outcome: "Its to-do list survives a restart, so it finished the copy when it came back.",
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
  /** Fast-forward to the 10-minute check after this long (real ms). */
  catchUpAfterMs?: number;
}

function ask(id: string): string {
  const s = story(id);
  return `What if ${s.title.charAt(0).toLowerCase()}${s.title.slice(1)}? ${s.outcome}`;
}

export const TOUR: TourStep[] = [
  {
    caption:
      "Meet the two apps. The sales team works in the CRM and the delivery team on the project board. Every deal is in both, and Bothways keeps them matching.",
    readMs: 7_000,
  },
  {
    caption:
      "A salesperson changes a deal's amount in the CRM. Bothways notices and copies it to the project board within seconds.",
    run(world) {
      const p = pickPair(world);
      if (p) world.editInCrm(p.deal.id, { amount: change(world, p.deal, "amount") });
    },
    readMs: 7_000,
  },
  { caption: ask("both"), run: story("both").run, readMs: 9_000 },
  { caption: ask("lose-answer"), run: story("lose-answer").run, readMs: 15_000 },
  {
    caption: `${ask("busy")} (The clock runs 10 times faster here.)`,
    run: story("busy").run,
    speed: 10,
    readMs: 10_000,
  },
  {
    caption:
      "What if a change notice goes missing? The deal stays different until the 10-minute check finds it. Fast-forwarding to it now.",
    run: story("lose-update").run,
    readMs: 9_000,
    catchUpAfterMs: 3_500,
  },
  {
    caption:
      "Nothing lost, nothing doubled. Now try the other situations below, or click any deal to change it yourself.",
    readMs: 0,
  },
];
