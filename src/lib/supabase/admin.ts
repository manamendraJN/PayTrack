/**
 * Server-only helpers for the super admin API. Never import this from a client
 * component: it reads the secret service-role key.
 */
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export const SUPER_ADMIN_ROLE = "super_admin";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLIC_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

export interface AdminIdentity {
  id: string;
  email: string | null;
}

/** Supabase client with the service role (bypasses RLS). Server only. */
export function serviceClient(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("serviceClient() must only run on the server");
  if (!URL_ || !SECRET_KEY) {
    throw new Error("Admin features need SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) on the server.");
  }
  return createClient(URL_, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** True when a JWT claims object / user belongs to a super admin. */
export function hasSuperAdminRole(meta: unknown): boolean {
  return (meta as { role?: string } | null | undefined)?.role === SUPER_ADMIN_ROLE;
}

/**
 * Returns the signed-in super admin, or null for anyone else. The role is
 * checked twice: in the session token and again against the live user record
 * (so a role removed or an account banned takes effect immediately).
 */
export async function getSuperAdmin(): Promise<AdminIdentity | null> {
  // Read the request first: this makes every admin route render per request
  // (never pre-built at deploy time).
  const store = await cookies();
  if (!URL_ || !PUBLIC_KEY || !SECRET_KEY) return null;
  const supabase = createServerClient(URL_, PUBLIC_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          /* read-only context */
        }
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub || !hasSuperAdminRole(claims.app_metadata)) return null;

  const { data: live } = await serviceClient().auth.admin.getUserById(claims.sub);
  const user = live?.user;
  if (!user || !hasSuperAdminRole(user.app_metadata)) return null;
  if (user.banned_until && new Date(user.banned_until) > new Date()) return null;
  return { id: user.id, email: user.email ?? null };
}

/** Same response a missing route gives, so the admin area can't be discovered. */
export function notFound() {
  return Response.json({ error: "Not found" }, { status: 404 });
}

export function badRequest(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

export async function logAdmin(
  admin: AdminIdentity,
  action: string,
  target?: { id?: string | null; email?: string | null },
  details?: Record<string, unknown>,
) {
  await serviceClient()
    .from("admin_log")
    .insert({
      admin_id: admin.id,
      admin_email: admin.email,
      action,
      target_id: target?.id ?? null,
      target_email: target?.email ?? null,
      details: details ?? null,
    });
}

/** All auth users (paged past the 1000-per-page limit). */
export async function listAllUsers() {
  const sb = serviceClient();
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return users;
}
