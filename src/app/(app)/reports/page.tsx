"use client";

import { FileSpreadsheet, FileText, FileType2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button, Card, CardBody, CardHeader, Field, MonthPicker, PageHeader, Select, Skeleton, TableWrap, td, th } from "@/components/ui";
import { buildReport, REPORT_TYPES, type ColType, type ReportType } from "@/lib/export/report";
import { fmtNumber, todayISO } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useAllAttendance, useCategories, useClosings, usePrefs, useTransactions } from "@/lib/queries";
import { cn } from "@/lib/utils";

const CATEGORY_TYPES: ReportType[] = ["allocation", "transactions", "savings"];

function show(v: unknown, type: ColType) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v !== "number") return String(v);
  if (type === "money") return fmtNumber(v);
  if (type === "hours") return v.toFixed(2);
  if (type === "pct") return `${fmtNumber(v)}%`;
  return String(v);
}

export default function ReportsPage() {
  const { tz, settings } = usePrefs();
  const current = todayISO(tz).slice(0, 7);
  const [type, setType] = useState<ReportType>("complete");
  const [month, setMonth] = useState(current);
  const [categoryId, setCategoryId] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);

  const att = useAllAttendance();
  const cats = useCategories();
  const closings = useClosings();
  const txns = useTransactions();
  const loading = att.isLoading || cats.isLoading || closings.isLoading || txns.isLoading;

  const report = useMemo(() => {
    if (loading) return null;
    return buildReport({
      type,
      month,
      categoryId: CATEGORY_TYPES.includes(type) ? categoryId : "all",
      attendance: att.data ?? [],
      categories: cats.data ?? [],
      closings: closings.data ?? [],
      transactions: txns.data ?? [],
      settings,
    });
  }, [loading, type, month, categoryId, att.data, cats.data, closings.data, txns.data, settings]);

  const run = async (fmt: "pdf" | "xlsx" | "csv") => {
    if (!report) return;
    setBusy(fmt);
    try {
      const r = await import("@/lib/export/render");
      if (fmt === "pdf") await r.exportPdf(report);
      else if (fmt === "xlsx") await r.exportXlsx(report);
      else r.exportCsv(report);
      toast.success(t("{format} downloaded", { format: fmt.toUpperCase() }));
    } catch (e) {
      toast.error(t("Export failed: {error}", { error: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const groups = ["All", "Salary", "Financial"] as const;

  return (
    <>
      <PageHeader title={t("Reports")} description={t("Generate professional monthly reports and export them as PDF, Excel or CSV.")} />

      <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader title={t("Report type")} />
            <CardBody className="space-y-4">
              {groups.map((g) => (
                <fieldset key={g}>
                  <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{g === "All" ? t("Complete") : g === "Salary" ? t("Salary") : t("Financial")}</legend>
                  <div className="space-y-1.5">
                    {REPORT_TYPES.filter((r) => r.group === g).map((r) => (
                      <label
                        key={r.value}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                          type === r.value ? "border-primary bg-primary-soft/60" : "border-border hover:bg-subtle",
                        )}
                      >
                        <input
                          type="radio"
                          name="report-type"
                          value={r.value}
                          checked={type === r.value}
                          onChange={() => setType(r.value)}
                          className="mt-1 h-4 w-4 accent-[var(--primary)]"
                        />
                        <span>
                          <span className="block text-sm font-medium">{t(r.label)}</span>
                          <span className="block text-xs text-muted">{t(r.description)}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </CardBody>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardBody className="flex flex-wrap items-end gap-4">
              {type !== "history" && (
                <div className="space-y-1.5">
                  <p className="text-sm font-medium">{t("Month")}</p>
                  <MonthPicker value={month} onChange={setMonth} max={current} />
                </div>
              )}
              {CATEGORY_TYPES.includes(type) && (
                <Field label={t("Financial category")} className="min-w-52">
                  {(p) => (
                    <Select {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="all">{t("All categories")}</option>
                      {(cats.data ?? []).map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
              <div className="flex flex-1 flex-wrap justify-end gap-2">
                <Button onClick={() => run("pdf")} loading={busy === "pdf"} disabled={!report || Boolean(busy)}>
                  <FileText className="h-4 w-4" aria-hidden /> PDF
                </Button>
                <Button variant="outline" onClick={() => run("xlsx")} loading={busy === "xlsx"} disabled={!report || Boolean(busy)}>
                  <FileSpreadsheet className="h-4 w-4" aria-hidden /> Excel
                </Button>
                <Button variant="outline" onClick={() => run("csv")} loading={busy === "csv"} disabled={!report || Boolean(busy)}>
                  <FileType2 className="h-4 w-4" aria-hidden /> CSV
                </Button>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={report ? report.title : t("Preview")}
              description={report ? t("{period} · amounts in {currency} · exported files are in English", { period: report.period, currency: report.meta.currency }) : undefined}
            />
            <CardBody className="space-y-6">
              {!report ? (
                <Skeleton className="h-64" />
              ) : (
                report.sections.map((s) => (
                  <section key={s.title}>
                    <h3 className="mb-2 text-sm font-semibold">{s.title}</h3>
                    {s.kind === "summary" ? (
                      <dl className="grid gap-x-8 gap-y-1.5 rounded-xl border border-border p-4 text-sm sm:grid-cols-2">
                        {s.rows.map((r) => (
                          <div key={String(r.label)} className="flex justify-between gap-4">
                            <dt className="text-muted">{r.label}</dt>
                            <dd className="tabular font-medium">{show(r.value, (r._type as ColType) ?? "text")}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : s.rows.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted">{t("No records for this period.")}</p>
                    ) : (
                      <div className="rounded-xl border border-border">
                        <TableWrap className="max-h-96 overflow-y-auto">
                          <thead className="sticky top-0">
                            <tr>
                              {s.columns.map((c) => (
                                <th key={c.key} className={cn(th, c.type !== "text" && "text-right")}>{c.header}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {s.rows.map((r, i) => (
                              <tr key={i}>
                                {s.columns.map((c) => (
                                  <td key={c.key} className={cn(td, "py-2", c.type !== "text" && "text-right tabular")}>{show(r[c.key], c.type)}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                          {s.totals && (
                            <tfoot>
                              <tr className="font-semibold">
                                {s.columns.map((c) => (
                                  <td key={c.key} className={cn(td, "py-2", c.type !== "text" && "text-right tabular")}>{show(s.totals![c.key], c.type)}</td>
                                ))}
                              </tr>
                            </tfoot>
                          )}
                        </TableWrap>
                      </div>
                    )}
                    {s.note && <p className="mt-2 text-xs italic text-muted">{s.note}</p>}
                  </section>
                ))
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
