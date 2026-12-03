"use client";

import { History } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Dialog, Field, Input, Textarea } from "@/components/ui";
import { computeShift } from "@/lib/calc";
import {
  addDays,
  dateInTz,
  fmtDate,
  fmtDateTime,
  fmtDowLong,
  fmtDuration,
  fmtMoney,
  fmtTime,
  timeInTz,
  todayISO,
  zonedToUtc,
} from "@/lib/format";
import { must, useAction, useAudit, usePrefs, useRatePeriods } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import type { Attendance } from "@/lib/types";

/* -------------------------------------------------------------------------- */
/* Add / edit attendance                                                       */
/* -------------------------------------------------------------------------- */

interface AttendanceFormProps {
  open: boolean;
  onClose: () => void;
  record?: Attendance | null;
  defaultDate?: string;
}

/** Mounted only while open, so the form always starts from the record. */
export function AttendanceFormDialog(props: AttendanceFormProps) {
  return props.open ? <AttendanceForm {...props} /> : null;
}

function AttendanceForm({ open, onClose, record, defaultDate }: AttendanceFormProps) {
  const { tz, currency, timeFormat } = usePrefs();
  const rates = useRatePeriods();
  const editing = Boolean(record);

  const [date, setDate] = useState(() => record?.work_date ?? defaultDate ?? todayISO(tz));
  const [inTime, setInTime] = useState(() => (record ? timeInTz(record.check_in, tz) : "08:00"));
  const [outTime, setOutTime] = useState(() => (record ? (record.check_out ? timeInTz(record.check_out, tz) : "") : "17:00"));
  const [nextDay, setNextDay] = useState(() =>
    Boolean(record?.check_out && dateInTz(record.check_out, tz) !== record.work_date),
  );
  const [note, setNote] = useState(record?.note ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const checkIn = date && inTime ? zonedToUtc(date, inTime, tz) : null;
  const checkOut = date && outTime ? zonedToUtc(nextDay ? addDays(date, 1) : date, outTime, tz) : null;

  const preview = checkIn && checkOut && checkOut > checkIn ? computeShift(rates.data ?? [], date, checkIn, checkOut) : null;

  const save = useAction(
    async () => {
      const payload = {
        work_date: date,
        check_in: checkIn!.toISOString(),
        check_out: checkOut ? checkOut.toISOString() : null,
        note: note.trim() || null,
        edit_reason: reason.trim() || null,
      };
      if (record) {
        return must(getSupabase().from("attendance").update(payload).eq("id", record.id).select().single());
      }
      return must(getSupabase().from("attendance").insert(payload).select().single());
    },
    { tables: ["attendance"], success: editing ? "Attendance updated" : "Attendance added" },
  );

  const validate = (): string | null => {
    if (!date) return "Choose a date.";
    if (date > todayISO(tz)) return "You can't add attendance for a future date.";
    if (!inTime) return "Enter the check-in time.";
    if (checkOut && checkIn && checkOut <= checkIn) return "Check-out must be after check-in. Tick “next day” for overnight shifts.";
    if (checkOut && checkIn && checkOut.getTime() - checkIn.getTime() > 24 * 3600 * 1000) return "A shift can't be longer than 24 hours.";
    if (checkOut && checkOut.getTime() > Date.now() + 5 * 60 * 1000) return "Check-out can't be in the future.";
    if (editing && !reason.trim()) return "Please give a short reason for this correction (kept in the audit history).";
    return null;
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate();
    setError(v);
    if (v) return;
    save.mutate(undefined, { onSuccess: onClose });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? "Edit attendance" : "Add attendance manually"}
      description={editing ? `${fmtDowLong(record!.work_date)}, ${fmtDate(record!.work_date)}` : "For a missed check-in or check-out"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="attendance-form" loading={save.isPending}>
            {editing ? "Save changes" : "Add record"}
          </Button>
        </>
      }
    >
      <form id="attendance-form" onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Work date" required>
          {(p) => <Input {...p} type="date" value={date} max={todayISO(tz)} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Check-in time" required>
            {(p) => <Input {...p} type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} />}
          </Field>
          <Field label="Check-out time" hint="Leave empty if still working">
            {(p) => <Input {...p} type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} />}
          </Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={nextDay}
            onChange={(e) => setNextDay(e.target.checked)}
            className="h-5 w-5 rounded accent-[var(--primary)]"
          />
          Check-out is on the next day (overnight shift)
        </label>
        <Field label="Note">
          {(p) => <Input {...p} value={note} maxLength={500} placeholder="Optional" onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {editing && (
          <Field label="Reason for correction" required hint="Saved in the audit history">
            {(p) => (
              <Textarea
                {...p}
                value={reason}
                maxLength={300}
                placeholder="e.g. Forgot to check out"
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        )}

        <div className="rounded-xl bg-subtle p-4 text-sm">
          <p className="mb-2 font-medium">Calculation preview</p>
          {preview ? (
            <ul className="space-y-1 tabular">
              <li className="flex justify-between"><span className="text-muted">Total time</span><span>{fmtDuration(preview.totalSeconds)}</span></li>
              <li className="flex justify-between"><span className="text-muted">Normal {fmtDuration(preview.normalSeconds)} × {preview.rates[0]}</span><span>{fmtMoney(preview.normalPay, currency)}</span></li>
              <li className="flex justify-between"><span className="text-muted">OT 1 {fmtDuration(preview.ot1Seconds)} × {preview.rates[1]}</span><span>{fmtMoney(preview.ot1Pay, currency)}</span></li>
              <li className="flex justify-between"><span className="text-muted">OT 2 {fmtDuration(preview.ot2Seconds)} × {preview.rates[2]}</span><span>{fmtMoney(preview.ot2Pay, currency)}</span></li>
              <li className="flex justify-between border-t border-border pt-1 font-semibold"><span>Daily salary</span><span>{fmtMoney(preview.totalPay, currency)}</span></li>
            </ul>
          ) : checkIn && checkOut ? (
            (rates.data ?? []).length === 0 || !computeShift(rates.data ?? [], date, checkIn, new Date(checkIn.getTime() + 1000)) ? (
              <p className="text-warning">No hourly rates are configured for this date. Add a rate period in Settings first.</p>
            ) : (
              <p className="text-muted">Check-out must be after check-in.</p>
            )
          ) : (
            <p className="text-muted">Add a check-out time to see the salary for this day.</p>
          )}
          {checkIn && <p className="mt-2 text-xs text-muted">Times are in {tz} · check-in {fmtTime(checkIn.toISOString(), tz, timeFormat)}</p>}
        </div>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Audit history                                                               */
/* -------------------------------------------------------------------------- */

const SOURCE_LABEL: Record<string, string> = {
  check_in: "Checked in",
  check_out: "Checked out",
  manual: "Manual change",
  recalculate: "Recalculated with current rates",
  restore: "Restored from backup",
};

export function AuditDialog({ record, onClose }: { record: Attendance | null; onClose: () => void }) {
  const { tz, timeFormat, currency } = usePrefs();
  const audit = useAudit("attendance", record?.id ?? null);

  return (
    <Dialog
      open={Boolean(record)}
      onClose={onClose}
      title="Change history"
      description={record ? `${fmtDowLong(record.work_date)}, ${fmtDate(record.work_date)}` : undefined}
    >
      {audit.isLoading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : (audit.data ?? []).length === 0 ? (
        <p className="text-sm text-muted">No history recorded.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-border pl-5">
          {audit.data!.map((e) => {
            const o = (e.old_data ?? {}) as Partial<Attendance>;
            const n = (e.new_data ?? {}) as Partial<Attendance>;
            const changes: string[] = [];
            if (e.action === "update") {
              if (o.check_in !== n.check_in) changes.push(`Check-in ${fmtTime(o.check_in, tz, timeFormat)} → ${fmtTime(n.check_in, tz, timeFormat)}`);
              if (o.check_out !== n.check_out) changes.push(`Check-out ${fmtTime(o.check_out, tz, timeFormat)} → ${fmtTime(n.check_out, tz, timeFormat)}`);
              if (o.work_date !== n.work_date) changes.push(`Date ${o.work_date} → ${n.work_date}`);
              if (o.total_pay !== n.total_pay)
                changes.push(
                  `Salary ${o.total_pay == null ? "—" : fmtMoney(Math.round(Number(o.total_pay) * 100), currency)} → ${n.total_pay == null ? "—" : fmtMoney(Math.round(Number(n.total_pay) * 100), currency)}`,
                );
              if (o.note !== n.note) changes.push("Note changed");
            }
            return (
              <li key={e.id} className="relative">
                <span className="absolute -left-[26px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary" aria-hidden />
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">
                    {e.action === "insert" ? (e.source === "check_in" ? "Checked in" : "Record created") : e.action === "delete" ? "Deleted" : SOURCE_LABEL[e.source] ?? e.source}
                  </p>
                  {e.source === "manual" && <Badge tone="warning">Manual</Badge>}
                </div>
                <p className="text-xs text-muted">{fmtDateTime(e.changed_at, tz, timeFormat)}</p>
                {changes.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-sm tabular">
                    {changes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                )}
                {e.reason && e.action !== "insert" && <p className="mt-1 text-sm italic text-muted">“{e.reason}”</p>}
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-6 flex items-center gap-1.5 text-xs text-muted">
        <History className="h-3.5 w-3.5" aria-hidden /> History is written by the database and can&apos;t be edited.
      </p>
    </Dialog>
  );
}
