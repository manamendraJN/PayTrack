/**
 * Salary calculation engine (TypeScript mirror of the database trigger
 * `public.attendance_compute`).
 *
 * The database is the source of truth for saved records. This module is used
 * for (a) the live "estimated salary" while a shift is still open, (b) previews
 * and (c) tests that pin the rules down.
 *
 * All money is handled as integer cents; all durations as integer seconds.
 * Each tier is rounded to the cent (half away from zero) and the day total is
 * the sum of the rounded tiers — exactly like the database.
 */

/** Saturday has special rates; Sunday – Friday are regular working days. */
export type DayType = "weekday" | "saturday";

export interface RatePeriodLike {
  id?: string;
  effective_from: string; // YYYY-MM-DD
  basic_hours: number;
  ot1_until_hours: number;
  weekday_rate1: number;
  weekday_rate2: number;
  weekday_rate3: number;
  saturday_rate1: number;
  saturday_rate2: number;
  saturday_rate3: number;
}

export interface DayResult {
  totalSeconds: number;
  normalSeconds: number;
  ot1Seconds: number;
  ot2Seconds: number;
  /** cents */
  normalPay: number;
  ot1Pay: number;
  ot2Pay: number;
  totalPay: number;
}

/** Convert a decimal money value (e.g. 250.5) to integer cents. */
export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

/** Round a non-negative rational (num / den) to the nearest integer, halves up. */
function roundDiv(num: bigint, den: bigint): number {
  const neg = num < BigInt(0);
  const a = neg ? -num : num;
  const q = (BigInt(2) * a + den) / (BigInt(2) * den);
  return Number(neg ? -q : q);
}

/** Pay in cents for `seconds` worked at `rateCents` per hour. */
export function payForSeconds(rateCents: number, seconds: number): number {
  if (seconds <= 0 || rateCents === 0) return 0;
  return roundDiv(BigInt(rateCents) * BigInt(seconds), BigInt(3600));
}

/** Day type from an ISO date string (no timezone shifts). */
export function dayTypeOf(isoDate: string): DayType {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday, 6 = Saturday
  return dow === 6 ? "saturday" : "weekday";
}

/** The rate period in force on `isoDate` (latest effective_from <= date). */
export function findRatePeriod<T extends RatePeriodLike>(periods: T[], isoDate: string): T | null {
  let best: T | null = null;
  for (const p of periods) {
    if (p.effective_from <= isoDate && (!best || p.effective_from > best.effective_from)) best = p;
  }
  return best;
}

/** Hourly rates [tier1, tier2, tier3] applicable for a day type, as numbers. */
export function ratesFor(p: RatePeriodLike, dayType: DayType): [number, number, number] {
  if (dayType === "saturday") return [p.saturday_rate1, p.saturday_rate2, p.saturday_rate3];
  return [p.weekday_rate1, p.weekday_rate2, p.weekday_rate3];
}

/** Split worked seconds into the three tiers. */
export function splitTiers(totalSeconds: number, basicHours: number, ot1UntilHours: number) {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const basicS = Math.round(basicHours * 3600);
  const ot1S = Math.round(ot1UntilHours * 3600);
  return {
    totalSeconds: secs,
    normalSeconds: Math.min(secs, basicS),
    ot1Seconds: Math.max(Math.min(secs, ot1S) - basicS, 0),
    ot2Seconds: Math.max(secs - ot1S, 0),
  };
}

export function computeDay(
  totalSeconds: number,
  rates: [number, number, number],
  basicHours: number,
  ot1UntilHours: number,
): DayResult {
  const t = splitTiers(totalSeconds, basicHours, ot1UntilHours);
  const normalPay = payForSeconds(toCents(rates[0]), t.normalSeconds);
  const ot1Pay = payForSeconds(toCents(rates[1]), t.ot1Seconds);
  const ot2Pay = payForSeconds(toCents(rates[2]), t.ot2Seconds);
  return { ...t, normalPay, ot1Pay, ot2Pay, totalPay: normalPay + ot1Pay + ot2Pay };
}

/** Seconds between two instants, fractional seconds dropped. */
export function secondsBetween(checkIn: string | Date, checkOut: string | Date): number {
  const a = new Date(checkIn).getTime();
  const b = new Date(checkOut).getTime();
  return Math.max(0, Math.floor((b - a) / 1000));
}

/** Full calculation for one shift using the rate period effective on that date. */
export function computeShift(
  periods: RatePeriodLike[],
  workDate: string,
  checkIn: string | Date,
  checkOut: string | Date,
): (DayResult & { dayType: DayType; rates: [number, number, number]; period: RatePeriodLike }) | null {
  const period = findRatePeriod(periods, workDate);
  if (!period) return null;
  const dayType = dayTypeOf(workDate);
  const rates = ratesFor(period, dayType);
  const res = computeDay(
    secondsBetween(checkIn, checkOut),
    rates,
    Number(period.basic_hours),
    Number(period.ot1_until_hours),
  );
  return { ...res, dayType, rates, period };
}

/** Allocation amount in cents (percentage has up to 2 decimals). */
export function allocationCents(totalCents: number, percentage: number): number {
  const bp = Math.round(percentage * 100); // basis points
  return roundDiv(BigInt(totalCents) * BigInt(bp), BigInt(10000));
}

export interface AllocationLine {
  id: string;
  name: string;
  percentage: number;
  amount: number; // cents
}

export function allocate(totalCents: number, cats: { id: string; name: string; percentage: number }[]) {
  const lines: AllocationLine[] = cats.map((c) => ({
    id: c.id,
    name: c.name,
    percentage: c.percentage,
    amount: allocationCents(totalCents, c.percentage),
  }));
  const allocated = lines.reduce((s, l) => s + l.amount, 0);
  const pct = cats.reduce((s, c) => s + Math.round(c.percentage * 100), 0) / 100;
  return { lines, allocated, unallocated: totalCents - allocated, percentage: pct };
}
