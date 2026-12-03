"use client";

import { CheckCircle2, Lock, Pencil, PieChart as PieIcon, Plus, RefreshCcw, Save, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CategoryDialog } from "@/components/category-dialog";
import { ChartCard, Donut, useChartColors } from "@/components/charts";
import { useConfirm } from "@/components/providers";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Input,
  MonthPicker,
  PageHeader,
  StatCard,
  TableWrap,
  num,
  td,
  th,
} from "@/components/ui";
import { allocate } from "@/lib/calc";
import { fmtDateTime, fmtMoney, fmtMonth, fmtPct, monthRange, todayISO } from "@/lib/format";
import { must, useAction, useAttendanceRange, useCategories, useClosings, usePrefs, useTransactions } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import { summarize } from "@/lib/summary";
import type { Category } from "@/lib/types";
import { cents, cn } from "@/lib/utils";

export default function FinancePage() {
  const { tz, currency, timeFormat } = usePrefs();
  const current = todayISO(tz).slice(0, 7);
  const [month, setMonth] = useState(current);
  const { start, end } = monthRange(month);
  const att = useAttendanceRange(start, end);
  const cats = useCategories();
  const closings = useClosings();
  const txns = useTransactions();
  const colors = useChartColors();
  const confirm = useConfirm();
  const money = (c: number) => fmtMoney(c, currency);

  const salary = summarize(att.data ?? []).totalPay;
  const closing = (closings.data ?? []).find((c) => c.month.slice(0, 7) === month) ?? null;
  const categories = useMemo(() => cats.data ?? [], [cats.data]);

  // Saved snapshot if the month is allocated; otherwise a projection from current settings
  const lines = useMemo(() => {
    if (closing) {
      return closing.month_allocations.map((a) => ({
        id: a.category_id,
        name: a.category_name,
        color: a.color,
        percentage: Number(a.percentage),
        amount: cents(a.amount),
      }));
    }
    const active = categories.filter((c) => c.is_active && c.percentage > 0);
    const res = allocate(salary, active);
    return res.lines.map((l) => ({ ...l, color: active.find((c) => c.id === l.id)!.color }));
  }, [closing, categories, salary]);

  const total = closing ? cents(closing.total_salary) : salary;
  const allocated = lines.reduce((s, l) => s + l.amount, 0);
  const unallocated = total - allocated;
  const allocatedPct = lines.reduce((s, l) => s + Math.round(l.percentage * 100), 0) / 100;

  const actualFor = (categoryId: string) =>
    (txns.data ?? [])
      .filter((t) => t.category_id === categoryId && t.for_month.slice(0, 7) === month)
      .reduce(
        (acc, t) => {
          const v = cents(t.amount);
          if (t.type === "deposit" || t.type === "transfer_in") acc.in += v;
          else if (t.type === "withdrawal" || t.type === "transfer_out") acc.out += -v;
          else acc.adj += v;
          return acc;
        },
        { in: 0, out: 0, adj: 0 },
      );

  const finalize = useAction(
    async (replace: boolean) => must(getSupabase().rpc("finalize_month", { p_month: start, p_replace: replace })),
    { tables: ["month_closings"], success: "Salary allocation saved for the month" },
  );

  const onFinalize = async () => {
    const ok = await confirm({
      title: closing ? `Re-allocate ${fmtMonth(month)}?` : `Save allocation for ${fmtMonth(month)}?`,
      description: closing
        ? "The saved allocation will be replaced using the current salary and your current category percentages."
        : `${money(salary)} will be allocated using your current percentages and saved for this month. Past months are allocated automatically after they end.`,
      confirmText: closing ? "Re-allocate" : "Save allocation",
    });
    if (ok) finalize.mutate(Boolean(closing));
  };

  const donutData = [
    ...lines.filter((l) => l.amount > 0).map((l) => ({ name: l.name, value: l.amount / 100, color: l.color })),
    ...(unallocated > 0 ? [{ name: "Unallocated", value: unallocated / 100, color: colors.grid }] : []),
  ];

  return (
    <>
      <PageHeader
        title="Financial Management"
        description="Split each month's salary into your financial categories."
        actions={<MonthPicker value={month} onChange={setMonth} max={current} />}
      />

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          <StatCard className="col-span-2 lg:col-span-1" label="Monthly salary" value={money(total)} tone="success" loading={att.isLoading} />
          <StatCard label="Allocated" value={money(allocated)} sub={fmtPct(allocatedPct)} loading={att.isLoading} />
          <StatCard label="Unallocated balance" value={money(unallocated)} sub={fmtPct(Math.max(0, 100 - allocatedPct))} loading={att.isLoading} />
          <StatCard
            label="Status"
            value={closing ? "Saved" : month === current ? "In progress" : "Not saved"}
            icon={closing ? <Lock className="h-4 w-4" /> : undefined}
            tone={closing ? "primary" : "neutral"}
            sub={closing ? `${closing.auto_finalized ? "Auto-saved" : "Saved"} ${fmtDateTime(closing.finalized_at, tz, timeFormat)}` : "Projection from current settings"}
          />
        </div>

        {closing && cents(closing.total_salary) !== salary && (
          <Alert tone="warning" icon={<RefreshCcw className="h-5 w-5" />} title="Salary changed since this allocation was saved"
            action={<Button size="sm" onClick={onFinalize} loading={finalize.isPending}>Re-allocate</Button>}>
            Saved on {money(cents(closing.total_salary))}; attendance now totals {money(salary)}.
          </Alert>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <ChartCard
            title="Income allocation"
            description={closing ? "Saved percentages for this month" : "Projected with current percentages"}
            empty={total === 0}
            emptyText="No salary recorded for this month."
            loading={att.isLoading || cats.isLoading}
            legend={donutData.map((d) => ({ label: d.name, color: d.color }))}
            height={260}
          >
            <Donut data={donutData} colors={colors} format={(v) => money(Math.round(v * 100))} center={{ label: "Salary", value: fmtMoney(total, currency, { compact: true }) }} />
          </ChartCard>

          <Card>
            <CardHeader
              title="Allocation details"
              description="Planned allocation versus money actually moved for this month"
              action={
                <Button size="sm" variant={closing ? "outline" : "primary"} onClick={onFinalize} loading={finalize.isPending} disabled={total === 0 && !closing}>
                  {closing ? <RefreshCcw className="h-4 w-4" aria-hidden /> : <CheckCircle2 className="h-4 w-4" aria-hidden />}
                  {closing ? "Re-allocate" : "Save allocation"}
                </Button>
              }
            />
            <div className="mt-3">
              {lines.length === 0 ? (
                <EmptyState icon={<PieIcon className="h-5 w-5" />} title="No active categories" description="Add a category below to start allocating." />
              ) : (
                <TableWrap>
                  <thead>
                    <tr>
                      <th className={th}>Category</th>
                      <th className={cn(th, "text-right")}>%</th>
                      <th className={cn(th, "text-right")}>Allocated</th>
                      <th className={cn(th, "text-right")}>Actual in</th>
                      <th className={cn(th, "text-right")}>Actual out</th>
                      <th className={cn(th, "text-right")}>Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => {
                      const a = actualFor(l.id);
                      const diff = a.in + a.adj - l.amount;
                      return (
                        <tr key={l.id}>
                          <td className={td}>
                            <span className="flex items-center gap-2">
                              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} aria-hidden />
                              {l.name}
                            </span>
                          </td>
                          <td className={cn(td, num)}>{fmtPct(l.percentage)}</td>
                          <td className={cn(td, num, "font-medium")}>{money(l.amount)}</td>
                          <td className={cn(td, num)}>{money(a.in + a.adj)}</td>
                          <td className={cn(td, num)}>{money(a.out)}</td>
                          <td className={cn(td, num, diff < 0 ? "text-warning" : diff > 0 ? "text-success" : "text-muted")}>
                            {fmtMoney(diff, currency, { sign: true })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="text-muted">
                      <td className={td}>Unallocated</td>
                      <td className={cn(td, num)}>{fmtPct(Math.max(0, 100 - allocatedPct))}</td>
                      <td className={cn(td, num)}>{money(unallocated)}</td>
                      <td className={td} colSpan={3} />
                    </tr>
                    <tr className="font-semibold">
                      <td className={td}>Total</td>
                      <td className={cn(td, num)}>100%</td>
                      <td className={cn(td, num)}>{money(total)}</td>
                      <td className={td} colSpan={3} />
                    </tr>
                  </tfoot>
                </TableWrap>
              )}
              <p className="px-4 pb-4 pt-3 text-xs text-muted md:px-5">
                “Actual in” counts deposits, transfers in and adjustments recorded for {fmtMonth(month)} in the Savings Tracker. A negative difference means less was deposited than planned.
              </p>
            </div>
          </Card>
        </div>

        <CategoryManager categories={categories} loading={cats.isLoading} />
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Category management with atomic percentage editing                          */
/* -------------------------------------------------------------------------- */

const draftOf = (categories: Category[]) =>
  Object.fromEntries(categories.map((c) => [c.id, { percentage: String(c.percentage), is_active: c.is_active }]));

function CategoryManager({ categories, loading }: { categories: Category[]; loading: boolean }) {
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<{ open: boolean; category?: Category | null }>({ open: false });
  // Draft is reset whenever the saved categories change (another device, or after saving)
  const signature = categories.map((c) => `${c.id}:${c.percentage}:${c.is_active}`).join("|");
  const [draftState, setDraftState] = useState({ signature, draft: draftOf(categories) });
  const draft = draftState.signature === signature ? draftState.draft : draftOf(categories);
  const setDraft = (d: Record<string, { percentage: string; is_active: boolean }>) => setDraftState({ signature, draft: d });

  const totalPct =
    Math.round(
      categories.reduce((s, c) => {
        const d = draft[c.id];
        return d?.is_active ? s + (Number(d.percentage) || 0) * 100 : s;
      }, 0),
    ) / 100;
  const dirty = categories.some((c) => {
    const d = draft[c.id];
    return d && (Number(d.percentage) !== c.percentage || d.is_active !== c.is_active);
  });
  const invalid = categories.some((c) => {
    const v = Number(draft[c.id]?.percentage);
    return !Number.isFinite(v) || v < 0 || v > 100;
  });

  const save = useAction(
    async () =>
      must(
        getSupabase().rpc("save_allocations", {
          p_items: categories.map((c) => ({ id: c.id, percentage: Number(draft[c.id].percentage), is_active: draft[c.id].is_active })),
        }),
      ),
    { tables: ["categories"], success: "Allocation percentages saved" },
  );

  const del = useAction(async (id: string) => must(getSupabase().from("categories").delete().eq("id", id)), {
    tables: ["categories"],
    success: "Category deleted",
  });

  return (
    <Card>
      <CardHeader
        title="Categories & percentages"
        description="Changes apply to months that are not yet saved. Saved months keep their own percentages."
        action={
          <Button size="sm" variant="outline" onClick={() => setDialog({ open: true, category: null })}>
            <Plus className="h-4 w-4" aria-hidden /> Add category
          </Button>
        }
      />
      <CardBody className="space-y-4">
        <div>
          <div className="mb-1.5 flex justify-between text-sm">
            <span className="font-medium">Total allocation</span>
            <span className={cn("tabular font-semibold", totalPct > 100 ? "text-danger" : totalPct === 100 ? "text-success" : "text-fg")}>
              {fmtPct(totalPct)}
            </span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
            {categories.map((c) =>
              draft[c.id]?.is_active ? (
                <div key={c.id} style={{ width: `${Math.min(100, Number(draft[c.id].percentage) || 0)}%`, background: c.color }} />
              ) : null,
            )}
          </div>
          <p className={cn("mt-1.5 text-xs", totalPct > 100 ? "text-danger" : "text-muted")}>
            {totalPct > 100
              ? `Over by ${fmtPct(Math.round((totalPct - 100) * 100) / 100)} — the total cannot exceed 100%.`
              : totalPct < 100
                ? `${fmtPct(Math.round((100 - totalPct) * 100) / 100)} will remain as an unallocated balance.`
                : "Your whole salary is allocated."}
          </p>
        </div>

        {loading ? null : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {categories.map((c) => {
              const d = draft[c.id] ?? { percentage: String(c.percentage), is_active: c.is_active };
              return (
                <li key={c.id} className={cn("flex flex-wrap items-center gap-3 p-3", !d.is_active && "opacity-60")}>
                  <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: c.color }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.name}</p>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {c.is_savings ? <Badge tone="success">Savings</Badge> : <Badge>Spending</Badge>}
                      {!d.is_active && <Badge tone="warning">Disabled</Badge>}
                    </div>
                  </div>
                  <label className="sr-only" htmlFor={`pct-${c.id}`}>{c.name} percentage</label>
                  <div className="relative w-24">
                    <Input
                      id={`pct-${c.id}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      step="0.01"
                      value={d.percentage}
                      disabled={!d.is_active}
                      onChange={(e) => setDraft({ ...draft, [c.id]: { ...d, percentage: e.target.value } })}
                      className="pr-7 text-right tabular"
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDraft({ ...draft, [c.id]: { ...d, is_active: !d.is_active } })}
                      aria-pressed={d.is_active}
                    >
                      {d.is_active ? "Disable" : "Enable"}
                    </Button>
                    <button type="button" aria-label={`Edit ${c.name}`} onClick={() => setDialog({ open: true, category: c })}
                      className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${c.name}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: `Delete “${c.name}”?`,
                          description: "Only categories without saved allocations or transactions can be deleted. Categories with history can be disabled instead — their records are kept.",
                          confirmText: "Delete",
                          tone: "danger",
                        });
                        if (ok) del.mutate(c.id);
                      }}
                      className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {dirty && (
            <Button variant="ghost" onClick={() => setDraft(draftOf(categories))}>
              Discard changes
            </Button>
          )}
          <Button onClick={() => save.mutate(undefined)} disabled={!dirty || invalid || totalPct > 100} loading={save.isPending}>
            <Save className="h-4 w-4" aria-hidden /> Save percentages
          </Button>
        </div>
      </CardBody>
      <CategoryDialog open={dialog.open} category={dialog.category} onClose={() => setDialog({ open: false })} />
    </Card>
  );
}
