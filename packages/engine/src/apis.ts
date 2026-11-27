/**
 * The two apps' APIs, as the engine sees them. Both are invented, but behave like real SaaS
 * APIs: different field names and formats, webhooks that can repeat or arrive late, pagination,
 * rate limits, search that lags behind writes, and conditional updates (If-Match).
 */

// ---------- The sales CRM ----------

export const CRM_FIELDS = ["title", "value", "stageId", "closesOn", "ownerId"] as const;
export type CrmField = (typeof CRM_FIELDS)[number];

export interface CrmDeal {
  id: string;
  title: string;
  /** Minor units (sen): RM 12,000.00 is 1200000. */
  value: { amount: number; currency: string };
  stageId: string;
  /** A calendar date, YYYY-MM-DD. */
  closesOn: string;
  ownerId: string;
  /** A custom property holding the linked board item, set when a deal is created from the boards. */
  boardsItemId: string | null;
  archived: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
  /** When each field last changed. */
  fieldTimes: Record<CrmField, number>;
}

export interface CrmDealInput {
  title?: string;
  value?: { amount: number; currency: string };
  stageId?: string;
  closesOn?: string;
  ownerId?: string;
  boardsItemId?: string | null;
}

export type CrmChanges = Partial<Pick<CrmDeal, CrmField>>;

export interface CrmEvent {
  eventId: string;
  type: "deal.created" | "deal.updated" | "deal.deleted";
  dealId: string;
  occurredAt: number;
  /** The fields this save wrote, with their new values. Saves that change nothing still send an event. */
  changes: CrmChanges;
}

// ---------- The project boards ----------

export const BOARD_COLUMNS = ["status", "deal_value", "due", "person"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];
export type BoardField = "name" | BoardColumn;

export interface BoardColumns {
  /** One of the board's status labels. */
  status: string;
  /** A decimal string with two places, e.g. "12000.00". */
  deal_value: string;
  due: string;
  /** A person's display name. */
  person: string;
  /** A hidden text column holding the CRM deal id. Empty for items people create on the board. */
  crm_id: string;
}

export interface BoardItem {
  id: string;
  name: string;
  columns: BoardColumns;
  archived: boolean;
  version: number;
  createdAt: number;
  updatedAt: number;
  fieldTimes: Record<BoardField, number>;
}

export interface BoardItemInput {
  name?: string;
  columns?: Partial<BoardColumns>;
}

export interface BoardEvent {
  eventId: string;
  type: "item.created" | "item.updated" | "item.archived";
  itemId: string;
  occurredAt: number;
  changes: BoardItemInput;
}

// ---------- Shared ----------

export interface Page<T> {
  results: T[];
  next: string | null;
}

export interface ApiError {
  error: string;
  message: string;
}
