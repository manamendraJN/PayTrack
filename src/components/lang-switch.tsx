"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Languages } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { LANGUAGES, setLang, t, useLang, type Lang } from "@/lib/i18n";
import { qk, usePrefs } from "@/lib/queries";
import { getSupabase, useActingAs } from "@/lib/supabase/client";
import type { UserSettings } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Switches the language and, when signed in, saves it to the account so it
 * follows the person to every device. While a super admin has someone else's
 * account open, the choice only applies to this device.
 */
export function useChangeLanguage() {
  const qc = useQueryClient();
  const acting = useActingAs();
  const { settings } = usePrefs();
  return async (language: Lang) => {
    if (settings && !acting) {
      // update the cache first: the app re-mounts in the new language and must not switch back
      qc.setQueryData<UserSettings | null>(qk.settings, (old) => (old ? { ...old, language } : old));
    }
    setLang(language);
    if (settings && !acting) {
      const { error } = await getSupabase().from("user_settings").update({ language }).eq("user_id", settings.user_id);
      if (error) toast.error(errorMessage(error));
    }
  };
}

/** English / සිංහල buttons. `onChange` runs first, e.g. to save the choice to the account. */
export function LangSwitch({ onChange, className }: { onChange?: (lang: Lang) => void; className?: string }) {
  const lang = useLang();
  return (
    <div role="group" aria-label={t("Language")} className={cn("inline-flex items-center gap-1", className)}>
      <Languages className="mr-1 h-4 w-4 text-muted" aria-hidden />
      {LANGUAGES.map((l) => (
        <button
          key={l.value}
          type="button"
          lang={l.value}
          aria-pressed={lang === l.value}
          onClick={() => {
            onChange?.(l.value); // first, so a save can update cached settings before the app re-renders
            setLang(l.value);
          }}
          className={cn(
            "min-h-9 rounded-lg px-3 text-sm font-medium",
            lang === l.value ? "bg-primary-soft text-primary-text" : "text-muted hover:bg-subtle hover:text-fg",
          )}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

/** One small button for the app bars: shows the other language and switches to it. */
export function LangToggle({ className }: { className?: string }) {
  const lang = useLang();
  const change = useChangeLanguage();
  const next = LANGUAGES.find((l) => l.value !== lang)!;
  return (
    <button
      type="button"
      lang={next.value}
      onClick={() => change(next.value)}
      title={t("Language")}
      aria-label={`${t("Language")}: ${next.label}`}
      className={cn(
        "flex h-10 min-w-10 items-center justify-center gap-1 rounded-xl px-2 text-sm font-semibold text-muted hover:bg-subtle hover:text-fg",
        className,
      )}
    >
      <Languages className="h-4 w-4 shrink-0" aria-hidden />
      <span>{next.value === "si" ? "සිං" : "EN"}</span>
    </button>
  );
}
