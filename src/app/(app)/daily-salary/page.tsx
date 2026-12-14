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
import { addDays, dateInTz, fmtDate, fmtDow, fmtDowLong, fmtDuration, fmtMoney, fmtTime, hours, monthRange, todayISO } from "@/lib/format";
import { useAttendanceRange, useNow, usePrefs, useRatePeriods } from "@/lib/queries";
import { dayResultToTotals, liveEstimate, rowTotals, summarize, type Totals } from "@/lib/summary";
import { t, tx } from "@/lib/i18n";
import type { Attendance } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAY_TYPE = { weekday: tx("Regular rates (Sun – Fri)"), saturday: tx("Saturday rates") } as const;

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
  // A date can hold several shifts, each calculated on its own hours
  const shifts = rows.filter((r) => r.work_date === date).sort((a, b) => a.check_in.localeCompare(b.check_in));
  const now = useNow(1000, shifts.some((r) => !r.check_out));
  const money = (c: number) => fmtMoney(c, currency);
  const monthTotals = summarize(rows);

  return (
    <>
      <PageHeader title={t("Daily Salary")} description={t("Exactly how each shift's salary was calculated.")} />

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label={t("Previous day")} onClick={() => setDate(addDays(date, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <label className="sr-only" htmlFor="day">{t("Select date")}</label>
          <Input id="day" type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-auto" />
          <Button variant="outline" size="icon" aria-label={t("Next day")} disabled={date >= today} onClick={() => setDate(addDays(date, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {date !== today && (
            <Button variant="ghost" onClick={() => setDate(today)}>
              {t("Today")}
            </Button>
          )}
        </div>

        {q.isLoading ? (
          <Card>
            <CardBody>
              <Skeleton className="h-48" />
            </CardBody>
          </Card>
        ) : shifts.length === 0 ? (
          <Card>
            <CardHeader title={`${fmtDowLong(date)}, ${fmtDate(date)}`} description={t("No attendance recorded")} />
            <CardBody>
              <EmptyState
                icon={<Receipt className="h-5 w-5" />}
                title={t("Nothing to calculate for this day")}
                description={t("Check in on the dashboard, or add a missed shift on the Attendance page.")}
                action={
                  <Link href="/attendance">
                    <Button variant="outline">{t("Go to Attendance")}</Button>
                  </Link>
                }
              />
            </CardBody>
          </Card>
        ) : (
          shifts.map((record, i) => {
            const isOpen = !record.check_out;
            const endsNextDay = record.check_out && dateInTz(record.check_out, tz) !== record.work_date;
            return (
              <Card key={record.id}>
                <CardHeader
                  title={`${fmtDowLong(date)}, ${fmtDate(date)}${shifts.length > 1 ? ` · ${t("Shift {n} of {total}", { n: i + 1, total: shifts.length })}` : ""}`}
                  description={`${fmtTime(record.check_in, tz, timeFormat)} – ${
                    record.check_out
                      ? `${fmtTime(record.check_out, tz, timeFormat)}${endsNextDay ? ` (${fmtDate(dateInTz(record.check_out, tz))})` : ""}`
                      : t("still working")
                  }`}
                  action={
                    <div className="flex flex-wrap gap-1.5">
                      {isOpen ? <Badge tone="success">{t("Live estimate")}</Badge> : <Badge tone="primary">{t("Calculated")}</Badge>}
                      {record.is_manual && <Badge>{t("Edited")}</Badge>}
                    </div>
                  }
                />
                <CardBody>
                  <Breakdown record={record} live={isOpen ? liveEstimate(record, rates.data ?? [], now) : null} money={money} />
                </CardBody>
              </Card>
            );
          })
        )}

        <Card>
          <CardHeader title={t("Shifts this month")} description={t("Select a shift to see its calculation")} />
          <div className="mt-3">
            {rows.length === 0 ? (
              <EmptyState title={t("No attendance this month")} />
            ) : (
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>{t("Shift")}</th>
                    <th className={cn(th, "text-right")}>{t("Normal h")}</th>
                    <th className={cn(th, "text-right")}>{t("OT 1 h")}</th>
                    <th className={cn(th, "text-right")}>{t("OT 2 h")}</th>
                    <th className={cn(th, "text-right")}>{t("Normal pay")}</th>
                    <th className={cn(th, "text-right")}>{t("OT pay")}</th>
                    <th className={cn(th, "text-right")}>{t("Salary")}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].sort((a, b) => b.check_in.localeCompare(a.check_in)).map((r) => {
                    const tot = rowTotals(r);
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
                          <span className="tabular block text-xs text-muted">
                            {fmtTime(r.check_in, tz, timeFormat)} – {r.check_out ? fmtTime(r.check_out, tz, timeFormat) : "…"}
                          </span>
                        </td>
                        <td className={cn(td, num)}>{r.check_out ? hours(tot.normalSeconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? hours(tot.ot1Seconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? hours(tot.ot2Seconds).toFixed(2) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? money(tot.normalPay) : "—"}</td>
                        <td className={cn(td, num)}>{r.check_out ? money(tot.ot1Pay + tot.ot2Pay) : "—"}</td>
                        <td className={cn(td, num, "font-semibold")}>{r.check_out ? money(tot.totalPay) : t("Incomplete")}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className={td}>{t("Total ({n} days)", { n: monthTotals.days })}</td>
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
  let tot: Totals;
  let rates: [number, number, number];
  let basic: number;
  let ot1Until: number;
  let dayType: keyof typeof DAY_TYPE;

  if (live) {
    tot = dayResultToTotals(live);
    rates = live.rates;
    basic = Number(live.period.basic_hours);
    ot1Until = Number(live.period.ot1_until_hours);
    dayType = live.dayType;
  } else if (record.check_out && record.total_pay !== null) {
    tot = rowTotals(record);
    rates = [Number(record.rate1), Number(record.rate2), Number(record.rate3)];
    basic = Number(record.basic_hours);
    ot1Until = Number(record.ot1_until_hours);
    dayType = record.day_type ?? "weekday";
  } else {
    return <p className="text-sm text-warning">{t("No hourly rates apply to this date. Add a rate period in Settings.")}</p>;
  }

  const tiers = [
    { label: t("Normal (first {h}h)", { h: basic }), secs: tot.normalSeconds, rate: rates[0], pay: tot.normalPay },
    { label: t("Overtime level 1 ({from}h – {to}h)", { from: basic, to: ot1Until }), secs: tot.ot1Seconds, rate: rates[1], pay: tot.ot1Pay },
    { label: t("Overtime level 2 (after {h}h)", { h: ot1Until }), secs: tot.ot2Seconds, rate: rates[2], pay: tot.ot2Pay },
  ];

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge tone="neutral">{t(DAY_TYPE[dayType])}</Badge>
          <span>{t("Total time worked:")} <strong className="tabular text-fg">{fmtDuration(tot.totalSeconds)}</strong></span>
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
            <p className="font-semibold">{live ? t("Estimated shift salary") : t("Shift salary")}</p>
            <p className="tabular text-lg font-semibold">{money(tot.totalPay)}</p>
          </li>
        </ul>
      </div>
      <div className="space-y-3 text-sm">
        <div className="rounded-xl bg-subtle p-4">
          <p className="mb-2 font-medium">{t("Applied hourly rates")}</p>
          <dl className="tabular space-y-1">
            <div className="flex justify-between"><dt className="text-muted">{t("Rate 1")}</dt><dd>{money(toCents(rates[0]))}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">{t("Rate 2")}</dt><dd>{money(toCents(rates[1]))}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">{t("Rate 3")}</dt><dd>{money(toCents(rates[2]))}</dd></div>
          </dl>
        </div>
        <p className="flex gap-2 text-xs text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {live
            ? t("Updates every second while you are checked in. The final amount is calculated by the server when you check out.")
            : t("These rates were saved with the record when it was calculated, so later rate changes don't alter it.")}
        </p>
      </div>
    </div>
  );
}

