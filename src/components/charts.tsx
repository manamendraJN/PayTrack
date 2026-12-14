"use client";

import { BarChart3, Table2 } from "lucide-react";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardHeader, EmptyState, Skeleton, TableWrap, td, th } from "@/components/ui";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Theme-aware colours                                                         */
/* -------------------------------------------------------------------------- */

export interface ChartColors {
  series: string[];
  grid: string;
  muted: string;
  fg: string;
  surface: string;
}

function readColors(): ChartColors {
  if (typeof window === "undefined") {
    return { series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"], grid: "#e8e8ec", muted: "#55555f", fg: "#0f0f12", surface: "#ffffff" };
  }
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return {
    series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--series-${i}`)),
    grid: v("--grid"),
    muted: v("--muted"),
    fg: v("--fg"),
    surface: v("--surface"),
  };
}

/** Re-reads the palette whenever light/dark mode switches. */
function subscribeTheme(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}

export function useChartColors() {
  const dark = useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => readColors(), [dark]);
}

export interface Series {
  key: string;
  label: string;
  /** index into the categorical palette (0-based) or explicit colour */
  color: number | string;
}

const colorOf = (s: Series, c: ChartColors) => (typeof s.color === "number" ? c.series[s.color % 8] : s.color);

/* -------------------------------------------------------------------------- */
/* Chart card: legend, chart/table toggle, empty + loading states              */
/* -------------------------------------------------------------------------- */

export function ChartCard({
  title,
  description,
  action,
  loading,
  empty,
  emptyText = t("No data for this period yet."),
  legend,
  table,
  children,
  className,
  height = 280,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  loading?: boolean;
  empty?: boolean;
  emptyText?: string;
  legend?: { label: string; color: string }[];
  table?: { columns: { key: string; label: string; align?: "right" }[]; rows: Record<string, ReactNode>[] };
  children: ReactNode;
  className?: string;
  height?: number;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader
        title={title}
        description={description}
        action={
          <>
            {action}
            {table && !empty && !loading && (
              <button
                type="button"
                onClick={() => setView(view === "chart" ? "table" : "chart")}
                aria-label={view === "chart" ? t("Show as table") : t("Show as chart")}
                title={view === "chart" ? t("Show as table") : t("Show as chart")}
                className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg"
              >
                {view === "chart" ? <Table2 className="h-4 w-4" /> : <BarChart3 className="h-4 w-4" />}
              </button>
            )}
          </>
        }
      />
      <div className="flex-1 px-2 pb-4 pt-3 md:px-3">
        {loading ? (
          <Skeleton className="mx-2" />
        ) : empty ? (
          <EmptyState icon={<BarChart3 className="h-5 w-5" />} title={emptyText} className="py-12" />
        ) : view === "table" && table ? (
          <div className="max-h-[360px] overflow-y-auto px-2">
            <TableWrap>
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c.key} className={cn(th, c.align === "right" && "text-right")}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {table.columns.map((c) => (
                      <td key={c.key} className={cn(td, "py-2", c.align === "right" && "text-right tabular")}>
                        {r[c.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </div>
        ) : (
          <>
            {legend && legend.length > 1 && (
              <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 px-3 text-xs text-muted">
                {legend.map((l) => (
                  <li key={l.label} className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} aria-hidden />
                    {l.label}
                  </li>
                ))}
              </ul>
            )}
            <div style={{ height }} className="w-full">
              {children}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Tooltip                                                                     */
/* -------------------------------------------------------------------------- */

interface TipPayload {
  name?: string | number;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

function Tip({
  active,
  payload,
  label,
  format,
  labelFormat,
  total,
}: {
  active?: boolean;
  payload?: TipPayload[];
  label?: string | number;
  format: (v: number) => string;
  labelFormat?: (l: string) => string;
  total?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const sum = payload.reduce((s, p) => s + Number(p.value ?? 0), 0);
  return (
    <div className="min-w-40 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg">
      {label !== undefined && (
        <p className="mb-1.5 font-semibold text-fg">{labelFormat ? labelFormat(String(label)) : label}</p>
      )}
      <ul className="space-y-1">
        {payload.map((p) => (
          <li key={String(p.dataKey)} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted">
              <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} aria-hidden />
              {p.name}
            </span>
            <span className="tabular font-medium text-fg">{format(Number(p.value ?? 0))}</span>
          </li>
        ))}
      </ul>
      {total && payload.length > 1 && (
        <p className="mt-1.5 flex justify-between gap-4 border-t border-border pt-1.5 font-semibold text-fg">
          <span>{t("Total")}</span>
          <span className="tabular">{format(sum)}</span>
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Bars (stacked or grouped)                                                   */
/* -------------------------------------------------------------------------- */

export function Bars({
  data,
  xKey,
  series,
  format,
  axisFormat,
  labelFormat,
  stacked = true,
  colors,
  horizontal = false,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  series: Series[];
  format: (v: number) => string;
  axisFormat?: (v: number) => string;
  labelFormat?: (l: string) => string;
  stacked?: boolean;
  colors: ChartColors;
  horizontal?: boolean;
}) {
  const tick = { fill: colors.muted, fontSize: 11 };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={data}
        layout={horizontal ? "vertical" : "horizontal"}
        margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
        barCategoryGap={data.length > 20 ? "12%" : "24%"}
      >
        <CartesianGrid stroke={colors.grid} vertical={horizontal} horizontal={!horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={tick} tickLine={false} axisLine={false} tickFormatter={axisFormat ?? format} />
            <YAxis type="category" dataKey={xKey} tick={tick} tickLine={false} axisLine={false} width={110} tickFormatter={labelFormat} />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey} tick={tick} tickLine={false} axisLine={{ stroke: colors.grid }} tickFormatter={labelFormat} minTickGap={8} />
            <YAxis tick={tick} tickLine={false} axisLine={false} tickFormatter={axisFormat ?? format} width={56} />
          </>
        )}
        <Tooltip
          cursor={{ fill: colors.grid, opacity: 0.5 }}
          content={<Tip format={format} labelFormat={labelFormat} total={stacked} />}
        />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId={stacked ? "a" : undefined}
            fill={colorOf(s, colors)}
            stroke={stacked ? colors.surface : undefined}
            strokeWidth={stacked ? 1 : 0}
            radius={!stacked || i === series.length - 1 ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0}
            maxBarSize={44}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/* -------------------------------------------------------------------------- */
/* Lines / areas                                                               */
/* -------------------------------------------------------------------------- */

export function Lines({
  data,
  xKey,
  series,
  format,
  axisFormat,
  labelFormat,
  colors,
  area = false,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  series: Series[];
  format: (v: number) => string;
  axisFormat?: (v: number) => string;
  labelFormat?: (l: string) => string;
  colors: ChartColors;
  area?: boolean;
}) {
  const tick = { fill: colors.muted, fontSize: 11 };
  const common = (
    <>
      <CartesianGrid stroke={colors.grid} vertical={false} />
      <XAxis dataKey={xKey} tick={tick} tickLine={false} axisLine={{ stroke: colors.grid }} tickFormatter={labelFormat} minTickGap={8} />
      <YAxis tick={tick} tickLine={false} axisLine={false} tickFormatter={axisFormat ?? format} width={56} />
      <Tooltip
        cursor={{ stroke: colors.muted, strokeDasharray: "3 3" }}
        content={<Tip format={format} labelFormat={labelFormat} />}
      />
    </>
  );
  if (area) {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          {common}
          {series.map((s) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={colorOf(s, colors)}
              fill={colorOf(s, colors)}
              fillOpacity={0.14}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: colors.surface, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    );
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
        {common}
        {series.map((s) => (
          <Line
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stroke={colorOf(s, colors)}
            strokeWidth={2}
            dot={data.length <= 24 ? { r: 3, strokeWidth: 0, fill: colorOf(s, colors) } : false}
            activeDot={{ r: 5, stroke: colors.surface, strokeWidth: 2 }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

/* -------------------------------------------------------------------------- */
/* Donut                                                                       */
/* -------------------------------------------------------------------------- */

export function Donut({
  data,
  format,
  colors,
  center,
}: {
  data: { name: string; value: number; color: string }[];
  format: (v: number) => string;
  colors: ChartColors;
  center?: { label: string; value: string };
}) {
  return (
    <div className="relative h-full w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Tooltip content={<Tip format={format} />} />
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="62%"
            outerRadius="92%"
            paddingAngle={data.length > 1 ? 1.5 : 0}
            stroke={colors.surface}
            strokeWidth={2}
            isAnimationActive={false}
          >
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      {center && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
          <div>
            <p className="text-xs text-muted">{center.label}</p>
            <p className="tabular text-base font-semibold md:text-lg">{center.value}</p>
          </div>
        </div>
      )}
    </div>
  );
}
