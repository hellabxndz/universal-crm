import { describe, expect, it } from "vitest";
import { leadValueByCurrency, summarizePipeline } from "@/lib/sales/pipeline-summary";

describe("visible lead metrics", () => {
  it("handles an empty pipeline without inventing an estimate", () => {
    expect(summarizePipeline([], "2027-01-01")).toEqual({
      count: 0, values: [], valued: 0, unassigned: 0, due: 0, overdue: 0,
    });
  });

  it("keeps currencies separate and zero estimates distinct from missing ones", () => {
    expect(leadValueByCurrency([
      { currency: "USD", valueCents: 10000 },
      { currency: "USD", valueCents: 2500 },
      { currency: "EUR", valueCents: 0 },
      { currency: "GBP", valueCents: null },
    ])).toEqual([["EUR", 0], ["USD", 12500]]);
  });

  it("uses date-only follow-up deadlines and counts only visible leads", () => {
    const leads = [
      { currency: "USD", valueCents: 10000, assignedTo: null, nextDue: "2026-12-31" },
      { currency: "USD", valueCents: 0, assignedTo: "a", nextDue: "2027-01-01" },
      { currency: "USD", valueCents: null, assignedTo: "b", nextDue: "2027-01-02" },
      { currency: "CAD", valueCents: 4000, assignedTo: null, nextDue: null },
    ];
    expect(summarizePipeline(leads, "2027-01-01")).toEqual({
      count: 4, values: [["CAD", 4000], ["USD", 10000]], valued: 3, unassigned: 2, due: 2, overdue: 1,
    });
  });
});
