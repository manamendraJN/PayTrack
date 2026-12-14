"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  CalendarCheck,
  CalendarRange,
  FileText,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PiggyBank,
  PieChart,
  Receipt,
  Settings,
  ShieldCheck,
  Sun,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useClock } from "@/components/clock";
import { LangToggle } from "@/components/lang-switch";
import { useConfirm } from "@/components/providers";
import { Dialog } from "@/components/ui";
import { fmtTime } from "@/lib/format";
import { qk, tableKeys, usePrefs, useSettings, useUser } from "@/lib/queries";
import { getSupabase, setActingAs, useActingAs } from "@/lib/supabase/client";
import { setLang, t, tx } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export const NAV = [
  { href: "/", label: tx("Dashboard"), short: tx("Home"), icon: LayoutDashboard },
  { href: "/attendance", label: tx("Attendance"), short: tx("Attendance"), icon: CalendarCheck },
  { href: "/daily-salary", label: tx("Daily Salary"), short: tx("Daily"), icon: Receipt },
  { href: "/monthly-salary", label: tx("Monthly Salary"), short: tx("Monthly"), icon: CalendarRange },
  { href: "/finance", label: tx("Financial Management"), short: tx("Finance"), icon: PieChart },
  { href: "/savings", label: tx("Savings Tracker"), short: tx("Savings"), icon: PiggyBank },
  { href: "/analytics", label: tx("Analytics"), short: tx("Analytics"), icon: BarChart3 },
  { href: "/reports", label: tx("Reports"), short: tx("Reports"), icon: FileText },
  { href: "/settings", label: tx("Settings"), short: tx("Settings"), icon: Settings },
] as const;

type NavItem = { href: string; label: string; short: string; icon: typeof LayoutDashboard };

/** Only present for the super admin; everyone else never sees this entry. */
const ADMIN_ITEM: NavItem = { href: "/admin", label: tx("Administration"), short: tx("Admin"), icon: ShieldCheck };

export function useIsSuperAdmin() {
  const { data: user } = useUser();
  return (user?.app_metadata as { role?: string } | undefined)?.role === "super_admin";
}

function useNavItems(): NavItem[] {
  const admin = useIsSuperAdmin();
  return admin ? [...NAV, ADMIN_ITEM] : [...NAV];
}

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

/* -------------------------------------------------------------------------- */
/* Theme                                                                       */
/* -------------------------------------------------------------------------- */

export function applyTheme(theme: "system" | "light" | "dark") {
  try {
    localStorage.setItem("paytrack-theme", theme);
  } catch {}
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function useThemeSync() {
  const { data } = useSettings();
  const acting = useActingAs();
  useEffect(() => {
    if (data?.theme) applyTheme(data.theme);
  }, [data?.theme]);
  // The account's language follows the person to every device (not while viewing someone else's account)
  useEffect(() => {
    if (data?.language && !acting) setLang(data.language);
  }, [data?.language, acting]);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const saved = (localStorage.getItem("paytrack-theme") as "system" | "light" | "dark") ?? "system";
      if (saved === "system") applyTheme("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
}

function ThemeToggle({ className }: { className?: string }) {
  const qc = useQueryClient();
  const { settings } = usePrefs();
  const toggle = async () => {
    const isDark = document.documentElement.classList.contains("dark");
    const next = isDark ? "light" : "dark";
    applyTheme(next);
    if (settings) {
      await getSupabase().from("user_settings").update({ theme: next }).eq("user_id", settings.user_id);
      qc.invalidateQueries({ queryKey: qk.settings });
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={t("Toggle dark mode")}
      className={cn("grid h-10 w-10 place-items-center rounded-xl text-muted hover:bg-subtle hover:text-fg", className)}
    >
      <Sun className="hidden h-5 w-5 dark:block" />
      <Moon className="h-5 w-5 dark:hidden" />
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Realtime sync + background jobs                                             */
/* -------------------------------------------------------------------------- */

function useRealtimeSync() {
  const qc = useQueryClient();
  useEffect(() => {
    const supabase = getSupabase();
    const channel = supabase
      .channel("paytrack-sync")
      .on("postgres_changes", { event: "*", schema: "public" }, (payload) => {
        for (const key of tableKeys[payload.table] ?? []) qc.invalidateQueries({ queryKey: key });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc]);
}

/** Snapshots salary allocations for past months that haven't been finalized. */
function useAutoFinalize() {
  const qc = useQueryClient();
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    getSupabase()
      .rpc("finalize_due_months")
      .then(({ data, error }) => {
        if (!error && typeof data === "number" && data > 0) {
          qc.invalidateQueries({ queryKey: qk.closings });
          toast.success(t("Salary allocated for completed months: {n}", { n: data }));
        }
      });
  }, [qc]);
}

function useSignOutRedirect() {
  const router = useRouter();
  const qc = useQueryClient();
  useEffect(() => {
    const { data } = getSupabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setActingAs(null);
        qc.clear();
        router.replace("/login");
        router.refresh();
      }
    });
    return () => data.subscription.unsubscribe();
  }, [router, qc]);
}

/* -------------------------------------------------------------------------- */
/* Shell                                                                       */
/* -------------------------------------------------------------------------- */

function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-xl" aria-label={t("PayTrack home")}>
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-fg">
        <Wallet className="h-5 w-5" aria-hidden />
      </span>
      {!compact && <span className="text-lg font-semibold tracking-tight">PayTrack</span>}
    </Link>
  );
}

function useSignOut() {
  const confirm = useConfirm();
  return async () => {
    const ok = await confirm({ title: t("Sign out?"), description: t("You'll need your password to sign in again."), confirmText: t("Sign out") });
    if (ok) await getSupabase().auth.signOut();
  };
}

function Sidebar() {
  const path = usePathname();
  const { data: user } = useUser();
  const { settings } = usePrefs();
  const signOut = useSignOut();
  const items = useNavItems();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[84px] flex-col border-r border-border bg-surface md:flex lg:w-64">
      <div className="flex h-16 items-center justify-center px-4 lg:justify-start lg:px-5">
        <span className="lg:hidden">
          <Brand compact />
        </span>
        <span className="hidden lg:block">
          <Brand />
        </span>
      </div>
      <nav aria-label={t("Main")} className="flex-1 overflow-y-auto px-2.5 py-2 lg:px-3">
        <ul className="space-y-1">
          {items.map((item) => {
            const active = isActive(path, item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-medium transition-colors lg:flex-row lg:gap-3 lg:px-3 lg:py-2.5 lg:text-sm",
                    active ? "bg-primary-soft text-primary-text" : "text-muted hover:bg-subtle hover:text-fg",
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="lg:hidden">{t(item.short)}</span>
                  <span className="hidden lg:inline">{t(item.label)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="border-t border-border p-2.5 lg:p-3">
        <div className="flex flex-col items-center gap-1 lg:flex-row">
          <div className="hidden min-w-0 flex-1 lg:block">
            <p className="truncate text-sm font-medium">{settings?.display_name || t("My account")}</p>
            <p className="truncate text-xs text-muted">{user?.email}</p>
          </div>
          <LangToggle />
          <ThemeToggle />
          <button
            type="button"
            onClick={signOut}
            aria-label={t("Sign out")}
            className="grid h-10 w-10 place-items-center rounded-xl text-muted hover:bg-subtle hover:text-fg"
          >
            <LogOut className="h-5 w-5" />
          </button>
        </div>
      </div>
    </aside>
  );
}

function MobileTopBar() {
  const path = usePathname();
  const items = useNavItems();
  const current = items.find((n) => isActive(path, n.href));
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface/90 px-4 backdrop-blur md:hidden">
      <Brand compact />
      <p className="text-sm font-semibold">{current ? t(current.label) : "PayTrack"}</p>
      <div className="-mr-2 flex items-center">
        <LangToggle />
        <ThemeToggle />
      </div>
    </header>
  );
}

/** Center action of the bottom bar: one tap to check in, confirm to check out. */
function ClockFab() {
  const clock = useClock();
  const confirm = useConfirm();
  const { tz, timeFormat } = usePrefs();
  const router = useRouter();
  const working = clock.status === "working";
  const label = working ? t("Check out") : clock.canCheckIn ? t("Check in") : t("Attendance");

  const onClick = async () => {
    if (working) {
      const ok = await confirm({
        title: t("Check out now?"),
        description: t("Your shift will end at {time}.", { time: fmtTime(new Date().toISOString(), tz, timeFormat) }),
        confirmText: t("Check out"),
      });
      if (ok) clock.checkOut.mutate(undefined);
    } else if (clock.canCheckIn && clock.hasRates) {
      clock.checkIn.mutate(undefined);
    } else {
      router.push(clock.hasRates || clock.ratesLoading ? "/attendance" : "/settings");
    }
  };

  return (
    <li className="flex justify-center">
      <button
        type="button"
        onClick={onClick}
        disabled={clock.busy || clock.status === "loading"}
        aria-label={label}
        className={cn(
          "-mt-6 flex h-16 w-16 flex-col items-center justify-center rounded-full text-white shadow-lg ring-4 ring-background transition-colors disabled:opacity-70",
          working ? "bg-primary" : clock.canCheckIn ? "bg-success-solid" : "bg-border-strong text-fg",
        )}
      >
        {working ? <LogOut className="h-6 w-6" aria-hidden /> : <LogIn className="h-6 w-6" aria-hidden />}
        <span className="mt-0.5 text-[10px] font-semibold leading-none">{working ? t("Out") : t("In")}</span>
      </button>
    </li>
  );
}

function BottomNav() {
  const path = usePathname();
  const [more, setMore] = useState(false);
  const signOut = useSignOut();
  const primary = [NAV[0], NAV[1]];
  const secondary = [NAV[5]];
  const items = useNavItems();
  const moreItems = items.filter((n) => !["/", "/attendance", "/savings"].includes(n.href));
  const moreActive = moreItems.some((n) => isActive(path, n.href));

  const item = (n: (typeof NAV)[number]) => {
    const active = isActive(path, n.href);
    const Icon = n.icon;
    return (
      <li key={n.href}>
        <Link
          href={n.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
            active ? "text-primary-text" : "text-muted",
          )}
        >
          <Icon className="h-5 w-5" aria-hidden />
          {t(n.short)}
        </Link>
      </li>
    );
  };

  return (
    <>
      <nav
        aria-label={t("Main")}
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 backdrop-blur md:hidden"
      >
        <ul className="grid grid-cols-5 items-end">
          {primary.map(item)}
          <ClockFab />
          {secondary.map(item)}
          <li>
            <button
              type="button"
              onClick={() => setMore(true)}
              aria-haspopup="dialog"
              className={cn(
                "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium",
                moreActive ? "text-primary-text" : "text-muted",
              )}
            >
              <Menu className="h-5 w-5" aria-hidden />
              {t("More")}
            </button>
          </li>
        </ul>
      </nav>
      <Dialog open={more} onClose={() => setMore(false)} title={t("All sections")}>
        <ul className="grid grid-cols-3 gap-2">
          {items.map((n) => {
            const Icon = n.icon;
            const active = isActive(path, n.href);
            return (
              <li key={n.href}>
                <Link
                  href={n.href}
                  onClick={() => setMore(false)}
                  className={cn(
                    "flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl border p-2 text-center text-xs font-medium",
                    active ? "border-primary bg-primary-soft text-primary-text" : "border-border text-fg hover:bg-subtle",
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden />
                  {t(n.label)}
                </Link>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={() => {
            setMore(false);
            signOut();
          }}
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-border text-sm font-medium text-danger hover:bg-danger-soft"
        >
          <LogOut className="h-4 w-4" aria-hidden /> {t("Sign out")}
        </button>
      </Dialog>
    </>
  );
}

/** Shown on every page while a super admin has another account open. */
function ActingBanner() {
  const acting = useActingAs();
  const qc = useQueryClient();
  const router = useRouter();
  if (!acting) return null;
  return (
    <div
      role="status"
      className="sticky top-14 z-20 -mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 bg-warning-solid px-4 py-2.5 text-sm font-medium text-white md:top-0 md:mx-0 md:rounded-xl"
    >
      <span className="inline-flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
        <span>
          {t("Viewing {name}'s account. Every change is saved to their account.", { name: acting.label })}
        </span>
      </span>
      <button
        type="button"
        className="min-h-9 rounded-lg bg-white/20 px-3 font-semibold hover:bg-white/30"
        onClick={() => {
          setActingAs(null);
          qc.clear(); // drop every cached screen of that account
          router.push("/admin");
        }}
      >
        {t("Exit")}
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  useThemeSync();
  useRealtimeSync();
  useAutoFinalize();
  useSignOutRedirect();
  return (
    <div className="min-h-dvh">
      <Sidebar />
      <MobileTopBar />
      <main className="pb-28 md:pb-10 md:pl-[84px] lg:pl-64">
        <div className="mx-auto w-full max-w-7xl px-4 pt-5 md:px-6 md:pt-8 lg:px-8">
          <ActingBanner />
          {children}
        </div>
      </main>
      <BottomNav />
    </div>
  );
}
