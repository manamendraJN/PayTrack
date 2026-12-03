"use client";

import { ChevronLeft, ChevronRight, Info, Receipt } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Input,
  PageHeader,
  Skeleton,
  TableWrap,
  num,
  td,
  th,
} from "@/components/ui";
import { toCents } from "@/lib/calc";
import { addDays, fmtDate, fmtDow, fmtDowLong, fmtDuration, fmtMoney, fmtTime, hours, monthRange, todayISO } from "@/lib/format";
import { useAttendanceRange, useNow, usePrefs, useRatePeriods } from "@/lib/queries";
import { dayResultToTotals, liveEstimate, rowTotals, summarize, type Totals } from "@/lib/summary";
import type { Attendance } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAY_TYPE = { weekday: "Regular rates (Sun – Fri)", saturday: "Saturday rates" } as const;

export default function DailySalaryPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <DailySalary />
    </Suspense>
  );
}

function DailySalary() {
  const { tz, currency, timeFormat } = usePrefs();
  const today = todayISO(tz);
  const param = useSearchParams().get("date");
  const [date, setDate] = useState(() => (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && param <= today ? param : today));

  const month = date.slice(0, 7);
  const range = monthRange(month);
  const q = useAttendanceRange(range.start, range.end);
  const rates = useRatePeriods();
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const record = rows.find((r) => r.work_date === date) ?? null;
  const isOpen = Boolean(record && !record.check_out);
  const now = useNow(1000, isOpen);
  const money = (c: number) => fmtMoney(c, currency);
  const monthTotals = summarize(rows);

  return (
    <>
      <PageHeader title="Daily Salary" description="Exactly how each day's salary was calculated." />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <label className="sr-only" htmlFor="day">Select date</label>
          <Input id="day" type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-auto" />
          <Button variant="outline" size="icon" aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {date !== today && (
            <Button variant="ghost" onClick={() => setDate(today)}>
              Today
            </Button>
          )}
        </div>

        <Card>
          <CardHeader
            title={`${fmtDowLong(date)}, ${fmtDate(date)}`}
            description={
              record
                ? `${fmtTime(record.check_in, tz, timeFormat)} – ${record.check_out ? fmtTime(record.check_out, tz, timeFormat) : "still working"}`
                : "No attendance recorded"
            }
            action={
              record && (
                <div className="flex flex-wrap gap-1.5">
                  {isOpen ? <Badge tone="success">Live estimate</Badge> : <Badge tone="primary">Calculated</Badge>}
                  {record.is_manual && <Badge>Edited</Badge>}
                </div>
              )
            }
          />
          <CardBody>
            {q.isLoading ? (
              <Skeleton className="h-48" />
            ) : !record ? (
              <EmptyState
                icon={<Receipt className="h-5 w-5" />}
                title="Nothing to calculate for this day"
                description="Check in on the dashboard, or add a missed day on the Attendance page."
                action={
                  <Link href="/attendance">
                    <Button variant="outline">Go to Attendance</Button>
                  </Link>
                }
              />
            ) : (
              <Breakdown record={record} live={isOpen ? liveEstimate(record, rates.data ?? [], now) : null} money={money} />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Daily breakdown for the month" description="Select a day to see its calculation" />
          <div className="mt-3">
            {rows.length === 0 ? (
              <EmptyState title="No attendance this month" />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>Date</th>
                    <th className={cn(th, "text-right")}>Normal h</th>
                    <th className={cn(th, "text-right")}>OT 1 h</th>
                    <th className={cn(th, "text-right")}>OT 2 h</th>
                    <th className={cn(th, "text-right")}>Normal pay</th>
                    <th className={cn(th, "text-right")}>OT pay</th>
                    <th className={cn(th, "text-right")}>Daily salary</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].reverse().map((r) => {
                    const t = rowTotals(r);
                    const sel = r.work_date === date;
                    return (
                      <tr
                        key={r.id}
                        onClick={() => setDate(r.work_date)}
                        className={cn("cursor-pointer hover:bg-subtle/60", sel && "bg-primary-soft/60", !r.check_out && "bg-warning-soft/50")}
                      >
                        <td className={td}>
                          <button type="button" className="text-left font-medium" onClick={() => setDate(r.work_date)}>
                            {fmtDow(r.work_date)} {fmtDate(r.work_date)}
                          </button>
                        </td>
                        <td className={cn(td, num)}>{r.check_out ? hours(t.normalSeconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? hours(t.ot1Seconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? hours(t.ot2Seconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? money(t.normalPay) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? money(t.ot1Pay + t.ot2Pay) : "—"}</td>
                        <td className={cn(td, num, "font-semibold")}>{r.check_out ? money(t.totalPay) : "Incomplete"}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className={td}>Total ({monthTotals.days} days)</td>
                    <td className={cn(td, num)}>{hours(monthTotals.normalSeconds).toFixed(2)}</td>
                    <td className={cn(td, num)}>{hours(monthTotals.ot1Seconds).toFixed(2)}</td>
                    <td className={cn(td, num)}>{hours(monthTotals.ot2Seconds).toFixed(2)}</td>
                    <td className={cn(td, num)}>{money(monthTotals.normalPay)}</td>
                    <td className={cn(td, num)}>{money(monthTotals.ot1Pay + monthTotals.ot2Pay)}</td>
                    <td className={cn(td, num)}>{money(monthTotals.totalPay)}</td>
                  </tr>
                </tfoot>
              </TableWrap>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

function Breakdown({
  record,
  live,
  money,
}: {
  record: Attendance;
  live: ReturnType<typeof liveEstimate>;
  money: (c: number) => string;
}) {
  let t: Totals;
  let rates: [number, number, number];
  let basic: number;
  let ot1Until: number;
  let dayType: keyof typeof DAY_TYPE;

  if (live) {
    t = dayResultToTotals(live);
    rates = live.rates;
    basic = Number(live.period.basic_hours);
    ot1Until = Number(live.period.ot1_until_hours);
    dayType = live.dayType;
  } else if (record.check_out && record.total_pay !== null) {
    t = rowTotals(record);
    rates = [Number(record.rate1), Number(record.rate2), Number(record.rate3)];
    basic = Number(record.basic_hours);
    ot1Until = Number(record.ot1_until_hours);
    dayType = record.day_type ?? "weekday";
  } else {
    return <p className="text-sm text-warning">No hourly rates apply to this date. Add a rate period in Settings.</p>;
  }

  const tiers = [
    { label: `Normal (first ${basic}h)`, secs: t.normalSeconds, rate: rates[0], pay: t.normalPay },
    { label: `Overtime level 1 (${basic}h – ${ot1Until}h)`, secs: t.ot1Seconds, rate: rates[1], pay: t.ot1Pay },
    { label: `Overtime level 2 (after ${ot1Until}h)`, secs: t.ot2Seconds, rate: rates[2], pay: t.ot2Pay },
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge tone="neutral">{DAY_TYPE[dayType]}</Badge>
          <span>Total time worked: <strong className="tabular text-fg">{fmtDuration(t.totalSeconds)}</strong></span>
        </div>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {tiers.map((tier, i) => (
            <li key={tier.label} className="flex flex-wrap items-center justify-between gap-2 p-3 md:p-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: `var(--series-${i + 1})` }} aria-hidden />
                  {tier.label}
                </p>
                <p className="tabular mt-0.5 text-sm text-muted">
                  {fmtDuration(tier.secs)} ({hours(tier.secs).toFixed(2)} h) × {money(toCents(tier.rate))}/h
                </p>
              </div>
              <p className="tabular font-semibold">{money(tier.pay)}</p>
            </li>
          ))}
          <li className="flex items-center justify-between gap-2 bg-subtle/60 p-3 md:p-4">
            <p className="font-semibold">{live ? "Estimated daily salary" : "Daily salary"}</p>
            <p className="tabular text-lg font-semibold">{money(t.totalPay)}</p>
          </li>
        </ul>
      </div>
      <div className="space-y-3 text-sm">
        <div className="rounded-xl bg-subtle p-4">
          <p className="mb-2 font-medium">Applied hourly rates</p>
          <dl className="tabular space-y-1">
            <div className="flex justify-between"><dt className="text-muted">Rate 1</dt><dd>{money(toCents(rates[0]))}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Rate 2</dt><dd>{money(toCents(rates[1]))}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Rate 3</dt><dd>{money(toCents(rates[2]))}</dd></div>
          </dl>
        </div>
        <p className="flex gap-2 text-xs text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {live
            ? "Updates every second while you are checked in. The final amount is calculated by the server when you check out."
            : "These rates were saved with the record when it was calculated, so later rate changes don't alter it."}
        </p>
      </div>
    </div>
  );
}

