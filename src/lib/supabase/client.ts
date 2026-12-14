"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

let client: SupabaseClient | null = null;

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/* -------------------------------------------------------------------------- */
/* Super admin "open account"                                                  */
/* -------------------------------------------------------------------------- */

/** The account a super admin has opened in this tab. */
export type ActingAs = { id: string; label: string };

const ACT_KEY = "paytrack-act-as";
const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: ActingAs | null = null;

export function getActingAs(): ActingAs | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(ACT_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cached = raw ? (JSON.parse(raw) as ActingAs) : null;
    } catch {
      cached = null;
    }
  }
  return cached;
}

/**
 * Open another account (super admin only; the database checks the role on
 * every request) or pass null to go back to your own. Stored per tab, so
 * other tabs keep showing your own account.
 */
export function setActingAs(value: ActingAs | null) {
  if (value) sessionStorage.setItem(ACT_KEY, JSON.stringify(value));
  else sessionStorage.removeItem(ACT_KEY);
  listeners.forEach((l) => l());
}

export function useActingAs(): ActingAs | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getActingAs,
    () => null,
  );
}

/** Adds the `x-act-as` header to database requests (never to sign-in calls). */
const actingFetch: typeof fetch = (input, init) => {
  const acting = getActingAs();
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!acting || !url.includes("/rest/v1/")) return fetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set("x-act-as", acting.id);
  return fetch(input, { ...init, headers });
};

/** Lazily-created browser client (one per tab). */
export function getSupabase(): SupabaseClient {
  if (!client) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      throw new Error(
        "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local.",
      );
    }
    client = createBrowserClient(SUPABASE_URL, SUPABASE_KEY, { global: { fetch: actingFetch } });
  }
  return client;
}
