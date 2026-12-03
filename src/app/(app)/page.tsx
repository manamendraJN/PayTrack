"use client";

import {
  AlertTriangle,
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  Clock,
  Coins,
  PieChart,
  Receipt,
  Settings,
  TrendingUp,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { ChartCard, Bars, useChartColors } from "@/components/charts";
import { ClockButton, useClock, type ClockStatus } from "@/components/clock";
import { Alert, Badge, Button, Card, CardBody, CardHeader, PageHeader, StatCard } from "@/components/ui";
import { allocate } from "@/lib/calc";
import { fmtClock, fmtDate, fmtDuration, fmtLongDate, fmtMoney, fmtPct, fmtTime, monthRange } from "@/lib/format";
import { useAttendanceRange, useCategories, useNow, usePrefs, useRatePeriods } from "@/lib/queries";
import { dayResultToTotals, emptyTotals, liveEstimate, otPay, otSeconds, rowTotals, summarize } from "@/lib/summary";

const STATUS: Record<ClockStatus, { label: string; tone: "neutral" | "success" | "primary" | "warning" }> = {
  loading: { label: "Loading…", tone: "neutral" },
  not_started: { label: "Not checked in", tone: "neutral" },
  working: { label: "Currently working", tone: "success" },
  completed: { label: "Completed", tone: "primary" },
  stale_open: { label: "Action needed", tone: "warning" },
};

export default function DashboardPage() {
  const { tz, currency, timeFormat, settings } = usePrefs();
  const clock = useClock();
  const month = clock.today.slice(0, 7);
  const range = monthRange(month);
  const monthQ = useAttendanceRange(range.start, range.end);
  const ratesQ = useRatePeriods();
  const catsQ = useCategories();
  const colors = useChartColors();
  const working = clock.status === "working";
  const now = useNow(1000, working);

  const money = (c: number) => fmtMoney(c, currency);

  // Today: stored values once completed, live estimate while working
  const live = working && clock.todayRow ? liveEstimate(clock.todayRow, ratesQ.data ?? [], now) : null;
  const today = clock.todayRow?.check_out
    ? rowTotals(clock.todayRow)
    : live
      ? dayResultToTotals(live)
      : emptyTotals();
  const elapsed = working && clock.todayRow ? Math.max(0, (now.getTime() - new Date(clock.todayRow.check_in).getTime()) / 1000) : 0;

  const monthRows = useMemo(() => monthQ.data ?? [], [monthQ.data]);
  const monthTotals = summarize(monthRows);
  const monthWithLive = live ? monthTotals.totalPay + live.totalPay : monthTotals.totalPay;
  const monthOtWithLive = otPay(monthTotals) + (live ? live.ot1Pay + live.ot2Pay : 0);
  const workingDays = monthTotals.days + (working ? 1 : 0);

  const chartData = useMemo(
    () =>
      monthRows
        .filter((r) => r.check_out)
        .map((r) => ({
          date: r.work_date,
          normal: Number(r.normal_pay ?? 0),
          ot1: Number(r.ot1_pay ?? 0),
          ot2: Number(r.ot2_pay ?? 0),
        })),
    [monthRows],
  );

  const activeCats = (catsQ.data ?? []).filter((c) => c.is_active && c.percentage > 0);
  const projection = allocate(monthTotals.totalPay, activeCats);

  const greeting = (() => {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  })();

  return (
    <>
      <PageHeader
        title={`${greeting}${settings?.display_name ? `, ${settings.display_name}` : ""}`}
        description={fmtLongDate(clock.today)}
      />

      <div className="space-y-4">
        {!clock.ratesLoading && !clock.hasRates && (
          <Alert
            tone="warning"
            icon={<Settings className="h-5 w-5" />}
            title="Set your hourly rates to start"
            action={
              <Link href="/settings">
                <Button size="sm">Open Settings</Button>
              </Link>
            }
          >
            Salary is calculated from your weekday and Saturday hourly rates. Add them once and every check-out is calculated automatically.
          </Alert>
        )}
        {clock.status === "stale_open" && clock.open && (
          <Alert
            tone="warning"
            icon={<AlertTriangle className="h-5 w-5" />}
            title="Missing check-out"
            action={
              <Link href={`/attendance?fix=${clock.open.id}`}>
                <Button size="sm">Fix now</Button>
              </Link>
            }
          >
            Your attendance on {fmtDate(clock.open.work_date)} (checked in {fmtTime(clock.open.check_in, tz, timeFormat)}) has no check-out time. Add it to calculate that day&apos;s salary and check in again.
          </Alert>
        )}

        {/* Today hero */}
        <Card className="overflow-hidden">
          <div className="grid gap-0 lg:grid-cols-[1.1fr_1fr]">
            <div className="p-5 md:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Today</h2>
                <Badge tone={STATUS[clock.status].tone}>
                  {working && <span className="pulse-dot h-2 w-2 rounded-full bg-success-solid" aria-hidden />}
                  {STATUS[clock.status].label}
                </Badge>
              </div>
              <p className="tabular mt-3 text-4xl font-semibold tracking-tight md:text-5xl" aria-live="polite">
                {working ? fmtClock(elapsed) : fmtDuration(today.totalSeconds || 0)}
              </p>
              <p className="mt-1 text-sm text-muted">{working ? "Time worked so far" : "Total working time"}</p>
              <dl className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-subtle p-3">
                  <dt className="text-xs text-muted">Check in</dt>
                  <dd className="tabular mt-0.5 text-lg font-semibold">{fmtTime(clock.todayRow?.check_in, tz, timeFormat)}</dd>
                </div>
                <div className="rounded-xl bg-subtle p-3">
                  <dt className="text-xs text-muted">Check out</dt>
                  <dd className="tabular mt-0.5 text-lg font-semibold">{fmtTime(clock.todayRow?.check_out, tz, timeFormat)}</dd>
                </div>
              </dl>
              <ClockButton clock={clock} className="mt-5" />
            </div>
            <div className="border-t border-border bg-subtle/40 p-5 md:p-6 lg:border-l lg:border-t-0">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                {working ? "Today's estimated salary" : "Today's salary"}
              </h2>
              <p className="tabular mt-3 text-3xl font-semibold tracking-tight md:text-4xl">{money(today.totalPay)}</p>
              <ul className="mt-5 space-y-2.5 text-sm">
                <BreakRow label="Normal" hours={today.normalSeconds} amount={money(today.normalPay)} color={colors.series[0]} />
                <BreakRow label="Overtime level 1" hours={today.ot1Seconds} amount={money(today.ot1Pay)} color={colors.series[1]} />
                <BreakRow label="Overtime level 2" hours={today.ot2Seconds} amount={money(today.ot2Pay)} color={colors.series[2]} />
              </ul>
              <Link
                href={`/daily-salary?date=${clock.today}`}
                className="mt-5 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary-text hover:underline"
              >
                View calculation details <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>
        </Card>

        {/* Key figures */}
        <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          <StatCard label="Hours today" value={fmtDuration(today.totalSeconds)} icon={<Clock className="h-4 w-4" />} tone="primary"
            sub={`Normal ${fmtDuration(today.normalSeconds)} · OT ${fmtDuration(otSeconds(today))}`} />
          <StatCard label="Month salary" value={money(monthWithLive)} icon={<Wallet className="h-4 w-4" />} tone="success"
            loading={monthQ.isLoading} sub={live ? "Includes today's running estimate" : "Completed days this month"} />
          <StatCard label="Month overtime earnings" value={money(monthOtWithLive)} icon={<TrendingUp className="h-4 w-4" />} tone="warning"
            loading={monthQ.isLoading} sub={`${fmtDuration(otSeconds(monthTotals))} overtime`} />
          <StatCard label="Working days" value={workingDays} icon={<CalendarDays className="h-4 w-4" />} tone="neutral"
            loading={monthQ.isLoading} sub={`${fmtDuration(monthTotals.totalSeconds)} worked this month`} />
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          <ChartCard
            title="Daily earnings this month"
            description="Normal pay and overtime per completed day"
            loading={monthQ.isLoading}
            empty={chartData.length === 0}
            emptyText="No completed days this month yet."
            legend={[
              { label: "Normal", color: colors.series[0] },
              { label: "OT level 1", color: colors.series[1] },
              { label: "OT level 2", color: colors.series[2] },
            ]}
            table={{
              columns: [
                { key: "date", label: "Date" },
                { key: "normal", label: "Normal", align: "right" },
                { key: "ot", label: "Overtime", align: "right" },
                { key: "total", label: "Total", align: "right" },
              ],
              rows: chartData.map((d) => ({
                date: fmtDate(d.date),
                normal: money(Math.round(d.normal * 100)),
                ot: money(Math.round((d.ot1 + d.ot2) * 100)),
                total: money(Math.round((d.normal + d.ot1 + d.ot2) * 100)),
              })),
            }}
            height={240}
          >
            <Bars
              data={chartData}
              xKey="date"
              colors={colors}
              series={[
                { key: "normal", label: "Normal", color: 0 },
                { key: "ot1", label: "OT level 1", color: 1 },
                { key: "ot2", label: "OT level 2", color: 2 },
              ]}
              format={(v) => money(Math.round(v * 100))}
              axisFormat={(v) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim()}
              labelFormat={(l) => String(Number(l.slice(8)))}
            />
          </ChartCard>

          <Card>
            <CardHeader
              title="Financial summary"
              description="How this month's salary so far would be allocated"
              icon={<PieChart className="h-5 w-5" />}
            />
            <CardBody className="pt-3">
              {activeCats.length === 0 ? (
                <p className="text-sm text-muted">No active allocation categories.</p>
              ) : (
                <ul className="space-y-3">
                  {projection.lines.map((l) => {
                    const cat = activeCats.find((c) => c.id === l.id)!;
                    return (
                      <li key={l.id}>
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: cat.color }} aria-hidden />
                            <span className="truncate">{l.name}</span>
                            <span className="text-xs text-muted">{fmtPct(l.percentage)}</span>
                          </span>
                          <span className="tabular font-medium">{money(l.amount)}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle">
                          <div className="h-full rounded-full" style={{ width: `${Math.min(100, l.percentage)}%`, background: cat.color }} />
                        </div>
                      </li>
                    );
                  })}
                  {projection.unallocated > 0 && (
                    <li className="flex justify-between border-t border-border pt-3 text-sm">
                      <span className="text-muted">Unallocated</span>
                      <span className="tabular font-medium">{money(projection.unallocated)}</span>
                    </li>
                  )}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        {/* Quick actions */}
        <nav aria-label="Quick links" className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { href: "/attendance", label: "Attendance history", icon: CalendarCheck },
            { href: "/daily-salary", label: "Daily salary details", icon: Receipt },
            { href: "/monthly-salary", label: "Monthly salary", icon: CalendarRange },
            { href: "/finance", label: "Financial summary", icon: Coins },
          ].map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="group flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm font-medium shadow-card transition-colors hover:border-primary/40 hover:bg-primary-soft/40"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-subtle text-muted group-hover:text-primary-text">
                <Icon className="h-4.5 w-4.5" aria-hidden />
              </span>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </>
  );
}

function BreakRow({ label, hours, amount, color }: { label: string; hours: number; amount: string; color: string }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden />
        {label}
        <span className="text-xs text-muted">{fmtDuration(hours)}</span>
      </span>
      <span className="tabular font-medium">{amount}</span>
    </li>
  );
}
