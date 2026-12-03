"use client";

import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "./errors";
import { DEFAULT_CURRENCY, DEFAULT_TZ } from "./format";
import { getSupabase } from "./supabase/client";
import type {
  Attendance,
  AuditEntry,
  Category,
  MonthClosing,
  RatePeriod,
  Transaction,
  UserSettings,
} from "./types";

export const qk = {
  settings: ["settings"] as const,
  rates: ["rate_periods"] as const,
  attendance: ["attendance"] as const,
  attendanceRange: (from: string, to: string) => ["attendance", "range", from, to] as const,
  attendanceAll: ["attendance", "all"] as const,
  openAttendance: ["attendance", "open"] as const,
  categories: ["categories"] as const,
  closings: ["closings"] as const,
  transactions: ["transactions"] as const,
  audit: (table: string, id: string) => ["audit", table, id] as const,
  user: ["user"] as const,
};

/** Which caches to refresh when a table changes (used by realtime + mutations). */
export const tableKeys: Record<string, QueryKey[]> = {
  attendance: [qk.attendance, ["audit"]],
  rate_periods: [qk.rates, ["audit"]],
  categories: [qk.categories, ["audit"]],
  month_closings: [qk.closings],
  month_allocations: [qk.closings],
  transactions: [qk.transactions, ["audit"]],
  user_settings: [qk.settings],
};

const PAGE = 1000;

/** Fetch every row of a query, paging past PostgREST's 1000-row limit. */
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export function useUser() {
  return useQuery({
    queryKey: qk.user,
    queryFn: async () => {
      const { data, error } = await getSupabase().auth.getUser();
      if (error) throw error;
      return data.user;
    },
    staleTime: 5 * 60_000,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: async () => {
      const { data, error } = await getSupabase().from("user_settings").select("*").maybeSingle();
      if (error) throw error;
      return data as UserSettings | null;
    },
  });
}

/** Settings with safe defaults, for formatting. */
export function usePrefs() {
  const { data } = useSettings();
  return {
    tz: data?.timezone ?? DEFAULT_TZ,
    currency: data?.currency ?? DEFAULT_CURRENCY,
    timeFormat: data?.time_format ?? "24h",
    workingDays: data?.working_days ?? [1, 2, 3, 4, 5, 7],
    settings: data,
  };
}

export function useRatePeriods() {
  return useQuery({
    queryKey: qk.rates,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("rate_periods")
        .select("*")
        .order("effective_from", { ascending: false });
      if (error) throw error;
      return (data ?? []) as RatePeriod[];
    },
  });
}

export function useAttendanceRange(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: qk.attendanceRange(from, to),
    enabled,
    queryFn: () =>
      fetchAll<Attendance>((a, b) =>
        getSupabase()
          .from("attendance")
          .select("*")
          .gte("work_date", from)
          .lte("work_date", to)
          .order("work_date", { ascending: true })
          .range(a, b),
      ),
  });
}

export function useAllAttendance() {
  return useQuery({
    queryKey: qk.attendanceAll,
    queryFn: () =>
      fetchAll<Attendance>((a, b) =>
        getSupabase().from("attendance").select("*").order("work_date", { ascending: true }).range(a, b),
      ),
  });
}

export function useOpenAttendance() {
  return useQuery({
    queryKey: qk.openAttendance,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("attendance")
        .select("*")
        .is("check_out", null)
        .order("work_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as Attendance | null;
    },
  });
}

export function useCategories() {
  return useQuery({
    queryKey: qk.categories,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("categories")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((c) => ({ ...c, percentage: Number(c.percentage) })) as Category[];
    },
  });
}

export function useClosings() {
  return useQuery({
    queryKey: qk.closings,
    queryFn: async () => {
      const rows = await fetchAll<MonthClosing>((a, b) =>
        getSupabase()
          .from("month_closings")
          .select("*, month_allocations(*)")
          .order("month", { ascending: true })
          .range(a, b),
      );
      return rows.map((r) => ({ ...r, month_allocations: r.month_allocations ?? [] }));
    },
  });
}

export function useTransactions() {
  return useQuery({
    queryKey: qk.transactions,
    queryFn: () =>
      fetchAll<Transaction>((a, b) =>
        getSupabase()
          .from("transactions")
          .select("*")
          .order("txn_date", { ascending: false })
          .order("created_at", { ascending: false })
          .range(a, b),
      ),
  });
}

export function useAudit(table: string, id: string | null) {
  return useQuery({
    queryKey: qk.audit(table, id ?? ""),
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from("audit_log")
        .select("*")
        .eq("table_name", table)
        .eq("record_id", id!)
        .order("changed_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as AuditEntry[];
    },
  });
}

/**
 * Mutation helper: runs `fn`, shows a toast, and refreshes the caches of the
 * tables it touched.
 */
export function useAction<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  opts: { tables: (keyof typeof tableKeys)[]; success?: string | ((r: TResult) => string | null) },
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      await Promise.all(
        opts.tables.flatMap((t) => tableKeys[t].map((key) => qc.invalidateQueries({ queryKey: key }))),
      );
      const msg = typeof opts.success === "function" ? opts.success(result) : opts.success;
      if (msg) toast.success(msg);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
    },
  });
}

/** Throw Supabase errors so react-query treats them as failures. */
export async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

/** Re-renders every `ms` milliseconds; returns the current time. */
export function useNow(ms = 1000, enabled = true) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms, enabled]);
  return now;
}
