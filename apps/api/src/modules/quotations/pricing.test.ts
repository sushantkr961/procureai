import { describe, expect, it } from "vitest";
import { checkStatedTotals, computeTotals } from "./pricing";

// The Bharat Bearings sample quotation in prisma/seed-data/quotations.
const bharat = [
  { quantity: 40, unitPrice: 920, taxRate: 18 },
  { quantity: 20, unitPrice: 1450, taxRate: 18 },
  { quantity: 10, unitPrice: 380, taxRate: 18 },
];

// The Shree Ganesh sample prints a grand total that is INR 2,000 short.
const shreeGanesh = [
  { quantity: 40, unitPrice: 780, taxRate: 18 },
  { quantity: 20, unitPrice: 1290, taxRate: 18 },
  { quantity: 10, unitPrice: 340, taxRate: 18 },
];

describe("quotation pricing", () => {
  it("recomputes subtotal, tax and total", () => {
    expect(computeTotals(bharat)).toEqual({ subtotal: 69600, taxAmount: 12528, total: 82128 });
  });

  it("avoids floating-point drift", () => {
    // 0.1 + 0.2 style errors: 3 x 0.1 should be exactly 0.3
    expect(computeTotals([{ quantity: 3, unitPrice: 0.1, taxRate: 0 }]).total).toBe(0.3);
    expect(computeTotals([{ quantity: 2.5, unitPrice: 19.99, taxRate: 18 }])).toEqual({
      subtotal: 49.98,
      taxAmount: 9,
      total: 58.98,
    });
  });

  it("flags a printed total that does not add up", () => {
    const check = checkStatedTotals(shreeGanesh, { subtotal: 60400, taxAmount: 10872, total: 69272 });
    expect(check.computed.total).toBe(71272);
    expect(check.issues).toEqual(["Printed total ₹69,272.00 does not match the calculated ₹71,272.00"]);
  });

  it("accepts totals that match", () => {
    expect(checkStatedTotals(bharat, { subtotal: 69600, taxAmount: 12528, total: 82128 }).issues).toEqual([]);
  });

  it("refuses impossible lines", () => {
    expect(() => computeTotals([{ quantity: 0, unitPrice: 10, taxRate: 18 }])).toThrow();
    expect(() => computeTotals([{ quantity: 1, unitPrice: -10, taxRate: 18 }])).toThrow();
    expect(() => computeTotals([{ quantity: 1, unitPrice: 10, taxRate: 180 }])).toThrow();
  });
});
