import { computeShift, type DayResult } from "./calc";
import type { Attendance, Category, MonthClosing, RatePeriod, Transaction } from "./types";
import { cents } from "./utils";

/** Monetary values are integer cents; durations are seconds. */
export interface Totals {
  days: number;
  totalSeconds: number;
  normalSeconds: number;
  ot1Seconds: number;
  ot2Seconds: number;
  normalPay: number;
  ot1Pay: number;
  ot2Pay: number;
  totalPay: number;
}

export const emptyTotals = (): Totals => ({
  days: 0,
  totalSeconds: 0,
  normalSeconds: 0,
  ot1Seconds: 0,
  ot2Seconds: 0,
  normalPay: 0,
  ot1Pay: 0,
  ot2Pay: 0,
  totalPay: 0,
});

export const otSeconds = (t: Pick<Totals, "ot1Seconds" | "ot2Seconds">) => t.ot1Seconds + t.ot2Seconds;
export const otPay = (t: Pick<Totals, "ot1Pay" | "ot2Pay">) => t.ot1Pay + t.ot2Pay;

/** Totals of a stored, completed attendance row. */
export function rowTotals(a: Attendance): Totals {
  return {
    days: 1,
    totalSeconds: a.total_seconds ?? 0,
    normalSeconds: a.normal_seconds ?? 0,
    ot1Seconds: a.ot1_seconds ?? 0,
    ot2Seconds: a.ot2_seconds ?? 0,
    normalPay: cents(a.normal_pay),
    ot1Pay: cents(a.ot1_pay),
    ot2Pay: cents(a.ot2_pay),
    totalPay: cents(a.total_pay),
  };
}

export function addTotals(a: Totals, b: Totals): Totals {
  return {
    days: a.days + b.days,
    totalSeconds: a.totalSeconds + b.totalSeconds,
    normalSeconds: a.normalSeconds + b.normalSeconds,
    ot1Seconds: a.ot1Seconds + b.ot1Seconds,
    ot2Seconds: a.ot2Seconds + b.ot2Seconds,
    normalPay: a.normalPay + b.normalPay,
    ot1Pay: a.ot1Pay + b.ot1Pay,
    ot2Pay: a.ot2Pay + b.ot2Pay,
    totalPay: a.totalPay + b.totalPay,
  };
}

export const isComplete = (a: Attendance) => a.check_out !== null && a.total_pay !== null;

/**
 * Sum of completed records (open shifts are excluded). A date can hold several
 * shifts, so `days` counts distinct dates, not records.
 */
export function summarize(rows: Attendance[]): Totals {
  const done = rows.filter(isComplete);
  const t = done.reduce((acc, r) => addTotals(acc, rowTotals(r)), emptyTotals());
  return { ...t, days: new Set(done.map((r) => r.work_date)).size };
}

/** Live estimate for an open shift (check-in until `now`). */
export function liveEstimate(row: Attendance, periods: RatePeriod[], now: Date): ReturnType<typeof computeShift> {
  if (row.check_out) return null;
  return computeShift(periods, row.work_date, row.check_in, now);
}

export function dayResultToTotals(r: DayResult): Totals {
  return {
    days: 1,
    totalSeconds: r.totalSeconds,
    normalSeconds: r.normalSeconds,
    ot1Seconds: r.ot1Seconds,
    ot2Seconds: r.ot2Seconds,
    normalPay: r.normalPay,
    ot1Pay: r.ot1Pay,
    ot2Pay: r.ot2Pay,
    totalPay: r.totalPay,
  };
}

function totalsBy(rows: Attendance[], keyOf: (date: string) => string): Map<string, Totals> {
  const groups = new Map<string, Attendance[]>();
  for (const r of rows) {
    const key = keyOf(r.work_date);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const m = new Map<string, Totals>();
  for (const [key, g] of groups) if (g.some(isComplete)) m.set(key, summarize(g));
  return m;
}

/** Totals per "YYYY-MM" for completed records. */
export function totalsByMonth(rows: Attendance[]): Map<string, Totals> {
  return totalsBy(rows, (d) => d.slice(0, 7));
}

export function totalsByYear(rows: Attendance[]): Map<string, Totals> {
  return totalsBy(rows, (d) => d.slice(0, 4));
}

// ---------------------------------------------------------------------------
// Financial aggregation
// ---------------------------------------------------------------------------

export interface CategoryStats {
  category: Category;
  allocated: number; // planned (sum of month allocations)
  deposits: number; // deposits
  withdrawals: number; // positive number
  transfersIn: number;
  transfersOut: number; // positive number
  adjustments: number; // signed
  balance: number; // actual balance = sum of all transactions
}

export function categoryStats(
  categories: Category[],
  closings: MonthClosing[],
  transactions: Transaction[],
  filter?: { month?: string; year?: string },
): CategoryStats[] {
  const inScope = (month: string) =>
    (!filter?.month || month.slice(0, 7) === filter.month) && (!filter?.year || month.slice(0, 4) === filter.year);

  return categories.map((category) => {
    const s: CategoryStats = {
      category,
      allocated: 0,
      deposits: 0,
      withdrawals: 0,
      transfersIn: 0,
      transfersOut: 0,
      adjustments: 0,
      balance: 0,
    };
    for (const c of closings) {
      if (!inScope(c.month)) continue;
      for (const a of c.month_allocations) if (a.category_id === category.id) s.allocated += cents(a.amount);
    }
    for (const t of transactions) {
      if (t.category_id !== category.id || !inScope(t.for_month)) continue;
      const v = cents(t.amount);
      s.balance += v;
      if (t.type === "deposit") s.deposits += v;
      else if (t.type === "withdrawal") s.withdrawals += -v;
      else if (t.type === "transfer_in") s.transfersIn += v;
      else if (t.type === "transfer_out") s.transfersOut += -v;
      else s.adjustments += v;
    }
    return s;
  });
}

/** Running balance per month for each category (actual money), keyed by YYYY-MM. */
export function balanceSeries(categories: Category[], transactions: Transaction[], months: string[]) {
  const byMonth = new Map<string, Map<string, number>>();
  for (const t of transactions) {
    const key = t.txn_date.slice(0, 7);
    const inner = byMonth.get(key) ?? new Map<string, number>();
    inner.set(t.category_id, (inner.get(t.category_id) ?? 0) + cents(t.amount));
    byMonth.set(key, inner);
  }
  const running = new Map<string, number>();
  // include everything before the first month in the window
  const first = months[0];
  for (const t of transactions) {
    if (first && t.txn_date.slice(0, 7) < first) {
      running.set(t.category_id, (running.get(t.category_id) ?? 0) + cents(t.amount));
    }
  }
  return months.map((m) => {
    const delta = byMonth.get(m);
    if (delta) for (const [k, v] of delta) running.set(k, (running.get(k) ?? 0) + v);
    const row: Record<string, number | string> = { month: m };
    let total = 0;
    let savings = 0;
    for (const c of categories) {
      const v = running.get(c.id) ?? 0;
      row[c.id] = v;
      total += v;
      if (c.is_savings) savings += v;
    }
    row.total = total;
    row.savings = savings;
    return row;
  });
}
