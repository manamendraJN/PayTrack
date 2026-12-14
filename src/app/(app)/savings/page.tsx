"use client";

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Landmark, PiggyBank, Plus, SlidersHorizontal, Trash2, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { Bars, ChartCard, Lines, useChartColors } from "@/components/charts";
import { useConfirm } from "@/components/providers";
import { TransactionDialog, type TxnPrefill } from "@/components/transaction-dialog";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  StatCard,
  TableWrap,
  num,
  td,
  th,
} from "@/components/ui";
import { addMonths, fmtDate, fmtMoney, fmtMonth, fmtMonthShort, monthsBetween, todayISO } from "@/lib/format";
import { must, useAction, useCategories, useClosings, usePrefs, useTransactions } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import { balanceSeries, categoryStats } from "@/lib/summary";
import type { Transaction, TransactionType } from "@/lib/types";
import { t, tx } from "@/lib/i18n";
import { cents, cn } from "@/lib/utils";

const TYPE_LABEL: Record<TransactionType, string> = {
  deposit: tx("Deposit"),
  withdrawal: tx("Withdrawal"),
  adjustment: tx("Adjustment"),
  transfer_in: tx("Transfer in"),
  transfer_out: tx("Transfer out"),
};
const TYPE_ICON: Record<TransactionType, typeof ArrowDownLeft> = {
  deposit: ArrowDownLeft,
  withdrawal: ArrowUpRight,
  adjustment: SlidersHorizontal,
  transfer_in: ArrowLeftRight,
  transfer_out: ArrowLeftRight,
};

export default function SavingsPage() {
  const { tz, currency } = usePrefs();
  const current = todayISO(tz).slice(0, 7);
  const cats = useCategories();
  const closings = useClosings();
  const txns = useTransactions();
  const colors = useChartColors();
  const confirm = useConfirm();
  const money = (c: number) => fmtMoney(c, currency);

  const [dialog, setDialog] = useState<{ open: boolean; prefill?: TxnPrefill }>({ open: false });
  const [range, setRange] = useState<"12" | "24" | "all">("12");
  const [catFilter, setCatFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");

  const categories = useMemo(() => cats.data ?? [], [cats.data]);
  const transactions = useMemo(() => txns.data ?? [], [txns.data]);
  const closingList = useMemo(() => closings.data ?? [], [closings.data]);
  const stats = categoryStats(categories, closingList, transactions);
  const savingsBalance = stats.filter((s) => s.category.is_savings).reduce((a, s) => a + s.balance, 0);
  const totalBalance = stats.reduce((a, s) => a + s.balance, 0);
  const totalAllocated = stats.reduce((a, s) => a + s.allocated, 0);
  const totalSpent = stats.reduce((a, s) => a + s.withdrawals, 0);

  // Growth window
  const firstMonth = useMemo(() => {
    const dates = [...transactions.map((txn) => txn.txn_date.slice(0, 7)), ...closingList.map((c) => c.month.slice(0, 7))].sort();
    return dates[0] ?? current;
  }, [transactions, closingList, current]);
  const fromMonth = range === "all" ? firstMonth : addMonths(current, -(Number(range) - 1));
  const months = monthsBetween(fromMonth < current ? fromMonth : current, current);
  const growth = balanceSeries(categories, transactions, months).map((r) => ({
    month: r.month as string,
    savings: Number(r.savings) / 100,
    total: Number(r.total) / 100,
    ...Object.fromEntries(categories.map((c) => [c.id, Number(r[c.id]) / 100])),
  }));

  // Planned vs actual per month (filtered by category)
  const inCat = (id: string) => catFilter === "all" || id === catFilter;
  const planned = months.map((m) => {
    const closing = closingList.find((c) => c.month.slice(0, 7) === m);
    const plannedC = closing ? closing.month_allocations.filter((a) => inCat(a.category_id)).reduce((s, a) => s + cents(a.amount), 0) : 0;
    const actualC = transactions
      .filter((txn) => txn.for_month.slice(0, 7) === m && inCat(txn.category_id) && (txn.type === "deposit" || txn.type === "transfer_in" || txn.type === "adjustment"))
      .reduce((s, txn) => s + cents(txn.amount), 0);
    return { month: m, planned: plannedC / 100, actual: actualC / 100 };
  });

  // Yearly summary
  const years = useMemo(() => {
    const map = new Map<string, { allocated: number; deposits: number; withdrawals: number; net: number }>();
    for (const c of closingList) {
      const y = c.month.slice(0, 4);
      const e = map.get(y) ?? { allocated: 0, deposits: 0, withdrawals: 0, net: 0 };
      e.allocated += c.month_allocations.reduce((s, a) => s + cents(a.amount), 0);
      map.set(y, e);
    }
    for (const txn of transactions) {
      const y = txn.txn_date.slice(0, 4);
      const e = map.get(y) ?? { allocated: 0, deposits: 0, withdrawals: 0, net: 0 };
      const v = cents(txn.amount);
      if (txn.type === "deposit") e.deposits += v;
      if (txn.type === "withdrawal") e.withdrawals += -v;
      if (txn.type !== "transfer_in" && txn.type !== "transfer_out") e.net += v;
      map.set(y, e);
    }
    return [...map.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [closingList, transactions]);

  // Pending deposits for the latest saved month
  const latestClosing = closingList[closingList.length - 1];
  const pending = latestClosing
    ? latestClosing.month_allocations
        .map((a) => {
          const done = transactions
            .filter((txn) => txn.category_id === a.category_id && txn.for_month === latestClosing.month && (txn.type === "deposit" || txn.type === "transfer_in" || txn.type === "adjustment"))
            .reduce((s, txn) => s + cents(txn.amount), 0);
          return { a, remaining: cents(a.amount) - done };
        })
        .filter((p) => p.remaining > 0 && p.a.is_savings)
    : [];

  const filtered = transactions.filter((txn) => inCat(txn.category_id) && (typeFilter === "all" || txn.type === typeFilter));
  const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? "—";

  const del = useAction(
    async (txn: Transaction) =>
      txn.transfer_group
        ? must(getSupabase().from("transactions").delete().eq("transfer_group", txn.transfer_group))
        : must(getSupabase().from("transactions").delete().eq("id", txn.id)),
    { tables: ["transactions"], success: t("Transaction deleted") },
  );

  const loading = cats.isLoading || txns.isLoading || closings.isLoading;

  return (
    <>
      <PageHeader
        title={t("Savings Tracker")}
        description={t("Planned allocations versus real balances, month by month.")}
        actions={
          <Button onClick={() => setDialog({ open: true })}>
            <Plus className="h-4 w-4" aria-hidden /> {t("Record transaction")}
          </Button>
        }
      />

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
          <StatCard className="col-span-2 lg:col-span-1" label={t("Total accumulated savings")} value={money(savingsBalance)} tone="success" icon={<PiggyBank className="h-4 w-4" />} loading={loading} sub={t("Actual balance of savings categories")} />
          <StatCard label={t("All category balances")} value={money(totalBalance)} icon={<Wallet className="h-4 w-4" />} tone="primary" loading={loading} />
          <StatCard label={t("Total allocated (planned)")} value={money(totalAllocated)} icon={<Landmark className="h-4 w-4" />} loading={loading} />
          <StatCard label={t("Total spent / withdrawn")} value={money(totalSpent)} icon={<ArrowUpRight className="h-4 w-4" />} tone="warning" loading={loading} />
        </div>

        {pending.length > 0 && (
          <Card>
            <CardHeader title={t("Planned deposits for {month}", { month: fmtMonth(latestClosing!.month) })} description={t("Allocated to savings but not yet recorded as deposited")} />
            <ul className="mt-3 divide-y divide-border border-t border-border">
              {pending.map(({ a, remaining }) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
                  <span className="flex items-center gap-2 text-sm">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: a.color }} aria-hidden />
                    {a.category_name}
                    <span className="tabular text-muted">· {t("{left} remaining of {total}", { left: money(remaining), total: money(cents(a.amount)) })}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setDialog({
                        open: true,
                        prefill: { kind: "deposit", categoryId: a.category_id, amount: remaining, forMonth: latestClosing!.month.slice(0, 7), note: t("{month} allocation", { month: fmtMonth(latestClosing!.month) }) },
                      })
                    }
                  >
                    {t("Record deposit")}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* Category balances */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {loading
            ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-2xl" />)
            : stats.map((s) => {
                const gap = s.deposits + s.transfersIn + s.adjustments - s.allocated;
                return (
                  <Card key={s.category.id} className={cn("p-4", !s.category.is_active && "opacity-70")}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: s.category.color }} aria-hidden />
                        <span className="truncate">{s.category.name}</span>
                      </p>
                      {!s.category.is_active && <Badge>{t("Disabled")}</Badge>}
                    </div>
                    <p className="tabular mt-2 text-2xl font-semibold tracking-tight">{money(s.balance)}</p>
                    <p className="text-xs text-muted">{t("Actual balance")}</p>
                    <dl className="tabular mt-3 space-y-1 text-xs">
                      <div className="flex justify-between"><dt className="text-muted">{t("Allocated")}</dt><dd>{money(s.allocated)}</dd></div>
                      <div className="flex justify-between"><dt className="text-muted">{t("Deposited")}</dt><dd>{money(s.deposits)}</dd></div>
                      <div className="flex justify-between"><dt className="text-muted">{t("Withdrawn")}</dt><dd>{money(s.withdrawals)}</dd></div>
                      {(s.transfersIn > 0 || s.transfersOut > 0) && (
                        <div className="flex justify-between"><dt className="text-muted">{t("Transfers (net)")}</dt><dd>{fmtMoney(s.transfersIn - s.transfersOut, currency, { sign: true })}</dd></div>
                      )}
                      <div className="flex justify-between border-t border-border pt-1 font-medium">
                        <dt>{t("Saved vs planned")}</dt>
                        <dd className={gap < 0 ? "text-warning" : "text-success"}>{fmtMoney(gap, currency, { sign: true })}</dd>
                      </div>
                    </dl>
                  </Card>
                );
              })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label={t("Period")}
            value={range}
            onChange={setRange}
            options={[
              { value: "12", label: t("12 months") },
              { value: "24", label: t("24 months") },
              { value: "all", label: t("All time") },
            ]}
          />
          <label className="sr-only" htmlFor="cat-filter">{t("Category filter")}</label>
          <Select id="cat-filter" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="w-auto min-w-44">
            <option value="all">{t("All categories")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <ChartCard
            title={t("Balance growth")}
            description={t("Actual end-of-month balances")}
            loading={loading}
            empty={transactions.length === 0}
            emptyText={t("Record a deposit to start tracking growth.")}
            legend={
              catFilter === "all"
                ? [
                    { label: t("Total savings"), color: colors.series[0] },
                    { label: t("All categories"), color: colors.series[1] },
                  ]
                : undefined
            }
            table={{
              columns: [
                { key: "m", label: t("Month") },
                { key: "v", label: catFilter === "all" ? t("Savings") : catName(catFilter), align: "right" },
              ],
              rows: growth.map((g) => ({ m: fmtMonth(g.month), v: money(Math.round(Number(catFilter === "all" ? g.savings : (g as Record<string, unknown>)[catFilter]) * 100)) })),
            }}
          >
            <Lines
              area
              data={growth}
              xKey="month"
              colors={colors}
              series={
                catFilter === "all"
                  ? [
                      { key: "savings", label: t("Total savings"), color: 0 },
                      { key: "total", label: t("All categories"), color: 1 },
                    ]
                  : [{ key: catFilter, label: catName(catFilter), color: categories.find((c) => c.id === catFilter)?.color ?? 0 }]
              }
              format={(v) => money(Math.round(v * 100))}
              axisFormat={(v) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim()}
              labelFormat={fmtMonthShort}
            />
          </ChartCard>

          <ChartCard
            title={t("Planned vs actually saved")}
            description={t("Allocated amount compared with deposits recorded for each salary month")}
            loading={loading}
            empty={planned.every((p) => !p.planned && !p.actual)}
            legend={[
              { label: t("Planned"), color: colors.series[0] },
              { label: t("Actual"), color: colors.series[2] },
            ]}
            table={{
              columns: [
                { key: "m", label: t("Month") },
                { key: "p", label: t("Planned"), align: "right" },
                { key: "a", label: t("Actual"), align: "right" },
                { key: "d", label: t("Difference"), align: "right" },
              ],
              rows: planned.map((p) => ({
                m: fmtMonth(p.month),
                p: money(Math.round(p.planned * 100)),
                a: money(Math.round(p.actual * 100)),
                d: fmtMoney(Math.round((p.actual - p.planned) * 100), currency, { sign: true }),
              })),
            }}
          >
            <Bars
              stacked={false}
              data={planned}
              xKey="month"
              colors={colors}
              series={[
                { key: "planned", label: t("Planned"), color: 0 },
                { key: "actual", label: t("Actual"), color: 2 },
              ]}
              format={(v) => money(Math.round(v * 100))}
              axisFormat={(v) => fmtMoney(v * 100, currency, { compact: true }).replace(currency, "").trim()}
              labelFormat={fmtMonthShort}
            />
          </ChartCard>
        </div>

        {years.length > 0 && (
          <Card>
            <CardHeader title={t("Yearly summary")} />
            <div className="mt-3">
              <TableWrap>
                <thead>
                  <tr>
                    <th className={th}>{t("Year")}</th>
                    <th className={cn(th, "text-right")}>{t("Allocated")}</th>
                    <th className={cn(th, "text-right")}>{t("Deposited")}</th>
                    <th className={cn(th, "text-right")}>{t("Withdrawn")}</th>
                    <th className={cn(th, "text-right")}>{t("Net change")}</th>
                  </tr>
                </thead>
                <tbody>
                  {years.map(([y, e]) => (
                    <tr key={y}>
                      <td className={cn(td, "font-medium")}>{y}</td>
                      <td className={cn(td, num)}>{money(e.allocated)}</td>
                      <td className={cn(td, num)}>{money(e.deposits)}</td>
                      <td className={cn(td, num)}>{money(e.withdrawals)}</td>
                      <td className={cn(td, num, "font-medium")}>{fmtMoney(e.net, currency, { sign: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            </div>
          </Card>
        )}

        <Card>
          <CardHeader
            title={t("Transactions")}
            description={t("Records: {n}", { n: filtered.length })}
            action={
              <>
                <label className="sr-only" htmlFor="type-filter">{t("Type filter")}</label>
                <Select id="type-filter" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-9 w-auto md:h-9">
                  <option value="all">{t("All types")}</option>
                  {Object.entries(TYPE_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{t(v)}</option>
                  ))}
                </Select>
              </>
            }
          />
          <div className="mt-3">
            {filtered.length === 0 ? (
              <EmptyState icon={<PiggyBank className="h-5 w-5" />} title={t("No transactions yet")} description={t("Record deposits, withdrawals and transfers to track your real balances.")} />
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {filtered.slice(0, 200).map((txn) => {
                  const Icon = TYPE_ICON[txn.type];
                  const v = cents(txn.amount);
                  return (
                    <li key={txn.id} className="flex items-center gap-3 px-4 py-3 md:px-5">
                      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", v >= 0 ? "bg-success-soft text-success" : "bg-warning-soft text-warning")} aria-hidden>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {t(TYPE_LABEL[txn.type])} · {catName(txn.category_id)}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {fmtDate(txn.txn_date)} · {t("for {month}", { month: fmtMonth(txn.for_month) })}
                          {txn.note ? ` · ${txn.note}` : ""}
                        </p>
                      </div>
                      <p className={cn("tabular text-sm font-semibold", v >= 0 ? "text-success" : "text-fg")}>{fmtMoney(v, currency, { sign: true })}</p>
                      <button
                        type="button"
                        aria-label={t("Delete transaction")}
                        onClick={async () => {
                          const ok = await confirm({
                            title: t("Delete this transaction?"),
                            description: txn.transfer_group ? t("Both sides of this transfer will be removed.") : t("Balances will be recalculated. The deletion is kept in the audit log."),
                            confirmText: t("Delete"),
                            tone: "danger",
                          });
                          if (ok) del.mutate(txn);
                        }}
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <TransactionDialog open={dialog.open} prefill={dialog.prefill} onClose={() => setDialog({ open: false })} />
    </>
  );
}
