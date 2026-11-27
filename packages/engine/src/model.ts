import type {
  BoardField,
  BoardItem,
  BoardItemInput,
  CrmChanges,
  CrmDeal,
  CrmDealInput,
  CrmField,
} from "./apis.js";
import type { AppName } from "./http.js";

/** A deal in the engine's own terms, so the two apps' formats are compared like for like. */
export interface Deal {
  name: string;
  /** Minor units. */
  amount: number;
  stage: Stage;
  /** YYYY-MM-DD. */
  closeDate: string;
  /** A person key from the mapping. */
  owner: string;
}

export const FIELDS = ["name", "amount", "stage", "closeDate", "owner"] as const;
export type Field = (typeof FIELDS)[number];

export const STAGES = ["new", "qualified", "proposal", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];

export const FIELD_LABEL: Record<Field, string> = {
  name: "name",
  amount: "amount",
  stage: "stage",
  closeDate: "close date",
  owner: "owner",
};

export const CRM_FIELD_OF: Record<Field, CrmField> = {
  name: "title",
  amount: "value",
  stage: "stageId",
  closeDate: "closesOn",
  owner: "ownerId",
};

export const BOARD_FIELD_OF: Record<Field, BoardField> = {
  name: "name",
  amount: "deal_value",
  stage: "status",
  closeDate: "due",
  owner: "person",
};

export interface Person {
  key: string;
  crmUserId: string;
  boardsName: string;
}

/** How values translate between the apps. Status labels can be renamed on the boards. */
export interface Mapping {
  currency: string;
  crmStage: Record<Stage, string>;
  boardsLabel: Record<Stage, string>;
  people: Person[];
}

export const DEFAULT_MAPPING: Mapping = {
  currency: "MYR",
  crmStage: {
    new: "stg_new",
    qualified: "stg_qualified",
    proposal: "stg_proposal",
    won: "stg_won",
    lost: "stg_lost",
  },
  boardsLabel: {
    new: "New",
    qualified: "Qualified",
    proposal: "Proposal",
    won: "Won",
    lost: "Lost",
  },
  people: [
    { key: "aisha", crmUserId: "usr_aisha", boardsName: "Aisha Rahman" },
    { key: "daniel", crmUserId: "usr_daniel", boardsName: "Daniel Tan" },
    { key: "meiling", crmUserId: "usr_meiling", boardsName: "Mei Ling Wong" },
    { key: "ravi", crmUserId: "usr_ravi", boardsName: "Ravi Kumar" },
  ],
};

/** A value one app holds that the mapping can't translate. The record waits for a person. */
export class MappingError extends Error {
  constructor(
    readonly app: AppName,
    readonly field: Field,
    readonly value: string,
  ) {
    super(`${app} ${field} "${value}" has no mapping`);
    this.name = "MappingError";
  }
}

// ---------- Amounts ----------

export function formatAmount(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Parses "12000", "12000.5" or "12,000.50" into minor units, without floating point. */
export function parseAmount(text: string): number | null {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.replaceAll(",", "").trim());
  if (!m) return null;
  const minor = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -minor : minor;
}

// ---------- Translation ----------

function invert(record: Record<Stage, string>, value: string): Stage | undefined {
  return (Object.keys(record) as Stage[]).find((stage) => record[stage] === value);
}

function crmValue(deal: Pick<CrmDeal, CrmField>, field: Field, m: Mapping): Deal[Field] {
  switch (field) {
    case "name":
      return deal.title.trim();
    case "amount":
      return deal.value.amount;
    case "stage": {
      const stage = invert(m.crmStage, deal.stageId);
      if (!stage) throw new MappingError("crm", "stage", deal.stageId);
      return stage;
    }
    case "closeDate":
      return deal.closesOn;
    case "owner": {
      const person = m.people.find((p) => p.crmUserId === deal.ownerId);
      if (!person) throw new MappingError("crm", "owner", deal.ownerId);
      return person.key;
    }
  }
}

function boardsValue(item: BoardItem, field: Field, m: Mapping): Deal[Field] {
  switch (field) {
    case "name":
      return item.name.trim();
    case "amount": {
      const minor = parseAmount(item.columns.deal_value);
      if (minor === null) throw new MappingError("boards", "amount", item.columns.deal_value);
      return minor;
    }
    case "stage": {
      const stage = invert(m.boardsLabel, item.columns.status);
      if (!stage) throw new MappingError("boards", "stage", item.columns.status);
      return stage;
    }
    case "closeDate":
      return item.columns.due;
    case "owner": {
      const person = m.people.find((p) => p.boardsName === item.columns.person);
      if (!person) throw new MappingError("boards", "owner", item.columns.person);
      return person.key;
    }
  }
}

function build(read: (field: Field) => Deal[Field]): Deal {
  return {
    name: read("name") as string,
    amount: read("amount") as number,
    stage: read("stage") as Stage,
    closeDate: read("closeDate") as string,
    owner: read("owner") as string,
  };
}

export function fromCrm(deal: CrmDeal, m: Mapping): Deal {
  return build((field) => crmValue(deal, field, m));
}

export function fromBoards(item: BoardItem, m: Mapping): Deal {
  return build((field) => boardsValue(item, field, m));
}

export function fromApp(app: AppName, record: CrmDeal | BoardItem, m: Mapping): Deal {
  return app === "crm" ? fromCrm(record as CrmDeal, m) : fromBoards(record as BoardItem, m);
}

function personFor(key: string, m: Mapping): Person {
  const person = m.people.find((p) => p.key === key);
  if (!person) throw new Error(`unknown person ${key}`);
  return person;
}

export function toCrmInput(values: Partial<Deal>, m: Mapping): CrmDealInput {
  const input: CrmDealInput = {};
  if (values.name !== undefined) input.title = values.name;
  if (values.amount !== undefined) input.value = { amount: values.amount, currency: m.currency };
  if (values.stage !== undefined) input.stageId = m.crmStage[values.stage];
  if (values.closeDate !== undefined) input.closesOn = values.closeDate;
  if (values.owner !== undefined) input.ownerId = personFor(values.owner, m).crmUserId;
  return input;
}

export function toBoardsInput(values: Partial<Deal>, m: Mapping): BoardItemInput {
  const columns: BoardItemInput["columns"] = {};
  if (values.amount !== undefined) columns.deal_value = formatAmount(values.amount);
  if (values.stage !== undefined) columns.status = m.boardsLabel[values.stage];
  if (values.closeDate !== undefined) columns.due = values.closeDate;
  if (values.owner !== undefined) columns.person = personFor(values.owner, m).boardsName;
  const input: BoardItemInput = {};
  if (values.name !== undefined) input.name = values.name;
  if (Object.keys(columns).length > 0) input.columns = columns;
  return input;
}

export function toAppInput(
  app: AppName,
  values: Partial<Deal>,
  m: Mapping,
): CrmDealInput | BoardItemInput {
  return app === "crm" ? toCrmInput(values, m) : toBoardsInput(values, m);
}

/** The values a webhook carries, in the engine's terms. Used only when fresh reads are off. */
export function changesFromCrm(changes: CrmChanges, m: Mapping): Partial<Deal> {
  const full = changes as Pick<CrmDeal, CrmField>;
  const out: Partial<Deal> = {};
  for (const field of FIELDS) {
    if (changes[CRM_FIELD_OF[field]] !== undefined) {
      (out as Record<Field, unknown>)[field] = crmValue(full, field, m);
    }
  }
  return out;
}

export function changesFromBoards(changes: BoardItemInput, m: Mapping): Partial<Deal> {
  const out: Partial<Deal> = {};
  const item = {
    name: changes.name ?? "",
    columns: { status: "", deal_value: "0", due: "", person: "", crm_id: "", ...changes.columns },
  } as BoardItem;
  for (const field of FIELDS) {
    const present =
      field === "name"
        ? changes.name !== undefined
        : changes.columns?.[BOARD_FIELD_OF[field] as keyof BoardItem["columns"]] !== undefined;
    if (present) (out as Record<Field, unknown>)[field] = boardsValue(item, field, m);
  }
  return out;
}

/** When a field last changed in an app, as the app reports it. */
export function fieldTime(app: AppName, record: CrmDeal | BoardItem, field: Field): number {
  return app === "crm"
    ? (record as CrmDeal).fieldTimes[CRM_FIELD_OF[field]]
    : (record as BoardItem).fieldTimes[BOARD_FIELD_OF[field]];
}

export function describeValue(field: Field, value: Deal[Field], m: Mapping): string {
  switch (field) {
    case "amount": {
      const [whole = "0", fraction = "00"] = formatAmount(value as number).split(".");
      const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return `RM ${grouped}${fraction === "00" ? "" : `.${fraction}`}`;
    }
    case "stage":
      return m.boardsLabel[value as Stage] ?? String(value);
    case "owner":
      return m.people.find((p) => p.key === value)?.boardsName ?? String(value);
    case "closeDate": {
      const [y, mo, d] = String(value).split("-").map(Number);
      const month = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ][(mo ?? 0) - 1];
      return month && y && d ? `${d} ${month} ${y}` : String(value);
    }
    default:
      return String(value);
  }
}
