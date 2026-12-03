"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Database, Download, KeyRound, Pencil, Plus, ShieldCheck, Trash2, Upload, User } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { applyTheme } from "@/components/app-shell";
import { useConfirm } from "@/components/providers";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
} from "@/components/ui";
import { findRatePeriod } from "@/lib/calc";
import { findAccount, parseBackupFile, type ParsedBackup } from "@/lib/backup-file";
import { errorMessage } from "@/lib/errors";
import { addMonths, fmtDate, fmtMoney, todayISO } from "@/lib/format";
import { must, useAction, usePrefs, useRatePeriods, useSettings, useUser } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import type { RatePeriod, UserSettings } from "@/lib/types";
import { cents, cn, downloadBlob } from "@/lib/utils";

type Tab = "rates" | "general" | "data" | "account";

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>("rates");
  return (
    <>
      <PageHeader title="Settings" description="Hourly rates, preferences, backups and your account." />
      <Segmented
        label="Settings section"
        value={tab}
        onChange={setTab}
        className="mb-4"
        options={[
          { value: "rates", label: "Salary rates" },
          { value: "general", label: "General" },
          { value: "data", label: "Backup & data" },
          { value: "account", label: "Account" },
        ]}
      />
      {tab === "rates" && <RatesSettings />}
      {tab === "general" && <GeneralSettings />}
      {tab === "data" && <DataSettings />}
      {tab === "account" && <AccountSettings />}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Salary rates                                                                */
/* -------------------------------------------------------------------------- */

function RatesSettings() {
  const { tz, currency } = usePrefs();
  const today = todayISO(tz);
  const rates = useRatePeriods();
  const confirm = useConfirm();
  const periods = rates.data ?? [];
  const active = findRatePeriod(periods, today);
  const [dialog, setDialog] = useState<{ open: boolean; period?: RatePeriod | null }>({ open: false });
  const money = (v: number | null) => (v === null ? "—" : fmtMoney(cents(v), currency));

  const del = useAction(async (id: string) => must(getSupabase().from("rate_periods").delete().eq("id", id)), {
    tables: ["rate_periods"],
    success: "Rate period deleted",
  });

  return (
    <div className="space-y-4">
      {!rates.isLoading && periods.length === 0 && (
        <Alert tone="warning" title="No hourly rates yet">
          Add your first rate period so check-outs can be calculated. Use an effective date on or before your first working day.
        </Alert>
      )}

      {active && (
        <Card>
          <CardHeader
            title="Currently active rates"
            description={`Effective from ${fmtDate(active.effective_from)}`}
            icon={<CalendarClock className="h-5 w-5" />}
            action={<Badge tone="success">Active</Badge>}
          />
          <CardBody>
            <RateGrid p={active} money={money} />
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Rate history"
          description="Each period applies from its effective date until the next one starts. Saved days keep the rates they were calculated with."
          action={
            <Button size="sm" onClick={() => setDialog({ open: true, period: null })}>
              <Plus className="h-4 w-4" aria-hidden /> New rate period
            </Button>
          }
        />
        <CardBody>
          {periods.length === 0 ? (
            <EmptyState title="No rate periods" />
          ) : (
            <ul className="space-y-3">
              {periods.map((p) => {
                const status = p.effective_from > today ? "Scheduled" : p.id === active?.id ? "Active" : "Past";
                return (
                  <li key={p.id} className={cn("rounded-xl border p-4", p.id === active?.id ? "border-primary/40" : "border-border")}>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">From {fmtDate(p.effective_from)}</p>
                        <Badge tone={status === "Active" ? "success" : status === "Scheduled" ? "primary" : "neutral"}>{status}</Badge>
                      </div>
                      <div className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setDialog({ open: true, period: p })}>
                          <Pencil className="h-4 w-4" aria-hidden /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="hover:text-danger"
                          onClick={async () => {
                            const ok = await confirm({
                              title: "Delete this rate period?",
                              description: "Periods already used to calculate attendance can't be deleted — add a new period instead.",
                              confirmText: "Delete",
                              tone: "danger",
                            });
                            if (ok) del.mutate(p.id);
                          }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                          <span className="sr-only">Delete</span>
                        </Button>
                      </div>
                    </div>
                    <RateGrid p={p} money={money} compact />
                    {p.note && <p className="mt-2 text-xs text-muted">{p.note}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <RatePeriodDialog
        open={dialog.open}
        period={dialog.period}
        template={active ?? periods[0] ?? null}
        onClose={() => setDialog({ open: false })}
      />
    </div>
  );
}

function RateGrid({ p, money, compact }: { p: RatePeriod; money: (v: number | null) => string; compact?: boolean }) {
  const rows: [string, number | null, number | null, number | null][] = [
    ["Sun – Fri", p.weekday_rate1, p.weekday_rate2, p.weekday_rate3],
    ["Saturday", p.saturday_rate1, p.saturday_rate2, p.saturday_rate3],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="pb-2 font-medium">Day</th>
            <th className="pb-2 text-right font-medium">First {Number(p.basic_hours)}h</th>
            <th className="pb-2 text-right font-medium">{Number(p.basic_hours)}h – {Number(p.ot1_until_hours)}h</th>
            <th className="pb-2 text-right font-medium">After {Number(p.ot1_until_hours)}h</th>
          </tr>
        </thead>
        <tbody className={cn("tabular", compact ? "text-[13px]" : "")}>
          {rows.map(([label, a, b, c]) => (
            <tr key={label} className="border-t border-border">
              <td className="py-2">{label}</td>
              <td className="py-2 text-right">{money(a)}</td>
              <td className="py-2 text-right">{money(b)}</td>
              <td className="py-2 text-right">{money(c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const RATE_KEYS = ["weekday_rate1", "weekday_rate2", "weekday_rate3", "saturday_rate1", "saturday_rate2", "saturday_rate3"] as const;
type RateKey = (typeof RATE_KEYS)[number];

interface RatePeriodDialogProps {
  open: boolean;
  onClose: () => void;
  period?: RatePeriod | null;
  template: RatePeriod | null;
}

function RatePeriodDialog(props: RatePeriodDialogProps) {
  return props.open ? <RatePeriodForm {...props} /> : null;
}

function RatePeriodForm({ open, onClose, period, template }: RatePeriodDialogProps) {
  const { tz, currency } = usePrefs();
  const editing = Boolean(period);
  const src = period ?? template;
  const today = todayISO(tz);
  const [from, setFrom] = useState(
    period ? period.effective_from : template ? `${addMonths(today.slice(0, 7), 1)}-01` : `${today.slice(0, 7)}-01`,
  );
  const [basic, setBasic] = useState(String(src?.basic_hours ?? 8));
  const [ot1, setOt1] = useState(String(src?.ot1_until_hours ?? 10));
  const [vals, setVals] = useState<Record<RateKey, string>>(
    () => Object.fromEntries(RATE_KEYS.map((k) => [k, src?.[k] != null ? String(src[k]) : ""])) as Record<RateKey, string>,
  );
  const [note, setNote] = useState(period?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [usedBy, setUsedBy] = useState(0);

  useEffect(() => {
    if (!period) return;
    let alive = true;
    getSupabase()
      .from("attendance")
      .select("id", { count: "exact", head: true })
      .eq("rate_period_id", period.id)
      .then(({ count }) => alive && setUsedBy(count ?? 0));
    return () => {
      alive = false;
    };
  }, [period]);

  const save = useAction(
    async () => {
      const payload: Record<string, unknown> = {
        effective_from: from,
        basic_hours: Number(basic),
        ot1_until_hours: Number(ot1),
        note: note.trim() || null,
      };
      for (const k of RATE_KEYS) payload[k] = Number(vals[k]);
      if (period) return must(getSupabase().from("rate_periods").update(payload).eq("id", period.id));
      return must(getSupabase().from("rate_periods").insert(payload));
    },
    { tables: ["rate_periods"], success: editing ? "Rate period updated" : "Rate period added" },
  );

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let err: string | null = null;
    const b = Number(basic);
    const o = Number(ot1);
    if (!from) err = "Choose an effective date.";
    else if (!(b > 0 && b <= 24)) err = "Basic hours must be between 0 and 24.";
    else if (!(o >= b && o <= 24)) err = "Overtime level 1 must end at or after the basic hours (max 24).";
    else {
      for (const k of RATE_KEYS) {
        const v = Number(vals[k]);
        if (vals[k] === "" || !Number.isFinite(v) || v < 0) {
          err = "Enter every hourly rate (0 or more).";
          break;
        }
      }
    }
    setError(err);
    if (!err) save.mutate(undefined, { onSuccess: onClose });
  };

  const rateInput = (k: RateKey, label: string) => (
    <Field label={label}>
      {(p) => (
        <Input
          {...p}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={vals[k] ?? ""}
          onChange={(e) => setVals({ ...vals, [k]: e.target.value })}
          className="tabular"
          placeholder="0.00"
        />
      )}
    </Field>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? "Edit rate period" : "New rate period"}
      description={`Hourly rates in ${currency}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="rate-form" loading={save.isPending}>{editing ? "Save" : "Add period"}</Button>
        </>
      }
    >
      <form id="rate-form" onSubmit={onSubmit} className="space-y-5" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        {editing && usedBy > 0 && (
          <Alert tone="warning" title={`${usedBy} saved day${usedBy > 1 ? "s use" : " uses"} this period`}>
            Their salaries keep the values they were calculated with. To change future pay, add a new period instead. If you are correcting a mistake, save and then use “Recalculate” on the Monthly Salary page.
          </Alert>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Effective from" required hint={from ? `Applies to work on or after ${fmtDate(from)}` : undefined}>
            {(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
          </Field>
          <Field label="Basic working hours" hint="Default 8">
            {(p) => <Input {...p} type="number" inputMode="decimal" step="0.25" min={0} max={24} value={basic} onChange={(e) => setBasic(e.target.value)} />}
          </Field>
          <Field label="OT level 1 ends after (h)" hint="Default 10 (9th & 10th hours)">
            {(p) => <Input {...p} type="number" inputMode="decimal" step="0.25" min={0} max={24} value={ot1} onChange={(e) => setOt1(e.target.value)} />}
          </Field>
        </div>

        <fieldset className="rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Regular working days (Sunday – Friday)</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {rateInput("weekday_rate1", `Rate 1 · first ${basic || 8}h`)}
            {rateInput("weekday_rate2", `Rate 2 · ${basic || 8}h – ${ot1 || 10}h`)}
            {rateInput("weekday_rate3", `Rate 3 · after ${ot1 || 10}h`)}
          </div>
        </fieldset>
        <fieldset className="rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Saturday</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {rateInput("saturday_rate1", "Saturday rate 1")}
            {rateInput("saturday_rate2", "Saturday rate 2")}
            {rateInput("saturday_rate3", "Saturday rate 3")}
          </div>
        </fieldset>
        <Field label="Note">
          {(p) => <Input {...p} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Annual increment" />}
        </Field>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* General                                                                     */
/* -------------------------------------------------------------------------- */

// [label, ISO day number] — week shown Sunday first
const DAYS: [string, number][] = [["Sun", 7], ["Mon", 1], ["Tue", 2], ["Wed", 3], ["Thu", 4], ["Fri", 5], ["Sat", 6]];

function GeneralSettings() {
  const { data: s, isLoading } = useSettings();
  if (isLoading || !s) return <Card className="h-64" />;
  return <GeneralForm key={s.updated_at} s={s} />;
}

function GeneralForm({ s }: { s: UserSettings }) {
  const [name, setName] = useState(s.display_name ?? "");
  const [currency, setCurrency] = useState(s.currency);
  const [tz, setTz] = useState(s.timezone);
  const [timeFormat, setTimeFormat] = useState<"12h" | "24h">(s.time_format);
  const [days, setDays] = useState<number[]>(s.working_days);
  const [theme, setTheme] = useState<"system" | "light" | "dark">(s.theme);

  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["Asia/Jerusalem", "UTC"];
    }
  }, []);

  const save = useAction(
    async () =>
      must(
        getSupabase()
          .from("user_settings")
          .update({ display_name: name.trim() || null, currency: currency.trim().toUpperCase(), timezone: tz, time_format: timeFormat, working_days: [...days].sort(), theme })
          .eq("user_id", s.user_id),
      ),
    { tables: ["user_settings"], success: "Settings saved" },
  );

  return (
    <Card>
      <CardHeader title="General" description="Saved to your account and used on every device." />
      <CardBody>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
              toast.error("Currency must be a 3-letter code, e.g. ILS.");
              return;
            }
            applyTheme(theme);
            save.mutate(undefined);
          }}
        >
          <Field label="Display name" hint="Shown on the dashboard and reports">
            {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label="Currency" hint="ISO code, default ILS (₪)">
            {(p) => <Input {...p} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="uppercase" />}
          </Field>
          <Field label="Time zone" hint="Determines the work date and displayed times">
            {(p) => (
              <Select {...p} value={tz} onChange={(e) => setTz(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Time format">
            {(p) => (
              <Select {...p} value={timeFormat} onChange={(e) => setTimeFormat(e.target.value as "12h" | "24h")}>
                <option value="12h">12-hour (5:30 PM)</option>
                <option value="24h">24-hour (17:30)</option>
              </Select>
            )}
          </Field>
          <fieldset className="md:col-span-2">
            <legend className="mb-2 text-sm font-medium">Working days</legend>
            <div className="flex flex-wrap gap-2">
              {DAYS.map(([d, n]) => {
                const on = days.includes(n);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDays(on ? days.filter((x) => x !== n) : [...days, n])}
                    className={cn(
                      "h-11 min-w-14 rounded-xl border px-3 text-sm font-medium transition-colors",
                      on ? "border-primary bg-primary-soft text-primary-text" : "border-border text-muted hover:bg-subtle",
                    )}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted">Used for planning. You can still record attendance on any day — the correct day-of-week rates are always applied.</p>
          </fieldset>
          <Field label="Appearance">
            {(p) => (
              <Select {...p} value={theme} onChange={(e) => setTheme(e.target.value as "system" | "light" | "dark")}>
                <option value="system">Match device</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Select>
            )}
          </Field>
          <div className="flex items-end justify-end md:col-span-2">
            <Button type="submit" loading={save.isPending}>Save settings</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Backup & data                                                               */
/* -------------------------------------------------------------------------- */

function DataSettings() {
  const qc = useQueryClient();
  const { data: user } = useUser();
  const confirm = useConfirm();
  const { tz } = usePrefs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"export" | "restore" | null>(null);

  const download = async () => {
    setBusy("export");
    try {
      const data = await must(getSupabase().rpc("export_backup"));
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `paytrack-backup-${todayISO(tz)}.json`);
      toast.success("Backup downloaded");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (file: File) => {
    let parsed: ParsedBackup;
    try {
      parsed = parseBackupFile(await file.text());
    } catch (e) {
      toast.error((e as Error).message);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    // Full / nightly backups hold every account: use the one that is yours
    const b = findAccount(parsed, { id: user?.id, email: user?.email });
    if (!b) {
      toast.error("This backup has no data for your account. A super admin can restore it from Administration → Backups.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    const json = b;
    const ok = await confirm({
      title: "Restore this backup?",
      description: `Backup from ${b.exported_at ? fmtDate(b.exported_at.slice(0, 10)) : "unknown date"} with ${b.attendance?.length ?? 0} attendance records. Restoring only works on an empty account (for example a new Supabase project) and replaces your rate periods and categories.`,
      confirmText: "Restore",
    });
    if (!ok) return;
    setBusy("restore");
    try {
      const res = (await must(getSupabase().rpc("restore_backup", { p_backup: json }))) as Record<string, number>;
      await qc.invalidateQueries();
      toast.success(`Restored ${res.attendance} attendance records and ${res.transactions} transactions.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Backups" description="Your data lives in Supabase. Keep independent copies too." icon={<Database className="h-5 w-5" />} />
        <CardBody className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-border p-4">
              <p className="font-medium">Download a full backup</p>
              <p className="mt-1 text-sm text-muted">Everything — settings, rates, attendance with salary snapshots, allocations and transactions — as one JSON file.</p>
              <Button className="mt-3" onClick={download} loading={busy === "export"}>
                <Download className="h-4 w-4" aria-hidden /> Download backup
              </Button>
            </div>
            <div className="rounded-xl border border-border p-4">
              <p className="font-medium">Restore from a backup</p>
              <p className="mt-1 text-sm text-muted">Loads a PayTrack backup file into this account. Only allowed when the account has no records yet.</p>
              <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" id="restore-file"
                onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
              <Button variant="outline" className="mt-3" loading={busy === "restore"} onClick={() => fileRef.current?.click()}>
                <Upload className="h-4 w-4" aria-hidden /> Choose backup file
              </Button>
            </div>
          </div>
          <Alert tone="primary" icon={<ShieldCheck className="h-5 w-5" />} title="Automatic nightly backups">
            The project includes a free GitHub Actions workflow that saves an encrypted backup every night and keeps your Supabase project from pausing. See the README section “Backups” to enable it.
          </Alert>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Export records" description="Spreadsheet-friendly exports of your history" />
        <CardBody>
          <Link href="/reports">
            <Button variant="outline">Open Reports</Button>
          </Link>
        </CardBody>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Account                                                                     */
/* -------------------------------------------------------------------------- */

function AccountSettings() {
  const { data: user } = useUser();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 10) return setError("Use at least 10 characters.");
    if (pw !== pw2) return setError("The passwords don't match.");
    setError(null);
    setSaving(true);
    const { error } = await getSupabase().auth.updateUser({ password: pw });
    setSaving(false);
    if (error) return setError(errorMessage(error));
    toast.success("Password changed");
    setOpen(false);
    setPw("");
    setPw2("");
  };

  return (
    <Card>
      <CardHeader title="Account" icon={<User className="h-5 w-5" />} />
      <CardBody className="space-y-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl bg-subtle p-3">
            <dt className="text-muted">Email</dt>
            <dd className="mt-0.5 font-medium">{user?.email ?? "—"}</dd>
          </div>
          <div className="rounded-xl bg-subtle p-3">
            <dt className="text-muted">Last sign-in</dt>
            <dd className="mt-0.5 font-medium">{user?.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString("en-GB") : "—"}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen(true)}>
            <KeyRound className="h-4 w-4" aria-hidden /> Change password
          </Button>
          <Button
            variant="ghost"
            className="text-danger"
            onClick={async () => {
              const ok = await confirm({ title: "Sign out of all devices?", description: "Every phone and computer will need to sign in again.", confirmText: "Sign out everywhere", tone: "danger" });
              if (ok) {
                await getSupabase().auth.signOut({ scope: "global" });
                qc.clear();
              }
            }}
          >
            Sign out everywhere
          </Button>
        </div>
      </CardBody>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        size="sm"
        title="Change password"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" form="pw-form" loading={saving}>Change password</Button>
          </>
        }
      >
        <form id="pw-form" onSubmit={change} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="New password" hint="At least 10 characters">
            {(p) => <Input {...p} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}
          </Field>
          <Field label="Confirm new password">
            {(p) => <Input {...p} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />}
          </Field>
        </form>
      </Dialog>
    </Card>
  );
}

