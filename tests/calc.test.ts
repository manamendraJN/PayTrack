import { describe, expect, it } from "vitest";
import {
  allocate,
  allocationCents,
  computeDay,
  computeShift,
  dayTypeOf,
  findRatePeriod,
  payForSeconds,
  splitTiers,
  type RatePeriodLike,
} from "../src/lib/calc";
import { zonedToUtc, todayISO, monthRange, fmtDuration } from "../src/lib/format";

const H = 3600;
const RATES: [number, number, number] = [500, 750, 1000];

const period: RatePeriodLike = {
  effective_from: "2026-01-01",
  basic_hours: 8,
  ot1_until_hours: 10,
  weekday_rate1: 500,
  weekday_rate2: 750,
  weekday_rate3: 1000,
  saturday_rate1: 600,
  saturday_rate2: 900,
  saturday_rate3: 1200,
};

describe("tier split", () => {
  it.each([
    // hours, normal, ot1, ot2
    [8, 8, 0, 0],
    [9, 8, 1, 0],
    [10, 8, 2, 0],
    [11, 8, 2, 1],
    [13.5, 8, 2, 3.5],
    [4.25, 4.25, 0, 0],
    [0, 0, 0, 0],
  ])("%s hours -> %s / %s / %s", (h, n, o1, o2) => {
    const t = splitTiers(h * H, 8, 10);
    expect(t.normalSeconds).toBe(n * H);
    expect(t.ot1Seconds).toBe(o1 * H);
    expect(t.ot2Seconds).toBe(o2 * H);
    expect(t.normalSeconds + t.ot1Seconds + t.ot2Seconds).toBe(t.totalSeconds);
  });
});

describe("daily pay (weekday rates 500 / 750 / 1000)", () => {
  it("exactly 8 hours", () => {
    const r = computeDay(8 * H, RATES, 8, 10);
    expect(r.totalPay).toBe(400000); // 4,000.00
    expect(r.ot1Pay + r.ot2Pay).toBe(0);
  });
  it("9 hours", () => {
    const r = computeDay(9 * H, RATES, 8, 10);
    expect([r.normalPay, r.ot1Pay, r.ot2Pay]).toEqual([400000, 75000, 0]);
    expect(r.totalPay).toBe(475000);
  });
  it("10 hours", () => {
    const r = computeDay(10 * H, RATES, 8, 10);
    expect([r.normalPay, r.ot1Pay, r.ot2Pay]).toEqual([400000, 150000, 0]);
  });
  it("11 hours (spec example)", () => {
    const r = computeDay(11 * H, RATES, 8, 10);
    expect([r.normalPay, r.ot1Pay, r.ot2Pay]).toEqual([400000, 150000, 100000]);
    expect(r.totalPay).toBe(650000);
  });
  it("more than 11 hours (13h 20m)", () => {
    const r = computeDay(13 * H + 20 * 60, RATES, 8, 10);
    expect(r.ot2Seconds).toBe(3 * H + 20 * 60);
    expect(r.ot2Pay).toBe(333333); // 1000 * 3.3333h = 3,333.33
    expect(r.totalPay).toBe(400000 + 150000 + 333333);
  });
  it("partial hours use minutes, not rounded hours (7h 45m)", () => {
    const r = computeDay(7 * H + 45 * 60, RATES, 8, 10);
    expect(r.normalPay).toBe(387500); // 500 * 7.75
  });
  it("seconds precision and half-up cent rounding", () => {
    // 333.33/h for 1 second = 0.0925916.. -> 0.09
    expect(payForSeconds(33333, 1)).toBe(9);
    // 18/h for 1 second = 0.005 -> rounds half up to 0.01
    expect(payForSeconds(1800, 1)).toBe(1);
  });
});

describe("day types & rate periods", () => {
  it("detects day of week", () => {
    expect(dayTypeOf("2026-12-04")).toBe("weekday"); // Friday
    expect(dayTypeOf("2026-12-05")).toBe("saturday");
    expect(dayTypeOf("2026-12-06")).toBe("weekday"); // Sunday is a regular working day
  });
  it("Saturday uses Saturday rates (11h)", () => {
    const r = computeShift([period], "2026-12-05", "2026-12-05T02:30:00Z", "2026-12-05T13:30:00Z")!;
    expect(r.dayType).toBe("saturday");
    expect(r.rates).toEqual([600, 900, 1200]);
    expect(r.totalPay).toBe(480000 + 180000 + 120000);
  });
  it("Sunday and Friday use the regular rates; only Saturday is special", () => {
    const sun = computeShift([period], "2026-12-06", "2026-12-06T06:00:00Z", "2026-12-06T17:00:00Z")!;
    expect(sun.dayType).toBe("weekday");
    expect(sun.rates).toEqual([500, 750, 1000]);
    expect(sun.totalPay).toBe(650000); // 11h: 4,000 + 1,500 + 1,000
    const fri = computeShift([period], "2026-12-04", "2026-12-04T06:00:00Z", "2026-12-04T14:00:00Z")!;
    expect(fri.rates).toEqual([500, 750, 1000]);
  });
  it("uses the period effective on the work date (history preserved)", () => {
    const newer = { ...period, effective_from: "2026-12-01", weekday_rate1: 550 };
    expect(findRatePeriod([period, newer], "2026-11-30")!.weekday_rate1).toBe(500);
    expect(findRatePeriod([period, newer], "2026-12-01")!.weekday_rate1).toBe(550);
    expect(findRatePeriod([period, newer], "2025-12-31")).toBeNull();
  });
  it("returns null when no rates exist yet", () => {
    expect(computeShift([], "2026-12-04", "2026-12-04T02:30:00Z", "2026-12-04T10:30:00Z")).toBeNull();
  });
});

describe("allocation", () => {
  it("spec example: ₪100,000 split 20/30/10/40", () => {
    const a = allocate(10000000, [
      { id: "fd", name: "Fixed Deposit", percentage: 20 },
      { id: "sa", name: "Savings Account", percentage: 30 },
      { id: "hg", name: "Health Growth", percentage: 10 },
      { id: "pe", name: "Personal Expenses", percentage: 40 },
    ]);
    expect(a.lines.map((l) => l.amount)).toEqual([2000000, 3000000, 1000000, 4000000]);
    expect(a.unallocated).toBe(0);
    expect(a.percentage).toBe(100);
  });
  it("under 100% leaves an unallocated balance that reconciles exactly", () => {
    const a = allocate(12345678, [
      { id: "a", name: "A", percentage: 33.33 },
      { id: "b", name: "B", percentage: 33.33 },
    ]);
    expect(a.allocated + a.unallocated).toBe(12345678);
    expect(allocationCents(12345678, 33.33)).toBe(4114814); // 123,456.78 * 33.33% = 41,148.1447
  });
});

describe("timezone helpers (Asia/Jerusalem, with daylight saving)", () => {
  it("converts wall-clock time to UTC in winter (UTC+2) and summer (UTC+3)", () => {
    expect(zonedToUtc("2026-12-03", "08:00", "Asia/Jerusalem").toISOString()).toBe("2026-12-03T06:00:00.000Z");
    expect(zonedToUtc("2026-07-15", "08:00", "Asia/Jerusalem").toISOString()).toBe("2026-07-15T05:00:00.000Z");
  });
  it("today's date follows Israel time, not UTC", () => {
    expect(todayISO("Asia/Jerusalem", new Date("2026-12-03T22:30:00Z"))).toBe("2026-12-04");
    expect(todayISO("Asia/Jerusalem", new Date("2026-12-03T21:30:00Z"))).toBe("2026-12-03");
  });
  it("shift lengths are correct across the daylight-saving change", () => {
    // Israel springs forward on Fri 27 Mar 2026 at 02:00 -> 03:00
    const start = zonedToUtc("2026-03-26", "22:00", "Asia/Jerusalem");
    const end = zonedToUtc("2026-03-27", "07:00", "Asia/Jerusalem");
    expect((end.getTime() - start.getTime()) / 3600e3).toBe(8);
  });
  it("month ranges and durations", () => {
    expect(monthRange("2028-02")).toEqual({ start: "2028-02-01", end: "2028-02-29", days: 29 });
    expect(fmtDuration(8 * H + 5 * 60)).toBe("8h 05m");
  });
});
