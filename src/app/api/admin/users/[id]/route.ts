import { badRequest, getSuperAdmin, logAdmin, notFound, serviceClient, SUPER_ADMIN_ROLE } from "@/lib/supabase/admin";

type Ctx = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Action =
  | { action: "password"; password: string }
  | { action: "ban" }
  | { action: "unban" }
  | { action: "wipe" }
  | { action: "rename"; displayName: string }
  | { action: "role"; role: "super_admin" | "user" }
  | { action: "open" };

/** Account actions: reset password, block/unblock, wipe data, rename, change role, open (logged only). */
export async function PATCH(request: Request, { params }: Ctx) {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();
  const { id } = await params;
  if (!UUID.test(id)) return badRequest("Invalid account id.");

  const sb = serviceClient();
  const { data: target, error: getErr } = await sb.auth.admin.getUserById(id);
  if (getErr || !target.user) return badRequest("Account not found.", 404);
  const who = { id, email: target.user.email ?? null };

  const body = (await request.json().catch(() => null)) as Action | null;
  if (!body?.action) return badRequest("Missing action.");
  const self = id === admin.id;

  switch (body.action) {
    case "password": {
      if (!body.password || body.password.length < 10) return badRequest("The password must be at least 10 characters.");
      const { error } = await sb.auth.admin.updateUserById(id, { password: body.password });
      if (error) return badRequest(error.message);
      await logAdmin(admin, "reset_password", who);
      break;
    }
    case "ban":
    case "unban": {
      if (self) return badRequest("You can't block your own account.");
      const { error } = await sb.auth.admin.updateUserById(id, { ban_duration: body.action === "ban" ? "876000h" : "none" });
      if (error) return badRequest(error.message);
      await logAdmin(admin, body.action === "ban" ? "block_user" : "unblock_user", who);
      break;
    }
    case "wipe": {
      const { data, error } = await sb.rpc("admin_wipe_user_data", { p_user: id });
      if (error) return badRequest(error.message);
      await logAdmin(admin, "wipe_data", who, data as Record<string, unknown>);
      break;
    }
    case "rename": {
      const name = body.displayName?.trim().slice(0, 80) || null;
      const { error } = await sb.from("user_settings").update({ display_name: name }).eq("user_id", id);
      if (error) return badRequest(error.message);
      await logAdmin(admin, "rename_user", who, { display_name: name });
      break;
    }
    case "role": {
      if (self) return badRequest("You can't change your own role.");
      const meta = { ...(target.user.app_metadata ?? {}) } as Record<string, unknown>;
      if (body.role === SUPER_ADMIN_ROLE) meta.role = SUPER_ADMIN_ROLE;
      else delete meta.role;
      const { error } = await sb.auth.admin.updateUserById(id, { app_metadata: meta });
      if (error) return badRequest(error.message);
      await logAdmin(admin, "change_role", who, { role: body.role });
      break;
    }
    case "open": {
      // The database lets a super admin work on any account; this records when they do
      await logAdmin(admin, "open_account", who);
      break;
    }
    default:
      return badRequest("Unknown action.");
  }
  return Response.json({ ok: true });
}

/** Permanently delete an account and all of its data. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();
  const { id } = await params;
  if (!UUID.test(id)) return badRequest("Invalid account id.");
  if (id === admin.id) return badRequest("You can't delete your own account.");

  const sb = serviceClient();
  const { data: target } = await sb.auth.admin.getUserById(id);
  const { error } = await sb.auth.admin.deleteUser(id);
  if (error) return badRequest(error.message);
  await logAdmin(admin, "delete_user", { id, email: target?.user?.email ?? null });
  return Response.json({ ok: true });
}
