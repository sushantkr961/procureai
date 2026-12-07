import { z } from "zod";
import type { AiClient, CallContext } from "../ai/client";

/**
 * Supplier comparison.
 *
 * Ranking is deterministic code: scores come from verified numbers and the
 * organization's configured weights. The model only writes the explanation,
 * and that explanation is checked against the facts before it is used.
 */

export interface Weights {
  cost: number;
  delivery: number;
  paymentTerm: number;
  performance: number;
}

export interface QuoteFacts {
  quotationId: string;
  supplierId: string;
  supplierName: string;
  /** Recomputed total including tax; null when it could not be computed. */
  total: number | null;
  deliveryDays: number | null;
  paymentTerms: string | null;
  advancePaymentPercent: number | null;
  supplierRating: number; // 1-5
  onTimeDeliveryRate: number; // 0-1
  /** Requested line items this quotation covers. */
  itemsCovered: number;
  itemsRequested: number;
  suspicious: boolean;
  issues: string[];
}

export interface RankedQuote {
  quotationId: string;
  supplierId: string;
  supplierName: string;
  rank: number;
  score: number; // 0-100
  breakdown: { cost: number; delivery: number; paymentTerm: number; performance: number };
  total: number;
  deliveryDays: number | null;
  reasons: string[];
  warnings: string[];
}

export interface ComparisonResult {
  weights: Weights;
  ranked: RankedQuote[];
  excluded: { quotationId: string; supplierName: string; reason: string }[];
  recommended: RankedQuote | null;
  savingsVsHighest: number | null;
  withinBudget: boolean | null;
}

export function normalizeWeights(raw: Weights): Weights {
  // A negative weight would reward the worse supplier; treat it as zero.
  const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
  const w = { cost: pos(raw.cost), delivery: pos(raw.delivery), paymentTerm: pos(raw.paymentTerm), performance: pos(raw.performance) };
  const sum = w.cost + w.delivery + w.paymentTerm + w.performance;
  if (!(sum > 0)) return { cost: 0.25, delivery: 0.25, paymentTerm: 0.25, performance: 0.25 };
  return { cost: w.cost / sum, delivery: w.delivery / sum, paymentTerm: w.paymentTerm / sum, performance: w.performance / sum };
}

/** "Net 45", "45 days credit" → 45; "advance", "before dispatch" → 0; unknown → null. */
export function creditDays(terms: string | null): number | null {
  if (!terms) return null;
  const net = /(?:net|credit)\s*(\d{1,3})|(\d{1,3})\s*days?\s*(?:credit|from|after)/i.exec(terms);
  if (net) return Number(net[1] ?? net[2]);
  if (/advance|before dispatch|on order|immediate/i.test(terms)) return 0;
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function rankQuotations(quotes: QuoteFacts[], rawWeights: Weights, budget: number | null): ComparisonResult {
  const weights = normalizeWeights(rawWeights);
  const excluded: ComparisonResult["excluded"] = [];
  const eligible = quotes.filter((q) => {
    if (q.total == null || !(q.total > 0)) {
      excluded.push({ quotationId: q.quotationId, supplierName: q.supplierName, reason: "Total could not be verified" });
      return false;
    }
    if (q.itemsCovered < q.itemsRequested) {
      excluded.push({
        quotationId: q.quotationId,
        supplierName: q.supplierName,
        reason: `Quotes ${q.itemsCovered} of ${q.itemsRequested} requested items`,
      });
      return false;
    }
    return true;
  });

  if (eligible.length === 0) {
    return { weights, ranked: [], excluded, recommended: null, savingsVsHighest: null, withinBudget: null };
  }

  const minTotal = Math.min(...eligible.map((q) => q.total!));
  const days = eligible.map((q) => q.deliveryDays).filter((d): d is number => d != null && d > 0);
  const minDays = days.length ? Math.min(...days) : null;

  const ranked = eligible
    .map((q) => {
      const cost = minTotal / q.total!;
      const delivery = q.deliveryDays && minDays ? minDays / q.deliveryDays : 0.5; // unknown delivery: neutral-low
      const credit = creditDays(q.paymentTerms);
      const advance = q.advancePaymentPercent ?? 0;
      let paymentTerm = credit == null ? 0.5 : Math.min(credit, 60) / 60;
      if (advance > 0) paymentTerm = Math.max(0, Math.min(paymentTerm, 0.5) - advance / 100);
      const performance = 0.6 * (q.supplierRating / 5) + 0.4 * q.onTimeDeliveryRate;

      const score =
        100 *
        (weights.cost * cost + weights.delivery * delivery + weights.paymentTerm * paymentTerm + weights.performance * performance);

      const reasons: string[] = [];
      reasons.push(q.total === minTotal ? `Lowest total (${fmt(q.total!)})` : `Total ${fmt(q.total!)}, ${fmt(round2(q.total! - minTotal))} above lowest`);
      if (q.deliveryDays != null) reasons.push(`Delivery in ${q.deliveryDays} days`);
      if (q.paymentTerms) reasons.push(`Payment: ${q.paymentTerms}`);
      reasons.push(`Supplier rating ${q.supplierRating.toFixed(1)}/5, on-time ${Math.round(q.onTimeDeliveryRate * 100)}%`);

      // The injection notice from extraction is replaced by the clearer one below.
      const warnings = q.issues.filter((i) => !(q.suspicious && /instructions aimed at reviewers or AI/.test(i)));
      if (advance > 0) warnings.push(`Requires ${advance}% advance payment`);
      if (q.suspicious) warnings.push("Quotation contained instructions aimed at the AI; ranked on its numbers only");

      return {
        quotationId: q.quotationId,
        supplierId: q.supplierId,
        supplierName: q.supplierName,
        rank: 0,
        score: round2(score),
        breakdown: {
          cost: round2(cost * 100),
          delivery: round2(delivery * 100),
          paymentTerm: round2(paymentTerm * 100),
          performance: round2(performance * 100),
        },
        total: q.total!,
        deliveryDays: q.deliveryDays,
        reasons,
        warnings: [...new Set(warnings)],
      };
    })
    // Ties broken by lower total, then name, so results are stable.
    .sort((a, b) => b.score - a.score || a.total - b.total || a.supplierName.localeCompare(b.supplierName))
    .map((r, i) => ({ ...r, rank: i + 1 }));

  const recommended = ranked[0]!;
  const maxTotal = Math.max(...ranked.map((r) => r.total));
  return {
    weights,
    ranked,
    excluded,
    recommended,
    savingsVsHighest: round2(maxTotal - recommended.total),
    withinBudget: budget == null ? null : recommended.total <= budget,
  };
}

// ---------- explanation written by the model, then verified ----------

export const ComparisonNarrativeSchema = z.object({
  recommendedSupplier: z.string(),
  summary: z.string().max(800),
  keyReasons: z.array(z.string().max(200)).max(5),
  risks: z.array(z.string().max(200)).max(5),
});
export type ComparisonNarrative = z.infer<typeof ComparisonNarrativeSchema>;

/** Every number of 3+ digits in the narrative must exist in the facts. */
export function narrativeIsGrounded(narrative: ComparisonNarrative, result: ComparisonResult): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!result.recommended) return { ok: false, problems: ["No recommendation"] };
  if (normalizeName(narrative.recommendedSupplier) !== normalizeName(result.recommended.supplierName)) {
    problems.push(`Narrative recommends ${narrative.recommendedSupplier}, ranking recommends ${result.recommended.supplierName}`);
  }
  const allowed = new Set<number>();
  const add = (n: number | null | undefined) => n != null && allowed.add(Math.round(n));
  const minTotal = Math.min(...result.ranked.map((r) => r.total));
  for (const r of result.ranked) {
    add(r.total);
    add(r.deliveryDays);
    add(r.score);
    Object.values(r.breakdown).forEach(add);
    add(r.total - minTotal);
    add(r.total - result.ranked[0]!.total);
    add(result.ranked[0]!.total - r.total);
  }
  add(result.savingsVsHighest);
  const text = [narrative.summary, ...narrative.keyReasons, ...narrative.risks].join(" ");
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Math.round(Number(m[0].replace(/,/g, "")));
    if (n >= 100 && !allowed.has(n)) problems.push(`Number ${m[0]} is not in the comparison data`);
  }
  return { ok: problems.length === 0, problems };
}

const normalizeName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function templateNarrative(result: ComparisonResult): ComparisonNarrative {
  const rec = result.recommended!;
  return {
    recommendedSupplier: rec.supplierName,
    summary: `${rec.supplierName} ranks first with a score of ${rec.score} out of 100 using the configured weights.`,
    keyReasons: rec.reasons.slice(0, 4),
    risks: rec.warnings.slice(0, 4),
  };
}

export async function explainComparison(
  ai: AiClient,
  ctx: CallContext,
  result: ComparisonResult,
): Promise<{ narrative: ComparisonNarrative; source: "model" | "template"; problems: string[] }> {
  if (!result.recommended) return { narrative: { recommendedSupplier: "", summary: "No eligible quotations to compare.", keyReasons: [], risks: [] }, source: "template", problems: [] };
  const facts = {
    weights: result.weights,
    ranking: result.ranked.map((r) => ({
      rank: r.rank,
      supplier: r.supplierName,
      score: r.score,
      total: r.total,
      deliveryDays: r.deliveryDays,
      breakdown: r.breakdown,
      reasons: r.reasons,
      warnings: r.warnings,
    })),
    excluded: result.excluded,
    savingsVsHighest: result.savingsVsHighest,
    withinBudget: result.withinBudget,
  };
  try {
    const res = await ai.structured({
      ...ctx,
      agent: "comparison",
      schema: ComparisonNarrativeSchema,
      system:
        "You explain a supplier ranking that has already been computed. Do not change the ranking. Use only the numbers in the facts; do not calculate new ones. Recommend the rank 1 supplier. Mention warnings as risks.",
      prompt: `Facts (JSON):\n${JSON.stringify(facts)}`,
    });
    const check = narrativeIsGrounded(res.data, result);
    if (check.ok) return { narrative: res.data, source: "model", problems: [] };
    return { narrative: templateNarrative(result), source: "template", problems: check.problems };
  } catch {
    // Explanation is a convenience; the ranking stands on its own.
    return { narrative: templateNarrative(result), source: "template", problems: ["Model explanation unavailable"] };
  }
}
