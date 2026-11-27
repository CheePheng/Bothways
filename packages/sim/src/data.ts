import { type Deal, type Mapping, STAGES, type Stage } from "@bothways/engine";
import type { Rng } from "./rng.js";

/** Invented customers. Any likeness to a real business is a coincidence. */
const CUSTOMERS = [
  "Kestrel Logistics",
  "Bayview Dental",
  "Lantern Coffee Co.",
  "Orchid Freight",
  "Harbourline Clinics",
  "Pinewood Learning",
  "Redhill Motors",
  "Cendana Hotels",
  "Tidewater Foods",
  "Sungai Fresh Market",
  "Paperkite Studio",
  "Bluestone Builders",
  "Meranti Furniture",
  "Northgate Pharmacy",
  "Saffron Kitchen",
  "Copperleaf Insurance",
  "Riverbend Vets",
  "Selasih Apparel",
  "Juniper Solar",
  "Kampung Craft Beer",
  "Silverline Couriers",
  "Fernhill Nurseries",
  "Ironbark Fitness",
  "Starfruit Media",
];

const DEALS = [
  "renewal",
  "pilot",
  "rollout",
  "expansion",
  "support plan",
  "upgrade",
  "new site",
  "annual contract",
];

const STAGE_WEIGHTS: [Stage, number][] = [
  ["new", 3],
  ["qualified", 3],
  ["proposal", 3],
  ["won", 1],
  ["lost", 1],
];

export function dealName(rng: Rng): string {
  return `${rng.pick(CUSTOMERS)} ${rng.pick(DEALS)}`;
}

export function randomStage(rng: Rng, not?: Stage): Stage {
  const options = STAGE_WEIGHTS.filter(([s]) => s !== not);
  const total = options.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng.next() * total;
  for (const [stage, weight] of options) {
    roll -= weight;
    if (roll < 0) return stage;
  }
  return options.at(-1)?.[0] ?? STAGES[0];
}

/** Amounts are whole multiples of RM 500, in sen. */
export function randomAmount(rng: Rng): number {
  return rng.int(10, 500) * 50_000;
}

export function dateFrom(now: number, days: number): string {
  return new Date(now + days * 86_400_000).toISOString().slice(0, 10);
}

export function randomDeal(rng: Rng, now: number, mapping: Mapping): Deal {
  return {
    name: dealName(rng),
    amount: randomAmount(rng),
    stage: randomStage(rng),
    closeDate: dateFrom(now, rng.int(7, 120)),
    owner: rng.pick(mapping.people).key,
  };
}

/** A different value for one field, as a person would type it. */
export function randomChange(
  rng: Rng,
  field: keyof Deal,
  current: Deal,
  now: number,
  mapping: Mapping,
) {
  switch (field) {
    case "name": {
      const plain = current.name.replace(/ \(v\d+\)$/, "");
      let name = current.name;
      while (name === current.name) name = `${plain} (v${rng.int(2, 9)})`;
      return name;
    }
    case "amount": {
      let amount = randomAmount(rng);
      while (amount === current.amount) amount = randomAmount(rng);
      return amount;
    }
    case "stage":
      return randomStage(rng, current.stage);
    case "closeDate": {
      let date = dateFrom(now, rng.int(7, 150));
      while (date === current.closeDate) date = dateFrom(now, rng.int(7, 150));
      return date;
    }
    case "owner": {
      const others = mapping.people.filter((p) => p.key !== current.owner);
      return rng.pick(others).key;
    }
  }
}
