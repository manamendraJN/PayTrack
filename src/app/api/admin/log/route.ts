import { badRequest, getSuperAdmin, notFound, serviceClient } from "@/lib/supabase/admin";

/** Latest admin actions. */
export async function GET() {
  const admin = await getSuperAdmin();
  if (!admin) return notFound();
  const { data, error } = await serviceClient()
    .from("admin_log")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) return badRequest(error.message, 500);
  return Response.json({ entries: data });
}
