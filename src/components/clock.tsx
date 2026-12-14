"use client";

import { LogIn, LogOut } from "lucide-react";
import { useConfirm } from "@/components/providers";
import { Button } from "@/components/ui";
import { addDays, dateInTz, fmtTime, todayISO } from "@/lib/format";
import { must, useAction, useAttendanceRange, useNow, useOpenAttendance, usePrefs, useRatePeriods } from "@/lib/queries";
import { getSupabase } from "@/lib/supabase/client";
import type { Attendance } from "@/lib/types";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Same limit as the database's attendance_max_24h constraint. */
const MAX_SHIFT_MS = 24 * 3600 * 1000;

export type ClockStatus = "loading" | "not_started" | "working" | "completed" | "stale_open";

/** Everything needed to show and drive check-in / check-out. */
export function useClock() {
  const { tz, timeFormat } = usePrefs();
  const today = todayISO(tz);
  // Yesterday too: a shift that started yesterday may have finished today
  const recentQ = useAttendanceRange(addDays(today, -1), today);
  const openQ = useOpenAttendance();
  const ratesQ = useRatePeriods();
  const now = useNow(60_000);

  // The latest shift that finished today
  const lastShift: Attendance | null =
    (recentQ.data ?? [])
      .filter((r) => r.check_out && dateInTz(r.check_out, tz) === today)
      .sort((a, b) => b.check_in.localeCompare(a.check_in))[0] ?? null;
  const open = openQ.data ?? null;
  const hasRates = (ratesQ.data ?? []).some((p) => p.effective_from <= today);

  // Shifts are not tied to calendar days: one that started before midnight
  // keeps running into the next day, and after checking out a new shift can
  // start at any time. Only a shift older than the 24-hour maximum needs its
  // check-out entered by hand.
  let status: ClockStatus = "loading";
  if (!recentQ.isLoading && !openQ.isLoading) {
    if (open && now.getTime() - new Date(open.check_in).getTime() > MAX_SHIFT_MS) status = "stale_open";
    else if (open) status = "working";
    else if (lastShift) status = "completed";
    else status = "not_started";
  }
  /** The shift to show: the running one, else the last one finished today. */
  const shift: Attendance | null = status === "working" ? open : lastShift;
  /** A new shift can start once the previous one has finished. */
  const canCheckIn = status === "not_started" || status === "completed";

  const checkIn = useAction(
    async () => must(getSupabase().rpc("check_in")) as Promise<Attendance>,
    {
      tables: ["attendance"],
      success: (r) => t("Checked in at {time}", { time: fmtTime(r.check_in, tz, timeFormat) }),
    },
  );
  const checkOut = useAction(
    async () => must(getSupabase().rpc("check_out")) as Promise<Attendance>,
    {
      tables: ["attendance"],
      success: (r) => t("Checked out at {time}", { time: fmtTime(r.check_out, tz, timeFormat) }),
    },
  );

  return {
    today,
    status,
    shift,
    canCheckIn,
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
            title: t("Check out now?"),
            description: t("Your shift will end at {time} and its salary will be calculated.", { time: fmtTime(new Date().toISOString(), tz, timeFormat) }),
            confirmText: t("Check out"),
          });
          if (ok) clock.checkOut.mutate(undefined);
        }}
      >
        {!clock.checkOut.isPending && <LogOut className="h-6 w-6" aria-hidden />}
        {t("Check Out")}
      </Button>
    );
  }
  const disabled = !clock.canCheckIn || !clock.hasRates;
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
      {clock.status === "completed" ? t("Start new shift") : t("Check In")}
    </Button>
  );
}
