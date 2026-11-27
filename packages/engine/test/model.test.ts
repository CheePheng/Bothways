import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BoardItem, CrmDeal } from "../src/apis.js";
import {
  DEFAULT_MAPPING,
  type Deal,
  formatAmount,
  fromBoards,
  fromCrm,
  MappingError,
  parseAmount,
  STAGES,
  toBoardsInput,
  toCrmInput,
} from "../src/model.js";

const deal = fc.record({
  name: fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim() === s && s.length > 0),
  amount: fc.integer({ min: 0, max: 10_000_000_000 }),
  stage: fc.constantFrom(...STAGES),
  closeDate: fc
    .date({ min: new Date("2020-01-01"), max: new Date("2035-12-31"), noInvalidDate: true })
    .map((d) => d.toISOString().slice(0, 10)),
  owner: fc.constantFrom(...DEFAULT_MAPPING.people.map((p) => p.key)),
}) as fc.Arbitrary<Deal>;

function asCrm(values: Deal): CrmDeal {
  const input = toCrmInput(values, DEFAULT_MAPPING);
  return {
    id: "D-1",
    title: input.title!,
    value: input.value!,
    stageId: input.stageId!,
    closesOn: input.closesOn!,
    ownerId: input.ownerId!,
    boardsItemId: null,
    archived: false,
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    fieldTimes: { title: 0, value: 0, stageId: 0, closesOn: 0, ownerId: 0 },
  };
}

function asItem(values: Deal): BoardItem {
  const input = toBoardsInput(values, DEFAULT_MAPPING);
  return {
    id: "I-1",
    name: input.name!,
    columns: {
      status: input.columns!.status!,
      deal_value: input.columns!.deal_value!,
      due: input.columns!.due!,
      person: input.columns!.person!,
      crm_id: "",
    },
    archived: false,
    version: 1,
    createdAt: 0,
    updatedAt: 0,
    fieldTimes: { name: 0, status: 0, deal_value: 0, due: 0, person: 0 },
  };
}

describe("amounts", () => {
  it("round-trips any amount in minor units without floating point", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e12, max: 1e12 }), (minor) => {
        expect(parseAmount(formatAmount(minor))).toBe(minor);
      }),
    );
  });

  it("reads what people type", () => {
    expect(parseAmount("12,000.5")).toBe(1_200_050);
    expect(parseAmount("12000")).toBe(1_200_000);
    expect(parseAmount("0.07")).toBe(7);
    expect(parseAmount("twelve")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
  });
});

describe("translation between the apps", () => {
  it("reads back the same deal from either app's format", () => {
    fc.assert(
      fc.property(deal, (values) => {
        expect(fromCrm(asCrm(values), DEFAULT_MAPPING)).toEqual(values);
        expect(fromBoards(asItem(values), DEFAULT_MAPPING)).toEqual(values);
      }),
    );
  });

  it("reports a status label with no matching stage", () => {
    const item = asItem({
      name: "Kestrel Logistics renewal",
      amount: 100,
      stage: "proposal",
      closeDate: "2026-12-01",
      owner: "aisha",
    });
    item.columns.status = "Proposal sent";
    expect(() => fromBoards(item, DEFAULT_MAPPING)).toThrow(MappingError);
  });
});
