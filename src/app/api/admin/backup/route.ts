import { badRequest, getSuperAdmin, listAllUsers, logAdmin, notFound, serviceClient } from "@/lib/supabase/admin";

/**
 * GET ?user=<id>  -> that account's PayTrack backup
 * GET ?user=all   -> full backup of every account
 */
export async function GET(request: Request) {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();
  const target = new URL(request.url).searchParams.get("user") ?? "all";
  const sb = serviceClient();
  const users = await listAllUsers();

  if (target !== "all") {
    const u = users.find((x) => x.id === target);
    if (!u) return badRequest("Account not found.", 404);
    const { data, error } = await sb.rpc("export_user_data", { p_user: u.id });
    if (error) return badRequest(error.message, 500);
    await logAdmin(admin, "download_backup", { id: u.id, email: u.email ?? null });
    return Response.json({ ...(data as object), account: { id: u.id, email: u.email ?? null } }, {
      headers: { "cache-control": "no-store" },
    });
  }

  const accounts = [];
  for (const u of users) {
    const { data, error } = await sb.rpc("export_user_data", { p_user: u.id });
    if (error) return badRequest(error.message, 500);
    accounts.push({ id: u.id, email: u.email ?? null, backup: data });
  }
  await logAdmin(admin, "download_full_backup", undefined, { accounts: accounts.length });
  return Response.json(
    { format: "paytrack-full-backup", version: 1, exported_at: new Date().toISOString(), accounts },
    { headers: { "cache-control": "no-store" } },
  );
}

/** Restore a single-account backup into an (empty) account. */
export async function POST(request: Request) {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();
  const body = (await request.json().catch(() => null)) as { userId?: string; backup?: { format?: string } } | null;
  if (!body?.userId || !body.backup) return badRequest("Choose an account and a backup file.");
  if (body.backup.format !== "paytrack-backup") return badRequest("This is not a single-account PayTrack backup.");

  const sb = serviceClient();
  const { data: target } = await sb.auth.admin.getUserById(body.userId);
  if (!target?.user) return badRequest("Account not found.", 404);
  const { data, error } = await sb.rpc("restore_user_data", { p_user: body.userId, p_backup: body.backup });
  if (error) return badRequest(error.message);
  await logAdmin(admin, "restore_backup", { id: body.userId, email: target.user.email ?? null }, data as Record<string, unknown>);
  return Response.json(data);
}
