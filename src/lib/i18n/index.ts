/**
 * Minimal translations. The English text is the key:
 *
 *   t("Check In")                       -> "වැඩ අරඹන්න" in Sinhala
 *   t("Checked in at {time}", { time }) -> placeholders in {braces}
 *
 * Text defined outside a render (labels in constants, options lists) is
 * marked with tx("...") and translated where it is shown with t(label).
 * tests/i18n.test.ts checks that every t("...") / tx("...") text in src has a
 * Sinhala translation in si.ts.
 *
 * Changing the language re-mounts the app (see LangProvider), so plain t()
 * calls during render always use the current language.
 */
import { useSyncExternalStore } from "react";
import { si } from "./si";

export type Lang = "en" | "si";

export const LANGUAGES: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "si", label: "සිංහල" },
];

const STORAGE_KEY = "paytrack-lang";
let current: Lang = "en";
const listeners = new Set<() => void>();

export const isLang = (v: unknown): v is Lang => v === "en" || v === "si";

export function getLang(): Lang {
  return current;
}

/** Switch language for this device (the account setting is saved separately). */
export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  } catch {
    /* not in a browser */
  }
  listeners.forEach((l) => l());
}

/** The language saved on this device, if any. */
export function storedLang(): Lang | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getLang,
    () => "en",
  );
}

/** Runs fn with English text and date formats, e.g. for PDF/Excel exports (the PDF font has no Sinhala). */
export function inEnglish<T>(fn: () => T): T {
  const prev = current;
  current = "en";
  try {
    return fn();
  } finally {
    current = prev;
  }
}

/** Translate English UI text into the current language. */
export function t(text: string, vars?: Record<string, string | number>): string {
  const s = current === "si" ? ((si as Record<string, string>)[text] ?? text) : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Marks text for translation where it is defined; translate it with t() where it is shown. */
export const tx = <T extends string>(text: T): T => text;

/** Locale for dates, e.g. "14 Dec 2026" / "2026 දෙසැ 14". */
export const dateLocale = () => (current === "si" ? "si-LK" : "en-GB");
