/**
 * Formatting & timezone helpers. Dates without time ("YYYY-MM-DD") are always
 * treated as calendar dates (never shifted by timezone). Instants are shown in
 * the user's configured timezone (default Asia/Jerusalem).
 */

import { getLang } from "./i18n";

export const DEFAULT_TZ = "Asia/Jerusalem";
export const DEFAULT_CURRENCY = "ILS";

const partsCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(tz, f);
  }
  return f;
}

export function zonedParts(date: Date, tz: string) {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function isoDate(y: number, m: number, d: number) {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Today's calendar date in the given timezone. */
export function todayISO(tz: string = DEFAULT_TZ, now: Date = new Date()) {
  const p = zonedParts(now, tz);
  return isoDate(p.year, p.month, p.day);
}

export function currentMonthISO(tz: string = DEFAULT_TZ) {
  return todayISO(tz).slice(0, 7);
}

/** Calendar date of an instant in the timezone. */
export function dateInTz(instant: string | Date, tz: string) {
  const p = zonedParts(new Date(instant), tz);
  return isoDate(p.year, p.month, p.day);
}

/** "HH:mm" of an instant in the timezone (for <input type=time>). */
export function timeInTz(instant: string | Date, tz: string) {
  const p = zonedParts(new Date(instant), tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Convert a wall-clock date + time in `tz` to a UTC Date. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm, ss = 0] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm, ss);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz);
    const asIf = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = asIf - wall;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** "YYYY-MM" -> first/last calendar day */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: isoDate(y, m, 1), end: isoDate(y, m, last), days: last };
}

export function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 600) {
    out.push(cur);
    cur = addMonths(cur, 1);
  }
  return out;
}

// Calendar-date formatters in the current UI language (cached per language).
// Sinhala names are built in: browsers (Chrome included) ship without Sinhala date data.
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function calFmt(name: string, opts: Intl.DateTimeFormatOptions) {
  let f = fmtCache.get(name);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts });
    fmtCache.set(name, f);
  }
  return f;
}

const SI_MONTHS = ["ජනවාරි", "පෙබරවාරි", "මාර්තු", "අප්‍රේල්", "මැයි", "ජූනි", "ජූලි", "අගෝස්තු", "සැප්තැම්බර්", "ඔක්තෝබර්", "නොවැම්බර්", "දෙසැම්බර්"];
const SI_MONTHS_SHORT = ["ජන", "පෙබ", "මාර්තු", "අප්‍රේල්", "මැයි", "ජූනි", "ජූලි", "අගෝ", "සැප්", "ඔක්", "නොවැ", "දෙසැ"];
const SI_DAYS = ["ඉරිදා", "සඳුදා", "අඟහරුවාදා", "බදාදා", "බ්‍රහස්පතින්දා", "සිකුරාදා", "සෙනසුරාදා"];
const SI_DAYS_SHORT = ["ඉරි", "සඳු", "අඟ", "බදා", "බ්‍රහ", "සිකු", "සෙන"];

const asUtc = (date: string) => {
  const [y, m, d = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const si = () => getLang() === "si";
const ymd = (date: string) => {
  const x = asUtc(date);
  return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), dow: x.getUTCDay() };
};

/** "14 Dec 2026" / "2026 දෙසැ 14" */
export const fmtDate = (date: string) => {
  if (!si()) return calFmt("date", { day: "2-digit", month: "short", year: "numeric" }).format(asUtc(date));
  const { y, m, d } = ymd(date);
  return `${y} ${SI_MONTHS_SHORT[m]} ${d}`;
};
/** "Monday 14 December 2026" / "2026 දෙසැම්බර් 14, සඳුදා" */
export const fmtLongDate = (date: string) => {
  if (!si()) return calFmt("long", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(asUtc(date));
  const { y, m, d, dow } = ymd(date);
  return `${y} ${SI_MONTHS[m]} ${d}, ${SI_DAYS[dow]}`;
};
export const fmtDow = (date: string) => (si() ? SI_DAYS_SHORT[ymd(date).dow] : calFmt("dow", { weekday: "short" }).format(asUtc(date)));
export const fmtDowLong = (date: string) => (si() ? SI_DAYS[ymd(date).dow] : calFmt("dowLong", { weekday: "long" }).format(asUtc(date)));
/** "December 2026" / "2026 දෙසැම්බර්" */
export const fmtMonth = (month: string) => {
  if (!si()) return calFmt("month", { month: "long", year: "numeric" }).format(asUtc(month));
  const { y, m } = ymd(month);
  return `${y} ${SI_MONTHS[m]}`;
};
/** "Dec 26" / "දෙසැ '26" */
export const fmtMonthShort = (month: string) => {
  if (!si()) return calFmt("monthShort", { month: "short", year: "2-digit" }).format(asUtc(month));
  const { y, m } = ymd(month);
  return `${SI_MONTHS_SHORT[m]} '${String(y).slice(2)}`;
};

export function fmtTime(instant: string | null | undefined, tz: string, format: "12h" | "24h" = "12h") {
  if (!instant) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
    hour12: format === "12h",
  }).format(new Date(instant));
}

export function fmtDateTime(instant: string, tz: string, format: "12h" | "24h" = "12h") {
  const p = zonedParts(new Date(instant), tz);
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return `${fmtDate(date)}, ${fmtTime(instant, tz, format)}`;
}

/** 30600 -> "8h 30m" (Sinhala: "පැ.8 මි.30") */
export function fmtDuration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return "—";
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sinhala = getLang() === "si";
  const H = (n: number) => (sinhala ? `පැ.${n}` : `${n}h`);
  const M = (n: number | string) => (sinhala ? `මි.${n}` : `${n}m`);
  if (h === 0) return M(m);
  return m === 0 ? H(h) : `${H(h)} ${M(pad(m))}`;
}

/** 30600 -> "8:30" */
export function fmtClock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** seconds -> decimal hours rounded to 2dp (for tables/exports) */
export function hours(seconds: number | null | undefined) {
  if (!seconds) return 0;
  return Math.round((seconds / 3600) * 100) / 100;
}

const moneyCache = new Map<string, Intl.NumberFormat>();
/** Format integer cents as money. */
export function fmtMoney(cents: number, currency = DEFAULT_CURRENCY, opts: { compact?: boolean; sign?: boolean } = {}) {
  const key = `${currency}|${opts.compact ? 1 : 0}|${opts.sign ? 1 : 0}`;
  let f = moneyCache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat("en-IL", {
        style: "currency",
        currency,
        currencyDisplay: "symbol", // ₪1,234.50
        notation: opts.compact ? "compact" : "standard",
        minimumFractionDigits: opts.compact ? 0 : 2,
        maximumFractionDigits: opts.compact ? 1 : 2,
        signDisplay: opts.sign ? "exceptZero" : "auto",
      });
    } catch {
      f = new Intl.NumberFormat("en-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    moneyCache.set(key, f);
  }
  return f.format(cents / 100).replace(/ /g, " ");
}

/** Plain number with 2 decimals, e.g. for exports: 1234.5 -> "1,234.50" */
export function fmtNumber(value: number, digits = 2) {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtPct(value: number) {
  return `${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}
