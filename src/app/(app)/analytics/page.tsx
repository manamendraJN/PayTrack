"use client";

import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Bars, ChartCard, Donut, Lines, useChartColors } from "@/components/charts";
import { Card, CardBody, Input, MonthPicker, PageHeader, Segmented, Select, StatCard } from "@/components/ui";
import { allocate } from "@/lib/calc";
import { addMonths, fmtDate, fmtDuration, fmtMoney, fmtMonth, fmtMonthShort, hours, monthRange, monthsBetween, todayISO } from "@/lib/format";
import { useAllAttendance, useCategories, useClosings, usePrefs, useTransactions } from "@/lib/queries";
import { balanceSeries, emptyTotals, otPay, otSeconds, totalsByMonth, totalsByYear, type Totals } from "@/lib/summary";
import type { Category, MonthClosing } from "@/lib/types";
import { cents } from "@/lib/utils";

type Tab = "salary" | "attendance" | "financial";

export default function AnalyticsPage() {
  const { tz, currency } = usePrefs();
  const current = todayISO(tz).slice(0, 7);
  const [tab, setTab] = useState<Tab>("salary");
  const [view, setView] = useState<"monthly" | "yearly">("monthly");
  const [year, setYear] = useState(current.slice(0, 4));
  const [month, setMonth] = useState(current);
  const [compare, setCompare] = useState<string[]>([addMonths(current, -2), addMonths(current, -1), current]);
  const [catFilter, setCatFilter] = useState("all");

  const att = useAllAttendance();
  const cats = useCategories();
  const closings = useClosings();
  const txns = useTransactions();
  const colors = useChartColors();
  const money = (c: number) => fmtMoney(c, currency);
  const moneyV = (v: number) => money(Math.round(v * 100));
  const axisMoney = (v: number) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim();

  const rows = useMemo(() => att.data ?? [], [att.data]);
  const byMonth = useMemo(() => totalsByMonth(rows), [rows]);
  const byYear = useMemo(() => totalsByYear(rows), [rows]);
  const years = useMemo(() => {
    const ys = new Set([...byYear.keys(), current.slice(0, 4)]);
    return [...ys].sort();
  }, [byYear, current]);

  // Periods for the selected view
  const periods: { key: string; label: string; t: Totals }[] =
    view === "monthly"
      ? monthsBetween(`${year}-01`, `${year}-12`)
          .filter((m) => m <= current)
          .map((m) => ({ key: m, label: fmtMonthShort(m), t: byMonth.get(m) ?? emptyTotals() }))
      : years.map((y) => ({ key: y, label: y, t: byYear.get(y) ?? emptyTotals() }));

  const withSalary = periods.filter((p) => p.t.totalPay > 0);
  const avg = withSalary.length ? Math.round(withSalary.reduce((s, p) => s + p.t.totalPay, 0) / withSalary.length) : 0;
  const highest = withSalary.reduce<(typeof periods)[number] | null>((m, p) => (!m || p.t.totalPay > m.t.totalPay ? p : m), null);
  const lowest = withSalary.reduce<(typeof periods)[number] | null>((m, p) => (!m || p.t.totalPay < m.t.totalPay ? p : m), null);
  const periodTotal = periods.reduce((acc, p) => {
    (Object.keys(acc) as (keyof Totals)[]).forEach((k) => (acc[k] += p.t[k]));
    return acc;
  }, emptyTotals());

  const salaryData = periods.map((p) => ({
    period: p.key,
    label: p.label,
    normal: p.t.normalPay / 100,
    ot1: p.t.ot1Pay / 100,
    ot2: p.t.ot2Pay / 100,
    total: p.t.totalPay / 100,
    overtime: otPay(p.t) / 100,
    hours: hours(p.t.totalSeconds),
    normalH: hours(p.t.normalSeconds),
    otH: hours(otSeconds(p.t)),
    days: p.t.days,
    avgH: p.t.days ? hours(p.t.totalSeconds / p.t.days) : 0,
  }));

  // All-time growth trend (monthly)
  const firstMonth = rows[0]?.work_date.slice(0, 7) ?? current;
  const trend = monthsBetween(firstMonth, current).map((m) => ({ month: m, total: (byMonth.get(m)?.totalPay ?? 0) / 100 }));

  // Selected month daily
  const { start, end } = monthRange(month);
  const monthRows = rows.filter((r) => r.work_date >= start && r.work_date <= end && r.check_out);
  const daily = monthRows.map((r) => ({
    date: r.work_date,
    normal: Number(r.normal_pay ?? 0),
    ot1: Number(r.ot1_pay ?? 0),
    ot2: Number(r.ot2_pay ?? 0),
    normalH: hours(r.normal_seconds ?? 0),
    otH: hours((r.ot1_seconds ?? 0) + (r.ot2_seconds ?? 0)),
  }));

  // Month comparison
  const cmp = [...compare].sort().map((m) => {
    const t = byMonth.get(m) ?? emptyTotals();
    return { month: m, normal: t.normalPay / 100, ot1: t.ot1Pay / 100, ot2: t.ot2Pay / 100, hours: hours(t.totalSeconds), days: t.days, t };
  });

  const categories = cats.data ?? [];
  const closingList = closings.data ?? [];
  const loading = att.isLoading;

  return (
    <>
      <PageHeader title="Analytics" description="Patterns in your salary, working hours, overtime and savings." />

      <div className="space-y-4">
        <Card>
          <CardBody className="flex flex-wrap items-center gap-3">
            <Segmented
              label="Section"
              value={tab}
              onChange={setTab}
              options={[
                { value: "salary", label: "Salary" },
                { value: "attendance", label: "Attendance & OT" },
                { value: "financial", label: "Financial" },
              ]}
            />
            <Segmented
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: "monthly", label: "Monthly" },
                { value: "yearly", label: "Yearly" },
              ]}
            />
            {view === "monthly" && (
              <>
                <label className="sr-only" htmlFor="year">Year</label>
                <Select id="year" value={year} onChange={(e) => setYear(e.target.value)} className="w-auto">
                  {years.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </Select>
              </>
            )}
            {tab === "financial" && (
              <>
                <label className="sr-only" htmlFor="cat">Category</label>
                <Select id="cat" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="w-auto min-w-44">
                  <option value="all">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              </>
            )}
          </CardBody>
        </Card>

        {tab === "salary" && (
          <>
            <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
              <StatCard label={view === "monthly" ? `Total ${year}` : "All-time salary"} value={money(periodTotal.totalPay)} tone="success" loading={loading} />
              <StatCard label={view === "monthly" ? "Average monthly salary" : "Average yearly salary"} value={money(avg)} loading={loading} sub={`${withSalary.length} ${view === "monthly" ? "months" : "years"} with income`} />
              <StatCard label="Highest" value={highest ? money(highest.t.totalPay) : "—"} sub={highest ? (view === "monthly" ? fmtMonth(highest.key) : highest.key) : undefined} loading={loading} />
              <StatCard label="Lowest" value={lowest ? money(lowest.t.totalPay) : "—"} sub={lowest ? (view === "monthly" ? fmtMonth(lowest.key) : lowest.key) : undefined} loading={loading} />
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <ChartCard
                title={view === "monthly" ? `Monthly salary · ${year}` : "Yearly salary comparison"}
                description="Normal salary versus overtime earnings"
                loading={loading}
                empty={periodTotal.totalPay === 0}
                legend={[
                  { label: "Normal", color: colors.series[0] },
                  { label: "OT level 1", color: colors.series[1] },
                  { label: "OT level 2", color: colors.series[2] },
                ]}
                table={{
                  columns: [
                    { key: "p", label: "Period" },
                    { key: "n", label: "Normal", align: "right" },
                    { key: "o", label: "Overtime", align: "right" },
                    { key: "t", label: "Total", align: "right" },
                  ],
                  rows: salaryData.map((d) => ({ p: view === "monthly" ? fmtMonth(d.period) : d.period, n: moneyV(d.normal), o: moneyV(d.overtime), t: moneyV(d.total) })),
                }}
              >
                <Bars data={salaryData} xKey="label" colors={colors} format={moneyV} axisFormat={axisMoney}
                  series={[
                    { key: "normal", label: "Normal", color: 0 },
                    { key: "ot1", label: "OT level 1", color: 1 },
                    { key: "ot2", label: "OT level 2", color: 2 },
                  ]} />
              </ChartCard>

              <ChartCard
                title="Salary growth trend"
                description="Total salary per month since your first record"
                loading={loading}
                empty={trend.every((t) => !t.total)}
                table={{ columns: [{ key: "m", label: "Month" }, { key: "v", label: "Salary", align: "right" }], rows: trend.map((t) => ({ m: fmtMonth(t.month), v: moneyV(t.total) })) }}
              >
                <Lines area data={trend} xKey="month" colors={colors} format={moneyV} axisFormat={axisMoney} labelFormat={fmtMonthShort}
                  series={[{ key: "total", label: "Monthly salary", color: 0 }]} />
              </ChartCard>
            </div>

            <ChartCard
              title="Daily salary breakdown"
              description={fmtMonth(month)}
              action={<MonthPicker value={month} onChange={setMonth} max={current} />}
              loading={loading}
              empty={daily.length === 0}
              legend={[
                { label: "Normal", color: colors.series[0] },
                { label: "OT level 1", color: colors.series[1] },
                { label: "OT level 2", color: colors.series[2] },
              ]}
              table={{
                columns: [
                  { key: "d", label: "Date" },
                  { key: "n", label: "Normal", align: "right" },
                  { key: "o", label: "Overtime", align: "right" },
                  { key: "t", label: "Total", align: "right" },
                ],
                rows: daily.map((d) => ({ d: fmtDate(d.date), n: moneyV(d.normal), o: moneyV(d.ot1 + d.ot2), t: moneyV(d.normal + d.ot1 + d.ot2) })),
              }}
            >
              <Bars data={daily} xKey="date" colors={colors} format={moneyV} axisFormat={axisMoney} labelFormat={(l) => String(Number(l.slice(8)))}
                series={[
                  { key: "normal", label: "Normal", color: 0 },
                  { key: "ot1", label: "OT level 1", color: 1 },
                  { key: "ot2", label: "OT level 2", color: 2 },
                ]} />
            </ChartCard>

            <MonthCompare compare={compare} setCompare={setCompare} max={current} />
            <ChartCard
              title="Month comparison"
              description="Salary components of the selected months"
              loading={loading}
              empty={cmp.every((c) => c.t.totalPay === 0)}
              legend={[
                { label: "Normal", color: colors.series[0] },
                { label: "OT level 1", color: colors.series[1] },
                { label: "OT level 2", color: colors.series[2] },
              ]}
              table={{
                columns: [
                  { key: "m", label: "Month" },
                  { key: "d", label: "Days", align: "right" },
                  { key: "h", label: "Hours", align: "right" },
                  { key: "o", label: "Overtime", align: "right" },
                  { key: "t", label: "Total salary", align: "right" },
                ],
                rows: cmp.map((c) => ({ m: fmtMonth(c.month), d: c.days, h: c.hours.toFixed(2), o: money(otPay(c.t)), t: money(c.t.totalPay) })),
              }}
            >
              <Bars data={cmp} xKey="month" colors={colors} format={moneyV} axisFormat={axisMoney} labelFormat={fmtMonthShort}
                series={[
                  { key: "normal", label: "Normal", color: 0 },
                  { key: "ot1", label: "OT level 1", color: 1 },
                  { key: "ot2", label: "OT level 2", color: 2 },
                ]} />
            </ChartCard>
          </>
        )}

        {tab === "attendance" && (
          <>
            <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
              <StatCard label="Working days" value={periodTotal.days} loading={loading} sub={view === "monthly" ? year : "All time"} />
              <StatCard label="Total hours" value={fmtDuration(periodTotal.totalSeconds)} loading={loading} />
              <StatCard label="Average daily hours" value={periodTotal.days ? fmtDuration(periodTotal.totalSeconds / periodTotal.days) : "—"} loading={loading} />
              <StatCard label="Overtime earnings" value={money(otPay(periodTotal))} sub={`${fmtDuration(otSeconds(periodTotal))} overtime`} tone="warning" loading={loading} />
            </div>

            <ChartCard
              title="Daily working hours"
              description={fmtMonth(month)}
              action={<MonthPicker value={month} onChange={setMonth} max={current} />}
              loading={loading}
              empty={daily.length === 0}
              legend={[
                { label: "Normal hours", color: colors.series[0] },
                { label: "Overtime hours", color: colors.series[1] },
              ]}
              table={{ columns: [{ key: "d", label: "Date" }, { key: "n", label: "Normal h", align: "right" }, { key: "o", label: "OT h", align: "right" }], rows: daily.map((d) => ({ d: fmtDate(d.date), n: d.normalH.toFixed(2), o: d.otH.toFixed(2) })) }}
            >
              <Bars data={daily} xKey="date" colors={colors} format={(v) => `${v.toFixed(2)} h`} axisFormat={(v) => `${v}h`} labelFormat={(l) => String(Number(l.slice(8)))}
                series={[
                  { key: "normalH", label: "Normal hours", color: 0 },
                  { key: "otH", label: "Overtime hours", color: 1 },
                ]} />
            </ChartCard>

            <div className="grid gap-4 xl:grid-cols-2">
              <ChartCard
                title={view === "monthly" ? "Working hours per month" : "Working hours per year"}
                loading={loading}
                empty={periodTotal.totalSeconds === 0}
                legend={[
                  { label: "Normal hours", color: colors.series[0] },
                  { label: "Overtime hours", color: colors.series[1] },
                ]}
                table={{ columns: [{ key: "p", label: "Period" }, { key: "h", label: "Hours", align: "right" }, { key: "o", label: "OT hours", align: "right" }], rows: salaryData.map((d) => ({ p: d.label, h: d.hours.toFixed(2), o: d.otH.toFixed(2) })) }}
              >
                <Bars data={salaryData} xKey="label" colors={colors} format={(v) => `${v.toFixed(2)} h`} axisFormat={(v) => `${v}`}
                  series={[
                    { key: "normalH", label: "Normal hours", color: 0 },
                    { key: "otH", label: "Overtime hours", color: 1 },
                  ]} />
              </ChartCard>
              <ChartCard
                title="Overtime earnings"
                loading={loading}
                empty={otPay(periodTotal) === 0}
                legend={[
                  { label: "OT level 1", color: colors.series[1] },
                  { label: "OT level 2", color: colors.series[2] },
                ]}
                table={{ columns: [{ key: "p", label: "Period" }, { key: "o", label: "OT earnings", align: "right" }], rows: salaryData.map((d) => ({ p: d.label, o: moneyV(d.overtime) })) }}
              >
                <Bars data={salaryData} xKey="label" colors={colors} format={moneyV} axisFormat={axisMoney}
                  series={[
                    { key: "ot1", label: "OT level 1", color: 1 },
                    { key: "ot2", label: "OT level 2", color: 2 },
                  ]} />
              </ChartCard>
              <ChartCard
                title="Attendance trend"
                description="Days worked per period"
                loading={loading}
                empty={periodTotal.days === 0}
                table={{ columns: [{ key: "p", label: "Period" }, { key: "d", label: "Days", align: "right" }], rows: salaryData.map((d) => ({ p: d.label, d: d.days })) }}
              >
                <Lines data={salaryData} xKey="label" colors={colors} format={(v) => `${v} days`} axisFormat={(v) => `${v}`}
                  series={[{ key: "days", label: "Working days", color: 0 }]} />
              </ChartCard>
              <ChartCard
                title="Average daily hours"
                loading={loading}
                empty={periodTotal.days === 0}
                table={{ columns: [{ key: "p", label: "Period" }, { key: "a", label: "Avg hours/day", align: "right" }], rows: salaryData.map((d) => ({ p: d.label, a: d.avgH.toFixed(2) })) }}
              >
                <Lines data={salaryData} xKey="label" colors={colors} format={(v) => `${v.toFixed(2)} h`} axisFormat={(v) => `${v}h`}
                  series={[{ key: "avgH", label: "Average hours per day", color: 2 }]} />
              </ChartCard>
            </div>
          </>
        )}

        {tab === "financial" && (
          <FinancialAnalytics
            view={view}
            year={year}
            month={month}
            setMonth={setMonth}
            current={current}
            categories={categories}
            closings={closingList}
            catFilter={catFilter}
            byMonth={byMonth}
            loading={loading || cats.isLoading || closings.isLoading || txns.isLoading}
          />
        )}
      </div>
    </>
  );
}

function MonthCompare({ compare, setCompare, max }: { compare: string[]; setCompare: (v: string[]) => void; max: string }) {
  const [adding, setAdding] = useState("");
  return (
    <Card>
      <CardBody className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm font-medium">Compare months:</span>
        {[...compare].sort().map((m) => (
          <span key={m} className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-1 pl-3 pr-1 text-sm text-primary-text">
            {fmtMonth(m)}
            <button type="button" aria-label={`Remove ${fmtMonth(m)}`} onClick={() => setCompare(compare.filter((x) => x !== m))}
              className="grid h-7 w-7 place-items-center rounded-full hover:bg-primary/15">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        {compare.length < 12 && (
          <span className="inline-flex items-center gap-1">
            <label className="sr-only" htmlFor="add-month">Add month</label>
            <Input id="add-month" type="month" max={max} value={adding} onChange={(e) => setAdding(e.target.value)} className="h-9 w-auto md:h-9" />
            <button
              type="button"
              disabled={!adding || compare.includes(adding)}
              onClick={() => {
                setCompare([...compare, adding]);
                setAdding("");
              }}
              aria-label="Add month to comparison"
              className="grid h-9 w-9 place-items-center rounded-lg border border-border text-muted hover:bg-subtle disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
          </span>
        )}
      </CardBody>
    </Card>
  );
}

function FinancialAnalytics({
  view,
  year,
  month,
  setMonth,
  current,
  categories,
  closings,
  catFilter,
  byMonth,
  loading,
}: {
  view: "monthly" | "yearly";
  year: string;
  month: string;
  setMonth: (m: string) => void;
  current: string;
  categories: Category[];
  closings: MonthClosing[];
  catFilter: string;
  byMonth: Map<string, Totals>;
  loading: boolean;
}) {
  const { currency } = usePrefs();
  const txns = useTransactions();
  const colors = useChartColors();
  const money = (c: number) => fmtMoney(c, currency);
  const moneyV = (v: number) => money(Math.round(v * 100));
  const axisMoney = (v: number) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim();
  const transactions = txns.data ?? [];
  const visibleCats = categories.filter((c) => catFilter === "all" || c.id === catFilter);
  const closingOf = (m: string) => closings.find((c) => c.month.slice(0, 7) === m);

  // Allocation donut for the selected month
  const closing = closingOf(month);
  const monthSalary = closing ? cents(closing.total_salary) : (byMonth.get(month)?.totalPay ?? 0);
  const allocLines = closing
    ? closing.month_allocations.map((a) => ({ name: a.category_name, value: cents(a.amount), color: a.color }))
    : allocate(monthSalary, categories.filter((c) => c.is_active && c.percentage > 0)).lines.map((l) => ({
        name: l.name,
        value: l.amount,
        color: categories.find((c) => c.id === l.id)?.color ?? colors.series[0],
      }));
  const unalloc = monthSalary - allocLines.reduce((s, l) => s + l.value, 0);
  const donut = [
    ...allocLines.filter((l) => l.value > 0).map((l) => ({ ...l, value: l.value / 100 })),
    ...(unalloc > 0 ? [{ name: "Unallocated", value: unalloc / 100, color: colors.grid }] : []),
  ];

  // Periods
  const months = view === "monthly" ? monthsBetween(`${year}-01`, `${year}-12`).filter((m) => m <= current) : [];
  const yearsList = [...new Set([...closings.map((c) => c.month.slice(0, 4)), ...transactions.map((t) => t.txn_date.slice(0, 4)), current.slice(0, 4)])].sort();

  const catAlloc = (m: string | null, y: string | null) => {
    const row: Record<string, number | string> = { period: m ?? y ?? "" };
    for (const c of visibleCats) row[c.id] = 0;
    for (const cl of closings) {
      if (m && cl.month.slice(0, 7) !== m) continue;
      if (y && cl.month.slice(0, 4) !== y) continue;
      for (const a of cl.month_allocations) if (row[a.category_id] !== undefined) row[a.category_id] = Number(row[a.category_id]) + cents(a.amount) / 100;
    }
    return row;
  };
  const allocByPeriod = view === "monthly" ? months.map((m) => catAlloc(m, null)) : yearsList.map((y) => catAlloc(null, y));

  const inCat = (id: string) => catFilter === "all" || id === catFilter;
  const flowFor = (match: (d: string) => boolean) => {
    const planned = closings.filter((c) => match(c.month)).reduce((s, c) => s + c.month_allocations.filter((a) => inCat(a.category_id)).reduce((x, a) => x + cents(a.amount), 0), 0);
    const actual = transactions
      .filter((t) => match(t.for_month) && inCat(t.category_id) && t.type !== "withdrawal" && t.type !== "transfer_out")
      .reduce((s, t) => s + cents(t.amount), 0);
    const salary = closings.filter((c) => match(c.month)).reduce((s, c) => s + cents(c.total_salary), 0);
    const expenses = closings.filter((c) => match(c.month)).reduce((s, c) => s + c.month_allocations.filter((a) => !a.is_savings).reduce((x, a) => x + cents(a.amount), 0), 0);
    return { planned: planned / 100, actual: actual / 100, salary: salary / 100, expenses: expenses / 100 };
  };
  const flows =
    view === "monthly"
      ? months.map((m) => ({ period: m, label: fmtMonthShort(m), ...flowFor((d) => d.slice(0, 7) === m) }))
      : yearsList.map((y) => ({ period: y, label: y, ...flowFor((d) => d.slice(0, 4) === y) }));

  // Balance growth
  const growthMonths = view === "monthly" ? months : monthsBetween(`${yearsList[0]}-01`, current);
  const growth = balanceSeries(categories, transactions, growthMonths).map((r) => ({
    month: r.month as string,
    savings: Number(r.savings) / 100,
    ...Object.fromEntries(visibleCats.map((c) => [c.id, Number(r[c.id]) / 100])),
  }));
  const savingsNow = categories.filter((c) => c.is_savings).reduce((s, c) => s + transactions.filter((t) => t.category_id === c.id).reduce((x, t) => x + cents(t.amount), 0), 0);
  const yearlySavings = yearsList.map((y) => {
    const net = transactions
      .filter((t) => t.txn_date.slice(0, 4) === y && inCat(t.category_id) && (catFilter !== "all" || categories.find((c) => c.id === t.category_id)?.is_savings))
      .reduce((s, t) => s + cents(t.amount), 0);
    return { year: y, net: net / 100 };
  });

  const catSeries = visibleCats.map((c) => ({ key: c.id, label: c.name, color: c.color }));
  const catLegend = visibleCats.map((c) => ({ label: c.name, color: c.color }));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        <StatCard className="col-span-2 lg:col-span-1" label="Total accumulated savings" value={money(savingsNow)} tone="success" loading={loading} />
        <StatCard label="Planned (period)" value={moneyV(flows.reduce((s, f) => s + f.planned, 0))} loading={loading} />
        <StatCard label="Actually saved (period)" value={moneyV(flows.reduce((s, f) => s + f.actual, 0))} loading={loading} />
        <StatCard label="Allocated to spending" value={moneyV(flows.reduce((s, f) => s + f.expenses, 0))} tone="warning" loading={loading} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <ChartCard
          title="Income allocation"
          description={closing ? `Saved allocation · ${fmtMonth(month)}` : `Projection · ${fmtMonth(month)}`}
          action={<MonthPicker value={month} onChange={setMonth} max={current} />}
          loading={loading}
          empty={monthSalary === 0}
          legend={donut.map((d) => ({ label: d.name, color: d.color }))}
          table={{ columns: [{ key: "n", label: "Category" }, { key: "v", label: "Amount", align: "right" }], rows: donut.map((d) => ({ n: d.name, v: moneyV(d.value) })) }}
          height={260}
        >
          <Donut data={donut} colors={colors} format={moneyV} center={{ label: "Salary", value: fmtMoney(monthSalary, currency, { compact: true }) }} />
        </ChartCard>
        <ChartCard
          title="Category-wise allocation"
          description={view === "monthly" ? `Saved allocations per month · ${year}` : "Saved allocations per year"}
          loading={loading}
          empty={allocByPeriod.every((r) => visibleCats.every((c) => !Number(r[c.id])))}
          emptyText="No saved monthly allocations in this period yet."
          legend={catLegend}
          table={{
            columns: [{ key: "p", label: "Period" }, ...visibleCats.map((c) => ({ key: c.id, label: c.name, align: "right" as const }))],
            rows: allocByPeriod.map((r) => ({ p: view === "monthly" ? fmtMonth(String(r.period)) : String(r.period), ...Object.fromEntries(visibleCats.map((c) => [c.id, moneyV(Number(r[c.id]))])) })),
          }}
        >
          <Bars data={allocByPeriod} xKey="period" colors={colors} format={moneyV} axisFormat={axisMoney} labelFormat={view === "monthly" ? fmtMonthShort : undefined} series={catSeries} />
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="Planned allocations vs actual deposits"
          loading={loading}
          empty={flows.every((f) => !f.planned && !f.actual)}
          legend={[
            { label: "Planned", color: colors.series[0] },
            { label: "Actual", color: colors.series[2] },
          ]}
          table={{ columns: [{ key: "p", label: "Period" }, { key: "a", label: "Planned", align: "right" }, { key: "b", label: "Actual", align: "right" }], rows: flows.map((f) => ({ p: f.label, a: moneyV(f.planned), b: moneyV(f.actual) })) }}
        >
          <Bars stacked={false} data={flows} xKey="label" colors={colors} format={moneyV} axisFormat={axisMoney}
            series={[
              { key: "planned", label: "Planned", color: 0 },
              { key: "actual", label: "Actual", color: 2 },
            ]} />
        </ChartCard>
        <ChartCard
          title="Income vs allocated spending"
          description="Allocated salary compared with spending categories"
          loading={loading}
          empty={flows.every((f) => !f.salary)}
          legend={[
            { label: "Salary", color: colors.series[0] },
            { label: "Spending allocation", color: colors.series[1] },
          ]}
          table={{ columns: [{ key: "p", label: "Period" }, { key: "a", label: "Salary", align: "right" }, { key: "b", label: "Spending", align: "right" }], rows: flows.map((f) => ({ p: f.label, a: moneyV(f.salary), b: moneyV(f.expenses) })) }}
        >
          <Bars stacked={false} data={flows} xKey="label" colors={colors} format={moneyV} axisFormat={axisMoney}
            series={[
              { key: "salary", label: "Salary", color: 0 },
              { key: "expenses", label: "Spending allocation", color: 1 },
            ]} />
        </ChartCard>
        <ChartCard
          title="Category-wise balance growth"
          description="Actual balances at each month end"
          loading={loading}
          empty={transactions.length === 0}
          legend={catLegend}
          table={{
            columns: [{ key: "m", label: "Month" }, ...visibleCats.map((c) => ({ key: c.id, label: c.name, align: "right" as const }))],
            rows: growth.map((g) => ({ m: fmtMonth(g.month), ...Object.fromEntries(visibleCats.map((c) => [c.id, moneyV(Number((g as Record<string, unknown>)[c.id]))])) })),
          }}
        >
          <Lines data={growth} xKey="month" colors={colors} format={moneyV} axisFormat={axisMoney} labelFormat={fmtMonthShort} series={catSeries} />
        </ChartCard>
        <ChartCard
          title="Yearly savings growth"
          description={catFilter === "all" ? "Net change of savings categories per year" : "Net change per year"}
          loading={loading}
          empty={yearlySavings.every((y) => !y.net)}
          table={{ columns: [{ key: "y", label: "Year" }, { key: "v", label: "Net change", align: "right" }], rows: yearlySavings.map((y) => ({ y: y.year, v: moneyV(y.net) })) }}
        >
          <Bars data={yearlySavings} xKey="year" colors={colors} format={moneyV} axisFormat={axisMoney} series={[{ key: "net", label: "Net savings", color: 2 }]} />
        </ChartCard>
      </div>
    </>
  );
}
