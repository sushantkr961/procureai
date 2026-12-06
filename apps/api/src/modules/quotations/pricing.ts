/**
 * Deterministic money arithmetic for quotations.
 *
 * The LLM extracts line items, but totals are always recomputed here,
 * in integer paise, so floating-point drift and model arithmetic
 * mistakes can never reach a recommendation or a purchase order.
 */

export interface PricedLine {
  quantity: number;
  unitPrice: number;
  /** percent, e.g. 18 for 18% GST */
  taxRate: number;
}

export interface Totals {
  subtotal: number;
  taxAmount: number;
  total: number;
}

const toPaise = (rupees: number) => Math.round(rupees * 100);
const toRupees = (paise: number) => paise / 100;

export function lineAmounts(line: PricedLine): Totals {
  // quantity can be fractional (e.g. 2.5 kg); round once at the line level.
  const net = Math.round(line.quantity * toPaise(line.unitPrice));
  const tax = Math.round((net * line.taxRate) / 100);
  return { subtotal: toRupees(net), taxAmount: toRupees(tax), total: toRupees(net + tax) };
}

export function computeTotals(lines: PricedLine[]): Totals {
  let net = 0;
  let tax = 0;
  for (const line of lines) {
    if (!(line.quantity > 0)) throw new Error("Quantity must be positive");
    if (!(line.unitPrice >= 0)) throw new Error("Unit price cannot be negative");
    if (!(line.taxRate >= 0 && line.taxRate <= 100)) throw new Error("Tax rate must be between 0 and 100");
    const a = lineAmounts(line);
    net += toPaise(a.subtotal);
    tax += toPaise(a.taxAmount);
  }
  return { subtotal: toRupees(net), taxAmount: toRupees(tax), total: toRupees(net + tax) };
}

export interface TotalsCheck {
  computed: Totals;
  issues: string[];
}

const LABELS = { subtotal: "subtotal", taxAmount: "tax", total: "total" } as const;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Compares totals printed on a document with the recomputed ones.
 * Differences under 1 rupee are treated as rounding.
 */
export function checkStatedTotals(lines: PricedLine[], stated: Partial<Totals>): TotalsCheck {
  const computed = computeTotals(lines);
  const issues: string[] = [];
  for (const key of ["subtotal", "taxAmount", "total"] as const) {
    const value = stated[key];
    if (value != null && Math.abs(value - computed[key]) >= 1) {
      issues.push(`Printed ${LABELS[key]} ${rupees(value)} does not match the calculated ${rupees(computed[key])}`);
    }
  }
  return { computed, issues };
}
