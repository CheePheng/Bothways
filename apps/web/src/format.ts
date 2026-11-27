import { type Deal, describeValue, type Field, type Mapping } from "@bothways/engine";

const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kuala_Lumpur",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kuala_Lumpur", weekday: "short" });

/** The simulated clock, in Kuala Lumpur time. */
export function clock(t: number): string {
  return TIME.format(t);
}

export function clockWithDay(t: number): string {
  return `${DAY.format(t)} ${TIME.format(t)}`;
}

const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function shortDate(iso: string): string {
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) ? iso : SHORT_DATE.format(t);
}

/** RM 12,000 rather than 1200000 sen. */
export function money(minor: number): string {
  return describeValue("amount", minor, {
    people: [],
    boardsLabel: {},
    crmStage: {},
    currency: "MYR",
  } as unknown as Mapping);
}

export function value(field: Field, deal: Deal, m: Mapping): string {
  if (field === "closeDate") return shortDate(deal.closeDate);
  return describeValue(field, deal[field], m);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-MY")} ${n === 1 ? one : many}`;
}
