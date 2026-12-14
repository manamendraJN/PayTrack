/**
 * Report model + builders. Every export format (PDF, XLSX, CSV) renders the
 * same `Report`, built from the same saved data the dashboards use, so numbers
 * are identical everywhere.
 */
import { allocate } from "../calc";
import { inEnglish, tx } from "../i18n";
import { DEFAULT_CURRENCY, DEFAULT_TZ, fmtDate, fmtDow, fmtMonth, fmtTime, hours, monthRange, monthsBetween } from "../format";
import { categoryStats, emptyTotals, otPay, otSeconds, summarize, totalsByMonth, type Totals } from "../summary";
import type { Attendance, Category, MonthClosing, Transaction, UserSettings } from "../types";
import { cents } from "../utils";

export type ColType = "text" | "money" | "hours" | "int" | "pct";

export interface Column {
  key: string;
  header: string;
  type: ColType;
}

export type Cell = string | number | null;

export interface Section {
  title: string;
  /** "summary" renders as label/value pairs */
  kind: "summary" | "table";
  columns: Column[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
  note?: string;
}

export interface Report {
  title: string;
  period: string;
  fileBase: string;
  sections: Section[];
  meta: { currency: string; owner: string | null; generatedAt: Date };
}

export type ReportType =
  | "complete"
  | "salary"
  | "daily"
  | "normal"
  | "overtime"
  | "attendance"
  | "financial"
  | "allocation"
  | "savings"
  | "transactions"
  | "history";

export const REPORT_TYPES: { value: ReportType; label: string; group: "Salary" | "Financial" | "All"; description: string }[] = [
  { value: "complete", label: tx("Complete monthly report"), group: "All", description: tx("Salary, attendance, overtime, allocations, transactions and balances") },
  { value: "salary", label: tx("Monthly salary report"), group: "Salary", description: tx("Totals and the daily salary breakdown") },
  { value: "daily", label: tx("Daily salary breakdown"), group: "Salary", description: tx("Every day's hours, rates and pay") },
  { value: "normal", label: tx("Normal salary report"), group: "Salary", description: tx("Normal hours and normal pay per day") },
  { value: "overtime", label: tx("Overtime earnings report"), group: "Salary", description: tx("Overtime level 1 and 2 hours and earnings") },
  { value: "attendance", label: tx("Attendance & working hours"), group: "Salary", description: tx("Check-in/out times and hours worked") },
  { value: "financial", label: tx("Monthly financial summary"), group: "Financial", description: tx("Allocations, actual movements and balances") },
  { value: "allocation", label: tx("Category allocation report"), group: "Financial", description: tx("Planned allocation by category (filterable)") },
  { value: "savings", label: tx("Monthly savings report"), group: "Financial", description: tx("Category balances and saved vs planned") },
  { value: "transactions", label: tx("Deposits & withdrawals"), group: "Financial", description: tx("Actual financial transactions") },
  { value: "history", label: tx("Historical records"), group: "All", description: tx("Month-by-month salary and allocation history") },
];

export interface ReportInput {
  type: ReportType;
  month: string; // YYYY-MM
  categoryId: string | "all";
  attendance: Attendance[]; // all records
  categories: Category[];
  closings: MonthClosing[];
  transactions: Transaction[];
  settings: UserSettings | null | undefined;
}

const m = (c: number) => c / 100; // cents -> decimal

function summarySection(title: string, t: Totals, extra: [string, Cell, ColType][] = []): Section {
  const rows: [string, Cell, ColType][] = [
    ["Total working days", t.days, "int"],
    ["Total working hours", hours(t.totalSeconds), "hours"],
    ["Normal working hours", hours(t.normalSeconds), "hours"],
    ["Overtime level 1 hours", hours(t.ot1Seconds), "hours"],
    ["Overtime level 2 hours", hours(t.ot2Seconds), "hours"],
    ["Total overtime hours", hours(otSeconds(t)), "hours"],
    ["Normal earnings", m(t.normalPay), "money"],
    ["Overtime level 1 earnings", m(t.ot1Pay), "money"],
    ["Overtime level 2 earnings", m(t.ot2Pay), "money"],
    ["Total overtime earnings", m(otPay(t)), "money"],
    ["Total monthly salary", m(t.totalPay), "money"],
    ...extra,
  ];
  return kv(title, rows);
}

function kv(title: string, rows: [string, Cell, ColType][], note?: string): Section {
  return {
    title,
    kind: "summary",
    columns: [
      { key: "label", header: "Item", type: "text" },
      { key: "value", header: "Value", type: "text" },
    ],
    rows: rows.map(([label, value, type]) => ({ label, value, _type: type })),
    note,
  };
}

/** Report content is always English: the PDF font can't draw Sinhala. */
export function buildReport(input: ReportInput): Report {
  return inEnglish(() => build(input));
}

function build(input: ReportInput): Report {
  const { type, month, categoryId, attendance, categories, closings, transactions, settings } = input;
  const tz = settings?.timezone ?? DEFAULT_TZ;
  const tf = settings?.time_format ?? "24h";
  const currency = settings?.currency ?? DEFAULT_CURRENCY;
  const { start, end } = monthRange(month);
  const monthRows = attendance.filter((a) => a.work_date >= start && a.work_date <= end);
  const done = monthRows.filter((a) => a.check_out);
  const t = summarize(monthRows);
  const closing = closings.find((c) => c.month.slice(0, 7) === month) ?? null;
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "—";
  const inCat = (id: string) => categoryId === "all" || categoryId === id;
  const catLabel = categoryId === "all" ? "" : ` — ${catName(categoryId)}`;
  const incomplete = monthRows.length - done.length;

  // ---- reusable sections ----
  const daily = (): Section => ({
    title: "Daily salary breakdown",
    kind: "table",
    columns: [
      { key: "date", header: "Date", type: "text" },
      { key: "day", header: "Day", type: "text" },
      { key: "in", header: "Check in", type: "text" },
      { key: "out", header: "Check out", type: "text" },
      { key: "total", header: "Total h", type: "hours" },
      { key: "normal", header: "Normal h", type: "hours" },
      { key: "ot", header: "OT h", type: "hours" },
      { key: "rates", header: "Rates (1/2/3)", type: "text" },
      { key: "pay", header: "Daily salary", type: "money" },
    ],
    rows: monthRows.map((a) => ({
      date: fmtDate(a.work_date),
      day: fmtDow(a.work_date),
      in: fmtTime(a.check_in, tz, tf),
      out: a.check_out ? fmtTime(a.check_out, tz, tf) : "Incomplete",
      total: a.check_out ? hours(a.total_seconds) : null,
      normal: a.check_out ? hours(a.normal_seconds) : null,
      ot: a.check_out ? hours((a.ot1_seconds ?? 0) + (a.ot2_seconds ?? 0)) : null,
      rates: a.rate1 !== null ? `${a.rate1} / ${a.rate2} / ${a.rate3}` : "—",
      pay: a.total_pay !== null ? Number(a.total_pay) : null,
    })),
    totals: { date: "Total", total: hours(t.totalSeconds), normal: hours(t.normalSeconds), ot: hours(otSeconds(t)), pay: m(t.totalPay) },
    note: incomplete ? `${incomplete} incomplete record(s) are excluded from totals.` : undefined,
  });

  const normal = (): Section => ({
    title: "Normal salary",
    kind: "table",
    columns: [
      { key: "date", header: "Date", type: "text" },
      { key: "day", header: "Day", type: "text" },
      { key: "hours", header: "Normal hours", type: "hours" },
      { key: "rate", header: "Rate 1", type: "money" },
      { key: "pay", header: "Normal pay", type: "money" },
    ],
    rows: done.map((a) => ({ date: fmtDate(a.work_date), day: fmtDow(a.work_date), hours: hours(a.normal_seconds), rate: Number(a.rate1), pay: Number(a.normal_pay) })),
    totals: { date: "Total", hours: hours(t.normalSeconds), pay: m(t.normalPay) },
  });

  const overtime = (): Section => ({
    title: "Overtime earnings",
    kind: "table",
    columns: [
      { key: "date", header: "Date", type: "text" },
      { key: "day", header: "Day", type: "text" },
      { key: "h1", header: "OT1 hours", type: "hours" },
      { key: "r2", header: "Rate 2", type: "money" },
      { key: "p1", header: "OT1 pay", type: "money" },
      { key: "h2", header: "OT2 hours", type: "hours" },
      { key: "r3", header: "Rate 3", type: "money" },
      { key: "p2", header: "OT2 pay", type: "money" },
      { key: "total", header: "Total OT", type: "money" },
    ],
    rows: done
      .filter((a) => (a.ot1_seconds ?? 0) + (a.ot2_seconds ?? 0) > 0)
      .map((a) => ({
        date: fmtDate(a.work_date),
        day: fmtDow(a.work_date),
        h1: hours(a.ot1_seconds),
        r2: Number(a.rate2),
        p1: Number(a.ot1_pay),
        h2: hours(a.ot2_seconds),
        r3: Number(a.rate3),
        p2: Number(a.ot2_pay),
        total: Number(a.ot1_pay) + Number(a.ot2_pay),
      })),
    totals: { date: "Total", h1: hours(t.ot1Seconds), p1: m(t.ot1Pay), h2: hours(t.ot2Seconds), p2: m(t.ot2Pay), total: m(otPay(t)) },
  });

  const attendanceSec = (): Section => ({
    title: "Attendance & working hours",
    kind: "table",
    columns: [
      { key: "date", header: "Date", type: "text" },
      { key: "day", header: "Day", type: "text" },
      { key: "in", header: "Check in", type: "text" },
      { key: "out", header: "Check out", type: "text" },
      { key: "hours", header: "Hours", type: "hours" },
      { key: "status", header: "Status", type: "text" },
      { key: "note", header: "Note", type: "text" },
    ],
    rows: monthRows.map((a) => ({
      date: fmtDate(a.work_date),
      day: fmtDow(a.work_date),
      in: fmtTime(a.check_in, tz, tf),
      out: a.check_out ? fmtTime(a.check_out, tz, tf) : "—",
      hours: a.check_out ? hours(a.total_seconds) : null,
      status: a.check_out ? (a.is_manual ? "Completed (edited)" : "Completed") : "Incomplete",
      note: a.note ?? "",
    })),
    totals: { date: "Total", hours: hours(t.totalSeconds), status: `${t.days} days` },
  });

  // Allocation (saved snapshot if present, else projection)
  const allocLines = closing
    ? closing.month_allocations.map((a) => ({ id: a.category_id, name: a.category_name, percentage: Number(a.percentage), amount: cents(a.amount) }))
    : allocate(t.totalPay, categories.filter((c) => c.is_active && c.percentage > 0)).lines;
  const allocSalary = closing ? cents(closing.total_salary) : t.totalPay;
  const allocNote = closing ? "Saved allocation for this month (historical percentages)." : "Projected with current percentages — month not yet saved.";

  const actual = (id: string) => {
    const r = { inn: 0, out: 0 };
    for (const x of transactions) {
      if (x.category_id !== id || x.for_month.slice(0, 7) !== month) continue;
      const v = cents(x.amount);
      if (v >= 0) r.inn += v;
      else r.out += -v;
    }
    return r;
  };
  const balance = (id: string) => transactions.filter((x) => x.category_id === id && x.txn_date <= end).reduce((s, x) => s + cents(x.amount), 0);

  const allocationSec = (): Section => {
    const lines = allocLines.filter((l) => inCat(l.id));
    const allocated = lines.reduce((s, l) => s + l.amount, 0);
    const allAllocated = allocLines.reduce((s, l) => s + l.amount, 0);
    return {
      title: `Income allocation${catLabel}`,
      kind: "table",
      columns: [
        { key: "cat", header: "Category", type: "text" },
        { key: "pct", header: "Percentage", type: "pct" },
        { key: "amount", header: "Allocated", type: "money" },
        { key: "in", header: "Actual deposits", type: "money" },
        { key: "out", header: "Actual withdrawals", type: "money" },
        { key: "diff", header: "Deposited − planned", type: "money" },
        { key: "bal", header: "Balance at month end", type: "money" },
      ],
      rows: [
        ...lines.map((l) => {
          const a = actual(l.id);
          return { cat: l.name, pct: l.percentage, amount: m(l.amount), in: m(a.inn), out: m(a.out), diff: m(a.inn - l.amount), bal: m(balance(l.id)) };
        }),
        ...(categoryId === "all" ? [{ cat: "Unallocated balance", pct: Math.max(0, 100 - allocLines.reduce((s, l) => s + l.percentage, 0)), amount: m(allocSalary - allAllocated) }] : []),
      ],
      totals: categoryId === "all" ? { cat: "Total monthly salary", pct: 100, amount: m(allocSalary) } : { cat: "Total", amount: m(allocated) },
      note: allocNote,
    };
  };

  const txnSec = (scope: "month" | "all"): Section => {
    const list = transactions
      .filter((x) => inCat(x.category_id) && (scope === "all" || x.for_month.slice(0, 7) === month || x.txn_date.slice(0, 7) === month))
      .sort((a, b) => a.txn_date.localeCompare(b.txn_date));
    const sum = (types: string[]) => list.filter((x) => types.includes(x.type)).reduce((s, x) => s + cents(x.amount), 0);
    return {
      title: `Deposits & withdrawals${catLabel}`,
      kind: "table",
      columns: [
        { key: "date", header: "Date", type: "text" },
        { key: "for", header: "Salary month", type: "text" },
        { key: "cat", header: "Category", type: "text" },
        { key: "type", header: "Type", type: "text" },
        { key: "amount", header: "Amount", type: "money" },
        { key: "note", header: "Description", type: "text" },
      ],
      rows: list.map((x) => ({
        date: fmtDate(x.txn_date),
        for: fmtMonth(x.for_month),
        cat: catName(x.category_id),
        type: x.type.replace("_", " "),
        amount: Number(x.amount),
        note: x.note ?? "",
      })),
      totals: { date: "Net", amount: m(list.reduce((s, x) => s + cents(x.amount), 0)), note: `Deposits ${m(sum(["deposit"])).toFixed(2)} · Withdrawals ${m(-sum(["withdrawal"])).toFixed(2)}` },
    };
  };

  const savingsSec = (): Section => {
    const stats = categoryStats(categories, closings.filter((c) => c.month <= `${month}-01`), transactions.filter((x) => x.txn_date <= end));
    const list = stats.filter((s) => inCat(s.category.id));
    const totalSavings = stats.filter((s) => s.category.is_savings).reduce((a, s) => a + s.balance, 0);
    return {
      title: `Savings & category balances${catLabel}`,
      kind: "table",
      columns: [
        { key: "cat", header: "Category", type: "text" },
        { key: "kind", header: "Type", type: "text" },
        { key: "alloc", header: "Total allocated", type: "money" },
        { key: "dep", header: "Total deposited", type: "money" },
        { key: "wd", header: "Total withdrawn", type: "money" },
        { key: "bal", header: "Accumulated balance", type: "money" },
      ],
      rows: list.map((s) => ({
        cat: s.category.name + (s.category.is_active ? "" : " (disabled)"),
        kind: s.category.is_savings ? "Savings" : "Spending",
        alloc: m(s.allocated),
        dep: m(s.deposits + s.transfersIn + Math.max(0, s.adjustments)),
        wd: m(s.withdrawals + s.transfersOut + Math.max(0, -s.adjustments)),
        bal: m(s.balance),
      })),
      totals: { cat: "Total accumulated savings", bal: m(totalSavings) },
      note: `Balances as of ${fmtDate(end)}.`,
    };
  };

  const historySec = (): Section => {
    const byMonth = totalsByMonth(attendance);
    const keys = [...new Set([...byMonth.keys(), ...closings.map((c) => c.month.slice(0, 7))])].sort();
    const months = keys.length ? monthsBetween(keys[0], keys[keys.length - 1]) : [];
    return {
      title: "Monthly history",
      kind: "table",
      columns: [
        { key: "month", header: "Month", type: "text" },
        { key: "days", header: "Days", type: "int" },
        { key: "hours", header: "Hours", type: "hours" },
        { key: "normal", header: "Normal pay", type: "money" },
        { key: "ot", header: "Overtime pay", type: "money" },
        { key: "total", header: "Total salary", type: "money" },
        { key: "alloc", header: "Allocated", type: "money" },
        { key: "unalloc", header: "Unallocated", type: "money" },
      ],
      rows: months.map((mm) => {
        const x = byMonth.get(mm) ?? emptyTotals();
        const c = closings.find((cl) => cl.month.slice(0, 7) === mm);
        return {
          month: fmtMonth(mm),
          days: x.days,
          hours: hours(x.totalSeconds),
          normal: m(x.normalPay),
          ot: m(otPay(x)),
          total: m(x.totalPay),
          alloc: c ? Number(c.allocated_total) : null,
          unalloc: c ? Number(c.unallocated) : null,
        };
      }),
      totals: (() => {
        const all = summarize(attendance);
        return { month: "All time", days: all.days, hours: hours(all.totalSeconds), normal: m(all.normalPay), ot: m(otPay(all)), total: m(all.totalPay) };
      })(),
    };
  };

  const financialSummary = (): Section => {
    const allAllocated = allocLines.reduce((s, l) => s + l.amount, 0);
    const monthTx = transactions.filter((x) => x.for_month.slice(0, 7) === month);
    const dep = monthTx.filter((x) => cents(x.amount) > 0 && x.type !== "transfer_in").reduce((s, x) => s + cents(x.amount), 0);
    const wd = monthTx.filter((x) => cents(x.amount) < 0 && x.type !== "transfer_out").reduce((s, x) => s - cents(x.amount), 0);
    return kv(
      "Financial summary",
      [
        ["Total monthly salary", m(allocSalary), "money"],
        ["Total allocated", m(allAllocated), "money"],
        ["Remaining unallocated balance", m(allocSalary - allAllocated), "money"],
        ["Actual deposits", m(dep), "money"],
        ["Actual withdrawals", m(wd), "money"],
        ["Allocation status", closing ? "Saved" : "Projected", "text"],
      ],
      allocNote,
    );
  };

  // ---- assemble ----
  const titles: Record<ReportType, string> = Object.fromEntries(REPORT_TYPES.map((r) => [r.value, r.label])) as Record<ReportType, string>;
  let sections: Section[] = [];
  switch (type) {
    case "complete":
      sections = [summarySection("Salary summary", t), daily(), overtime(), financialSummary(), allocationSec(), savingsSec(), txnSec("month")];
      break;
    case "salary":
      sections = [summarySection("Salary summary", t), daily()];
      break;
    case "daily":
      sections = [daily()];
      break;
    case "normal":
      sections = [normal()];
      break;
    case "overtime":
      sections = [overtime()];
      break;
    case "attendance":
      sections = [attendanceSec()];
      break;
    case "financial":
      sections = [financialSummary(), allocationSec(), savingsSec()];
      break;
    case "allocation":
      sections = [allocationSec()];
      break;
    case "savings":
      sections = [savingsSec()];
      break;
    case "transactions":
      sections = [txnSec("month")];
      break;
    case "history":
      sections = [historySec(), txnSec("all")];
      break;
  }

  const period = type === "history" ? "All records" : fmtMonth(month);
  const slug = titles[type].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return {
    title: titles[type] + (type === "allocation" || type === "transactions" || type === "savings" ? catLabel : ""),
    period,
    fileBase: `paytrack-${slug}-${type === "history" ? "all" : month}`,
    sections,
    meta: { currency, owner: settings?.display_name ?? null, generatedAt: new Date() },
  };
}
