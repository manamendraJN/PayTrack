"use client";

import { LogIn, LogOut } from "lucide-react";
import { useConfirm } from "@/components/providers";
import { Button } from "@/components/ui";
import { fmtTime, todayISO } from "@/lib/format";
import { must, useAction, useAttendanceRange, useOpenAttendance, usePrefs, useRatePeriods } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import type { Attendance } from "@/lib/types";
import { cn } from "@/lib/utils";

export type ClockStatus = "loading" | "not_started" | "working" | "completed" | "stale_open";

/** Everything needed to show and drive today's check-in / check-out. */
export function useClock() {
  const { tz, timeFormat } = usePrefs();
  const today = todayISO(tz);
  const todayQ = useAttendanceRange(today, today);
  const openQ = useOpenAttendance();
  const ratesQ = useRatePeriods();

  const todayRow: Attendance | null = todayQ.data?.[0] ?? null;
  const open = openQ.data ?? null;
  const hasRates = (ratesQ.data ?? []).some((p) => p.effective_from <= today);

  let status: ClockStatus = "loading";
  if (!todayQ.isLoading && !openQ.isLoading) {
    if (open && open.work_date !== today) status = "stale_open";
    else if (todayRow && !todayRow.check_out) status = "working";
    else if (todayRow) status = "completed";
    else status = "not_started";
  }

  const checkIn = useAction(
    async () => must(getSupabase().rpc("check_in")) as Promise<Attendance>,
    {
      tables: ["attendance"],
      success: (r) => `Checked in at ${fmtTime(r.check_in, tz, timeFormat)}`,
    },
  );
  const checkOut = useAction(
    async () => must(getSupabase().rpc("check_out")) as Promise<Attendance>,
    {
      tables: ["attendance"],
      success: (r) => `Checked out at ${fmtTime(r.check_out, tz, timeFormat)}`,
    },
  );

  return {
    today,
    status,
    todayRow,
    open,
    hasRates,
    ratesLoading: ratesQ.isLoading,
    checkIn,
    checkOut,
    busy: checkIn.isPending || checkOut.isPending,
  };
}

/** Big, thumb-friendly check-in / check-out button used on the dashboard. */
export function ClockButton({ clock, className }: { clock: ReturnType<typeof useClock>; className?: string }) {
  const confirm = useConfirm();
  const { tz, timeFormat } = usePrefs();

  if (clock.status === "working") {
    return (
      <Button
        size="xl"
        variant="primary"
        className={cn("w-full", className)}
        loading={clock.checkOut.isPending}
        onClick={async () => {
          const ok = await confirm({
            title: "Check out now?",
            description: `Your shift will end at ${fmtTime(new Date().toISOString(), tz, timeFormat)} and today's salary will be calculated.`,
            confirmText: "Check out",
          });
          if (ok) clock.checkOut.mutate(undefined);
        }}
      >
        {!clock.checkOut.isPending && <LogOut className="h-6 w-6" aria-hidden />}
        Check Out
      </Button>
    );
  }
  const disabled = clock.status !== "not_started" || !clock.hasRates;
  return (
    <Button
      size="xl"
      variant="success"
      className={cn("w-full", className)}
      disabled={disabled || clock.status === "loading"}
      loading={clock.checkIn.isPending}
      onClick={() => clock.checkIn.mutate(undefined)}
    >
      {!clock.checkIn.isPending && <LogIn className="h-6 w-6" aria-hidden />}
      {clock.status === "completed" ? "Day completed" : "Check In"}
    </Button>
  );
}
