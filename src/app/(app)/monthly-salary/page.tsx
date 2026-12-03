"use client";

import { AlertTriangle, CalendarRange, CheckCircle2, RefreshCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Bars, ChartCard, useChartColors } from "@/components/charts";
import { useConfirm } from "@/components/providers";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  MonthPicker,
  PageHeader,
  Segmented,
  Skeleton,
  StatCard,
  TableWrap,
  num,
  td,
  th,
} from "@/components/ui";
import {
  addMonths,
  fmtDate,
  fmtDateTime,
  fmtDow,
  fmtDuration,
  fmtMoney,
  fmtMonth,
  fmtMonthShort,
  fmtTime,
  hours,
  monthRange,
  monthsBetween,
  todayISO,
} from "@/lib/format";
import { must, useAction, useAllAttendance, useClosings, usePrefs } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import { emptyTotals, otPay, otSeconds, summarize, totalsByMonth, totalsByYear } from "@/lib/summary";
import { cents, cn } from "@/lib/utils";

export default function MonthlySalaryPage() {
  const { tz, currency, timeFormat } = usePrefs();
  const today = todayISO(tz);
  const current = today.slice(0, 7);
  const [month, setMonth] = useState(current);
  const [compare, setCompare] = useState<"months" | "years">("months");
  const all = useAllAttendance();
  const closings = useClosings();
  const colors = useChartColors();
  const confirm = useConfirm();
  const money = (c: number) => fmtMoney(c, currency);

  const { start, end } = monthRange(month);
  const rows = useMemo(() => (all.data ?? []).filter((r) => r.work_date >= start && r.work_date <= end), [all.data, start, end]);
  const t = summarize(rows);
  const openCount = rows.filter((r) => !r.check_out).length;
  const closing = (closings.data ?? []).find((c) => c.month.slice(0, 7) === month) ?? null;
  const stale = closing && cents(closing.total_salary) !== t.totalPay;

  const byMonth = useMemo(() => totalsByMonth(all.data ?? []), [all.data]);
  const byYear = useMemo(() => totalsByYear(all.data ?? []), [all.data]);
  const last12 = monthsBetween(addMonths(month, -11), month).map((m) => {
    const x = byMonth.get(m) ?? emptyTotals();
    return { month: m, normal: x.normalPay / 100, overtime: otPay(x) / 100 };
  });
  const years = [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([y, x]) => ({ year: y, normal: x.normalPay / 100, overtime: otPay(x) / 100, totals: x }));

  const recalc = useAction(
    async () => must(getSupabase().rpc("recalculate_attendance", { p_from: start, p_to: end })) as Promise<number>,
    { tables: ["attendance"], success: (n) => `Recalculated ${n} day${n === 1 ? "" : "s"} with the rates effective on each date` },
  );
  const finalize = useAction(
    async () => must(getSupabase().rpc("finalize_month", { p_month: start, p_replace: true })),
    { tables: ["month_closings"], success: "Monthly allocation updated" },
  );

  return (
    <>
      <PageHeader
        title="Monthly Salary"
        description="Totals, daily details and comparisons for any month."
        actions={<MonthPicker value={month} onChange={setMonth} max={current} />}
      />

      <div className="space-y-4">
        {openCount > 0 && (
          <Alert tone="warning" icon={<AlertTriangle className="h-5 w-5" />} title={`${openCount} incomplete record${openCount > 1 ? "s" : ""}`}>
            Days without a check-out time are not included in the totals until they are completed.
          </Alert>
        )}
        {closing && stale && (
          <Alert
            tone="warning"
            icon={<RefreshCcw className="h-5 w-5" />}
            title="Attendance changed after this month was allocated"
            action={
              <Button
                size="sm"
                loading={finalize.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: `Re-allocate ${fmtMonth(month)}?`,
                    description: `The saved allocation (${money(cents(closing.total_salary))}) will be replaced with the current salary (${money(t.totalPay)}) using your current category percentages.`,
                    confirmText: "Re-allocate",
                  });
                  if (ok) finalize.mutate(undefined);
                }}
              >
                Re-allocate
              </Button>
            }
          >
            Allocated salary: {money(cents(closing.total_salary))} · current salary: {money(t.totalPay)}.
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          <StatCard className="col-span-2 lg:col-span-1" label="Total monthly salary" value={money(t.totalPay)} tone="success" loading={all.isLoading}
            sub={closing ? <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Allocated {fmtDateTime(closing.finalized_at, tz, timeFormat)}</span> : month === current ? "Month in progress" : "Not allocated yet"} />
          <StatCard label="Working days" value={t.days} loading={all.isLoading} />
          <StatCard label="Total hours" value={fmtDuration(t.totalSeconds)} loading={all.isLoading} sub={`${hours(t.totalSeconds).toFixed(2)} h`} />
          <StatCard label="Total overtime earnings" value={money(otPay(t))} loading={all.isLoading} sub={`${fmtDuration(otSeconds(t))} overtime`} />
        </div>

        <Card>
          <CardHeader title="Salary breakdown" description={fmtMonth(month)} />
          <div className="mt-3">
            <TableWrap>
              <thead>
                <tr>
                  <th className={th}>Component</th>
                  <th className={cn(th, "text-right")}>Hours</th>
                  <th className={cn(th, "text-right")}>Earnings</th>
                </tr>
              </thead>
              <tbody>
                <tr><td className={td}>Normal working hours</td><td className={cn(td, num)}>{fmtDuration(t.normalSeconds)}</td><td className={cn(td, num)}>{money(t.normalPay)}</td></tr>
                <tr><td className={td}>Overtime level 1</td><td className={cn(td, num)}>{fmtDuration(t.ot1Seconds)}</td><td className={cn(td, num)}>{money(t.ot1Pay)}</td></tr>
                <tr><td className={td}>Overtime level 2</td><td className={cn(td, num)}>{fmtDuration(t.ot2Seconds)}</td><td className={cn(td, num)}>{money(t.ot2Pay)}</td></tr>
                <tr className="text-muted"><td className={td}>Total overtime</td><td className={cn(td, num)}>{fmtDuration(otSeconds(t))}</td><td className={cn(td, num)}>{money(otPay(t))}</td></tr>
              </tbody>
              <tfoot>
                <tr className="font-semibold"><td className={td}>Total monthly salary</td><td className={cn(td, num)}>{fmtDuration(t.totalSeconds)}</td><td className={cn(td, num)}>{money(t.totalPay)}</td></tr>
              </tfoot>
            </TableWrap>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Daily details"
            description="Each day with the rates that were applied"
            action={
              rows.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={recalc.isPending}
                  onClick={async () => {
                    const ok = await confirm({
                      title: `Recalculate ${fmtMonth(month)}?`,
                      description:
                        "Every completed day in this month will be recalculated using the rate period effective on that date. Use this after correcting a rate. The change is recorded in each day's history.",
                      confirmText: "Recalculate",
                    });
                    if (ok) recalc.mutate(undefined);
                  }}
                >
                  <RefreshCcw className="h-4 w-4" aria-hidden /> Recalculate
                </Button>
              )
            }
          />
          <div className="mt-3">
            {all.isLoading ? (
              <Skeleton className="mx-5 mb-5 h-40" />
            ) : rows.length === 0 ? (
              <EmptyState icon={<CalendarRange className="h-5 w-5" />} title="No attendance in this month" />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Day</th>
                    <th className={th}>Check in</th>
                    <th className={th}>Check out</th>
                    <th className={cn(th, "text-right")}>Total</th>
                    <th className={cn(th, "text-right")}>Normal</th>
                    <th className={cn(th, "text-right")}>Overtime</th>
                    <th className={cn(th, "text-right")}>Rates (1 / 2 / 3)</th>
                    <th className={cn(th, "text-right")}>Daily salary</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={cn(!r.check_out && "bg-warning-soft/50")}>
                      <td className={td}>{fmtDate(r.work_date)}</td>
                      <td className={td}>{fmtDow(r.work_date)}</td>
                      <td className={cn(td, "tabular")}>{fmtTime(r.check_in, tz, timeFormat)}</td>
                      <td className={cn(td, "tabular")}>{fmtTime(r.check_out, tz, timeFormat)}</td>
                      <td className={cn(td, num)}>{fmtDuration(r.total_seconds)}</td>
                      <td className={cn(td, num)}>{fmtDuration(r.normal_seconds)}</td>
                      <td className={cn(td, num)}>{r.check_out ? fmtDuration((r.ot1_seconds ?? 0) + (r.ot2_seconds ?? 0)) : "—"}</td>
                      <td className={cn(td, num, "text-muted")}>{r.rate1 !== null ? `${r.rate1} / ${r.rate2} / ${r.rate3}` : "—"}</td>
                      <td className={cn(td, num, "font-medium")}>{r.total_pay !== null ? money(cents(r.total_pay)) : "Incomplete"}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </div>
        </Card>

        <ChartCard
          title={compare === "months" ? "Last 12 months" : "Year by year"}
          description="Normal salary and overtime earnings"
          loading={all.isLoading}
          empty={(compare === "months" ? last12.every((m) => !m.normal && !m.overtime) : years.length === 0)}
          action={
            <Segmented
              label="Compare by"
              value={compare}
              onChange={setCompare}
              options={[
                { value: "months", label: "Months" },
                { value: "years", label: "Years" },
              ]}
            />
          }
          legend={[
            { label: "Normal salary", color: colors.series[0] },
            { label: "Overtime", color: colors.series[1] },
          ]}
          table={{
            columns: [
              { key: "p", label: compare === "months" ? "Month" : "Year" },
              { key: "n", label: "Normal", align: "right" },
              { key: "o", label: "Overtime", align: "right" },
              { key: "t", label: "Total", align: "right" },
            ],
            rows: (compare === "months" ? last12.map((m) => ({ ...m, p: fmtMonth(m.month) })) : years.map((y) => ({ ...y, p: y.year }))).map((r) => ({
              p: r.p,
              n: money(Math.round(r.normal * 100)),
              o: money(Math.round(r.overtime * 100)),
              t: money(Math.round((r.normal + r.overtime) * 100)),
            })),
          }}
        >
          <Bars
            data={compare === "months" ? last12 : years}
            xKey={compare === "months" ? "month" : "year"}
            colors={colors}
            series={[
              { key: "normal", label: "Normal salary", color: 0 },
              { key: "overtime", label: "Overtime", color: 1 },
            ]}
            format={(v) => money(Math.round(v * 100))}
            axisFormat={(v) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim()}
            labelFormat={compare === "months" ? fmtMonthShort : undefined}
          />
        </ChartCard>
      </div>
    </>
  );
}
