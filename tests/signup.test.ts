/**
 * Creating a login in Supabase inserts into auth.users as the
 * `supabase_auth_admin` role (not a superuser). PayTrack's signup trigger and
 * everything it fires must work under that role.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("a new login can be created by Supabase Auth (supabase_auth_admin)", async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create role supabase_auth_admin nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb, banned_until timestamptz, created_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, supabase_auth_admin;
    grant all on auth.users to supabase_auth_admin;
    grant execute on function auth.uid() to authenticated; grant select on auth.users to authenticated;
    grant usage on schema public to authenticated, service_role;
    create publication supabase_realtime;`);
  const dir = join(__dirname, "..", "supabase", "migrations");
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(join(dir, f), "utf8"));

  // Same as Supabase Auth: one transaction, as supabase_auth_admin
  await db.exec(`begin; set local role supabase_auth_admin;
    insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444', 'new@example.com');
    commit;`);

  const cats = (await db.query(`select name from categories where user_id = '44444444-4444-4444-4444-444444444444'`)).rows;
  expect(cats).toHaveLength(4);
  // On PostgreSQL <= 17 (Supabase) deferred triggers run at COMMIT as supabase_auth_admin,
  // so every function fired during signup must not depend on the caller's rights.
  const invoker = (
    await db.query<{ proname: string }>(
      `select p.proname from pg_trigger t join pg_proc p on p.oid = t.tgfoid
       join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
       where t.tgdeferrable and n.nspname = 'public' and not p.prosecdef`,
    )
  ).rows.map((r) => r.proname);
  expect(invoker).toEqual([]);
  const s = (await db.query(`select currency, timezone from user_settings`)).rows[0];
  expect(s).toMatchObject({ currency: "ILS", timezone: "Asia/Jerusalem" });
  await db.close();
}, 60_000);
