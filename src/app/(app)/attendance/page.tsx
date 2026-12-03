"use client";

import { AlertTriangle, CalendarDays, History, List, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AttendanceFormDialog, AuditDialog } from "@/components/attendance-dialogs";
import { ClockButton, useClock } from "@/components/clock";
import { useConfirm } from "@/components/providers";
import {
  Badge,
  Button,
  Card,
  CardBody,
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
import { addDays, fmtDate, fmtDow, fmtDuration, fmtMoney, fmtTime, monthRange, todayISO } from "@/lib/format";
import { must, useAction, useAttendanceRange, usePrefs } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import { summarize } from "@/lib/summary";
import type { Attendance } from "@/lib/types";
import { cents, cn } from "@/lib/utils";

function statusOf(r: Attendance, today: string) {
  if (!r.check_out) return r.work_date === today ? "working" : "incomplete";
  return "completed";
}

function StatusBadge({ r, today }: { r: Attendance; today: string }) {
  const s = statusOf(r, today);
  return (
    <span className="inline-flex flex-wrap gap-1">
      {s === "working" && <Badge tone="success">Working</Badge>}
      {s === "incomplete" && (
        <Badge tone="warning">
          <AlertTriangle className="h-3 w-3" aria-hidden /> Incomplete
        </Badge>
      )}
      {s === "completed" && <Badge tone="primary">Completed</Badge>}
      {r.is_manual && <Badge>Edited</Badge>}
    </span>
  );
}

export default function AttendancePage() {
  const { tz, currency, timeFormat } = usePrefs();
  const today = todayISO(tz);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [view, setView] = useState<"list" | "calendar">("list");
  const range = monthRange(month);
  const q = useAttendanceRange(range.start, range.end);
  const rows = useMemo(() => [...(q.data ?? [])].sort((a, b) => b.work_date.localeCompare(a.work_date)), [q.data]);
  const totals = summarize(rows);
  const incomplete = rows.filter((r) => statusOf(r, today) === "incomplete").length;
  const clock = useClock();
  const confirm = useConfirm();

  const [form, setForm] = useState<{ open: boolean; record?: Attendance | null; date?: string }>({ open: false });
  const [audit, setAudit] = useState<Attendance | null>(null);

  // Deep link: /attendance?fix=<id> opens the record for correction
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("fix");
    if (!id) return;
    getSupabase()
      .from("attendance")
      .select("*")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setMonth(data.work_date.slice(0, 7));
          setForm({ open: true, record: data as Attendance });
        }
      });
  }, []);

  const del = useAction(
    async (id: string) => must(getSupabase().from("attendance").delete().eq("id", id)),
    { tables: ["attendance"], success: "Attendance deleted" },
  );
  const onDelete = async (r: Attendance) => {
    const ok = await confirm({
      title: "Delete this attendance record?",
      description: `${fmtDate(r.work_date)} will be removed from your salary. The deletion is kept in the audit history.`,
      confirmText: "Delete",
      tone: "danger",
    });
    if (ok) del.mutate(r.id);
  };

  const money = (v: number | null) => (v === null ? "—" : fmtMoney(cents(v), currency));

  return (
    <>
      <PageHeader
        title="Attendance"
        description="Check in and out, and keep your attendance history accurate."
        actions={
          <Button onClick={() => setForm({ open: true, record: null })}>
            <Plus className="h-4 w-4" aria-hidden /> Add manually
          </Button>
        }
      />

      <div className="space-y-4">
        <Card>
          <CardBody className="grid items-center gap-4 md:grid-cols-[1fr_minmax(0,320px)]">
            <div>
              <p className="text-sm text-muted">Today · {fmtDate(today)}</p>
              <p className="mt-1 text-lg font-semibold">
                {clock.status === "working"
                  ? `Working since ${fmtTime(clock.todayRow?.check_in, tz, timeFormat)}`
                  : clock.status === "completed"
                    ? `Completed · ${fmtTime(clock.todayRow?.check_in, tz, timeFormat)} – ${fmtTime(clock.todayRow?.check_out, tz, timeFormat)}`
                    : clock.status === "stale_open"
                      ? "Complete your previous attendance first"
                      : "Not checked in yet"}
              </p>
            </div>
            <ClockButton clock={clock} className="h-14 text-base" />
          </CardBody>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <MonthPicker value={month} onChange={setMonth} max={today.slice(0, 7)} />
          <Segmented
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "list", label: <span className="flex items-center gap-1.5"><List className="h-4 w-4" aria-hidden />List</span> },
              { value: "calendar", label: <span className="flex items-center gap-1.5"><CalendarDays className="h-4 w-4" aria-hidden />Calendar</span> },
            ]}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="Working days" value={totals.days} loading={q.isLoading} />
          <StatCard label="Hours worked" value={fmtDuration(totals.totalSeconds)} loading={q.isLoading} />
          <StatCard label="Overtime" value={fmtDuration(totals.ot1Seconds + totals.ot2Seconds)} loading={q.isLoading} />
          <StatCard
            label="Incomplete records"
            value={incomplete}
            tone={incomplete ? "warning" : "neutral"}
            icon={incomplete ? <AlertTriangle className="h-4 w-4" /> : undefined}
            loading={q.isLoading}
          />
        </div>

        {view === "calendar" ? (
          <CalendarView
            month={month}
            rows={rows}
            today={today}
            onPick={(date, record) => (record ? setForm({ open: true, record }) : setForm({ open: true, record: null, date }))}
          />
        ) : (
          <Card>
            {q.isLoading ? (
              <div className="space-y-2 p-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <EmptyState
                icon={<CalendarDays className="h-5 w-5" />}
                title="No attendance this month"
                description="Records appear here when you check in, or you can add a missed day manually."
              />
            ) : (
              <>
                {/* Mobile: cards */}
                <ul className="divide-y divide-border md:hidden">
                  {rows.map((r) => {
                    const s = statusOf(r, today);
                    return (
                      <li key={r.id} className={cn("p-4", s === "incomplete" && "bg-warning-soft/60")}>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-medium">
                              {fmtDow(r.work_date)}, {fmtDate(r.work_date)}
                            </p>
                            <p className="tabular mt-0.5 text-sm text-muted">
                              {r.check_out
                                ? `${fmtTime(r.check_in, tz, timeFormat)} – ${fmtTime(r.check_out, tz, timeFormat)} · ${fmtDuration(r.total_seconds)}`
                                : `Checked in ${fmtTime(r.check_in, tz, timeFormat)} · no check-out yet`}
                            </p>
                          </div>
                          <p className="tabular font-semibold">{money(r.total_pay)}</p>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <StatusBadge r={r} today={today} />
                          <RowActions r={r} onEdit={() => setForm({ open: true, record: r })} onAudit={() => setAudit(r)} onDelete={() => onDelete(r)} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {/* Tablet & desktop: table */}
                <div className="hidden md:block">
                  <TableWrap>
                    <thead>
                      <tr>
                        <th className={th}>Date</th>
                        <th className={th}>Day</th>
                        <th className={th}>Check in</th>
                        <th className={th}>Check out</th>
                        <th className={cn(th, "text-right")}>Hours</th>
                        <th className={cn(th, "text-right")}>Overtime</th>
                        <th className={th}>Status</th>
                        <th className={cn(th, "text-right")}>Salary</th>
                        <th className={cn(th, "text-right")}>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const s = statusOf(r, today);
                        return (
                          <tr key={r.id} className={cn("hover:bg-subtle/50", s === "incomplete" && "bg-warning-soft/60")}>
                            <td className={td}>{fmtDate(r.work_date)}</td>
                            <td className={td}>{fmtDow(r.work_date)}</td>
                            <td className={cn(td, "tabular")}>{fmtTime(r.check_in, tz, timeFormat)}</td>
                            <td className={cn(td, "tabular")}>{fmtTime(r.check_out, tz, timeFormat)}</td>
                            <td className={cn(td, num)}>{fmtDuration(r.total_seconds)}</td>
                            <td className={cn(td, num)}>
                              {r.check_out ? fmtDuration((r.ot1_seconds ?? 0) + (r.ot2_seconds ?? 0)) : "—"}
                            </td>
                            <td className={td}>
                              <StatusBadge r={r} today={today} />
                            </td>
                            <td className={cn(td, num, "font-medium")}>{money(r.total_pay)}</td>
                            <td className={cn(td, "text-right")}>
                              <RowActions r={r} onEdit={() => setForm({ open: true, record: r })} onAudit={() => setAudit(r)} onDelete={() => onDelete(r)} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="font-semibold">
                        <td className={td} colSpan={4}>Month total</td>
                        <td className={cn(td, num)}>{fmtDuration(totals.totalSeconds)}</td>
                        <td className={cn(td, num)}>{fmtDuration(totals.ot1Seconds + totals.ot2Seconds)}</td>
                        <td className={td} />
                        <td className={cn(td, num)}>{fmtMoney(totals.totalPay, currency)}</td>
                        <td className={td} />
                      </tr>
                    </tfoot>
                  </TableWrap>
                </div>
              </>
            )}
          </Card>
        )}
      </div>

      <AttendanceFormDialog
        open={form.open}
        record={form.record}
        defaultDate={form.date}
        onClose={() => setForm({ open: false })}
      />
      <AuditDialog record={audit} onClose={() => setAudit(null)} />
    </>
  );
}

function RowActions({ r, onEdit, onAudit, onDelete }: { r: Attendance; onEdit: () => void; onAudit: () => void; onDelete: () => void }) {
  const btn = "grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg";
  return (
    <span className="inline-flex items-center gap-0.5">
      <button type="button" className={btn} onClick={onEdit} aria-label={`Edit ${r.work_date}`} title="Edit">
        <Pencil className="h-4 w-4" />
      </button>
      <button type="button" className={btn} onClick={onAudit} aria-label={`History of ${r.work_date}`} title="Change history">
        <History className="h-4 w-4" />
      </button>
      <button type="button" className={cn(btn, "hover:text-danger")} onClick={onDelete} aria-label={`Delete ${r.work_date}`} title="Delete">
        <Trash2 className="h-4 w-4" />
      </button>
    </span>
  );
}

function CalendarView({
  month,
  rows,
  today,
  onPick,
}: {
  month: string;
  rows: Attendance[];
  today: string;
  onPick: (date: string, record?: Attendance) => void;
}) {
  const { currency } = usePrefs();
  const { start, days } = monthRange(month);
  const byDate = new Map(rows.map((r) => [r.work_date, r]));
  const firstDow = new Date(`${start}T00:00:00Z`).getUTCDay(); // weeks start on Sunday (Sunday = 0)
  const cells: (string | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: days }, (_, i) => addDays(start, i))];
  while (cells.length % 7) cells.push(null);

  return (
    <Card className="p-3 md:p-5">
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted md:gap-2">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1 md:gap-2">
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const r = byDate.get(d);
          const s = r ? statusOf(r, today) : null;
          const future = d > today;
          return (
            <button
              key={d}
              type="button"
              disabled={future && !r}
              onClick={() => onPick(d, r)}
              aria-label={`${fmtDate(d)}${r ? `, ${s}, ${fmtDuration(r.total_seconds)}` : ", no record"}`}
              className={cn(
                "flex aspect-square flex-col items-start justify-between rounded-lg border p-1.5 text-left transition-colors md:aspect-[4/3] md:rounded-xl md:p-2",
                "disabled:cursor-default disabled:opacity-40",
                !r && "border-border hover:bg-subtle",
                s === "completed" && "border-primary/30 bg-primary-soft hover:border-primary",
                s === "working" && "border-success/40 bg-success-soft",
                s === "incomplete" && "border-warning/50 bg-warning-soft",
                d === today && "ring-2 ring-primary",
              )}
            >
              <span className="text-xs font-semibold md:text-sm">{Number(d.slice(8))}</span>
              {r && (
                <span className="w-full">
                  <span className="tabular block text-[10px] leading-tight md:text-xs">
                    {s === "incomplete" ? "!" : fmtDuration(r.total_seconds ?? 0)}
                  </span>
                  {r.total_pay !== null && (
                    <span className="tabular hidden text-[11px] text-muted lg:block">
                      {fmtMoney(cents(r.total_pay), currency, { compact: true })}
                    </span>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-primary/30 bg-primary-soft" />Completed</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-success/40 bg-success-soft" />Working</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-warning/50 bg-warning-soft" />Incomplete</li>
        <li>Tap a day to add or edit</li>
      </ul>
    </Card>
  );
}
