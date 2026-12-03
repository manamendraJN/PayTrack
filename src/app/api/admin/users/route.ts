import { badRequest, getSuperAdmin, hasSuperAdminRole, listAllUsers, logAdmin, notFound, serviceClient } from "@/lib/supabase/admin";

export interface AdminUserRow {
  id: string;
  email: string | null;
  display_name: string | null;
  role: "super_admin" | "user";
  created_at: string;
  last_sign_in_at: string | null;
  banned: boolean;
  attendance_count: number;
  last_work_date: string | null;
  open_shift: boolean;
  transaction_count: number;
  total_salary: number;
}

/** List every account with an activity summary. */
export async function GET() {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();

  const [users, stats] = await Promise.all([listAllUsers(), serviceClient().rpc("admin_user_stats")]);
  if (stats.error) return badRequest(stats.error.message, 500);
  const byId = new Map((stats.data as Record<string, unknown>[]).map((s) => [s.user_id as string, s]));
  const now = new Date();

  const rows: AdminUserRow[] = users
    .map((u) => {
      const s = byId.get(u.id) ?? {};
      return {
        id: u.id,
        email: u.email ?? null,
        display_name: (s.display_name as string | null) ?? null,
        role: hasSuperAdminRole(u.app_metadata) ? "super_admin" : "user",
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at ?? null,
        banned: Boolean(u.banned_until && new Date(u.banned_until) > now),
        attendance_count: Number(s.attendance_count ?? 0),
        last_work_date: (s.last_work_date as string | null) ?? null,
        open_shift: Boolean(s.open_shift),
        transaction_count: Number(s.transaction_count ?? 0),
        total_salary: Number(s.total_salary ?? 0),
      } satisfies AdminUserRow;
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  return Response.json({ me: admin.id, users: rows });
}

/** Create a new account (confirmed, can sign in immediately). */
export async function POST(request: Request) {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();

  const body = (await request.json().catch(() => null)) as { email?: string; password?: string; displayName?: string } | null;
  const email = body?.email?.trim().toLowerCase();
  const password = body?.password ?? "";
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return badRequest("Enter a valid email address.");
  if (password.length < 10) return badRequest("The password must be at least 10 characters.");

  const sb = serviceClient();
  const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) return badRequest(error.message.includes("already") ? "An account with that email already exists." : error.message);

  const name = body?.displayName?.trim();
  if (name) await sb.from("user_settings").update({ display_name: name.slice(0, 80) }).eq("user_id", data.user.id);

  await logAdmin(admin, "create_user", { id: data.user.id, email });
  return Response.json({ id: data.user.id });
}
