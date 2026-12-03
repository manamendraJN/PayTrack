import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const dir = join(__dirname, "..", "supabase", "migrations");
const base = readFileSync(join(dir, "20261203000000_paytrack_schema.sql"), "utf8").replaceAll(String.fromCharCode(13), "");
const upgrade = readFileSync(join(dir, "20261203010000_israel_saturday_only.sql"), "utf8");

// Rebuild the ORIGINAL (pre-Israel) schema from the current one
function oldSchema() {
  let s = base;
  const rep = (a: string, b: string) => {
    if (!s.includes(a)) throw new Error("missing: " + a.slice(0, 60));
    s = s.replace(a, b);
  };
  rep("default 'ILS'", "default 'LKR'");
  rep("timezone      text not null default 'Asia/Jerusalem'", "timezone      text not null default 'Asia/Colombo'");
  rep("default '24h'", "default '12h'");
  rep("default '{1,2,3,4,5,7}'", "default '{1,2,3,4,5,6}'");
  rep("where user_id = p_user), 'Asia/Jerusalem')", "where user_id = p_user), 'Asia/Colombo')");
  rep("  saturday_rate3   numeric(12,2) not null check (saturday_rate3 >= 0),\n",
    "  saturday_rate3   numeric(12,2) not null check (saturday_rate3 >= 0),\n  sunday_rate1 numeric(12,2) check (sunday_rate1 >= 0),\n  sunday_rate2 numeric(12,2) check (sunday_rate2 >= 0),\n  sunday_rate3 numeric(12,2) check (sunday_rate3 >= 0),\n");
  rep("  constraint rate_periods_ot_order check (ot1_until_hours >= basic_hours)\n);",
    "  constraint rate_periods_ot_order check (ot1_until_hours >= basic_hours),\n  constraint rate_periods_sunday_all_or_none check ((sunday_rate1 is null and sunday_rate2 is null and sunday_rate3 is null) or (sunday_rate1 is not null and sunday_rate2 is not null and sunday_rate3 is not null))\n);");
  rep("day_type in ('weekday', 'saturday')),", "day_type in ('weekday', 'saturday', 'sunday')),");
  rep(`    v_r1 := v_rp.saturday_rate1; v_r2 := v_rp.saturday_rate2; v_r3 := v_rp.saturday_rate3;
  else`, `    v_r1 := v_rp.saturday_rate1; v_r2 := v_rp.saturday_rate2; v_r3 := v_rp.saturday_rate3;
  elsif v_dow = 7 then
    new.day_type := 'sunday';
    v_r1 := coalesce(v_rp.sunday_rate1, v_rp.saturday_rate1);
    v_r2 := coalesce(v_rp.sunday_rate2, v_rp.saturday_rate2);
    v_r3 := coalesce(v_rp.sunday_rate3, v_rp.saturday_rate3);
  else`);
  return s;
}

const STUB = `create role anon nologin; create role authenticated nologin; create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated; grant select on auth.users to authenticated;
grant usage on schema public to authenticated; create publication supabase_realtime;`;
const U = "11111111-1111-1111-1111-111111111111";

it("upgrades an original-schema database, and is idempotent", async () => {
  const db = new PGlite();
  await db.exec(STUB);
  await db.exec(oldSchema());
  await db.exec(`insert into auth.users (id) values ('${U}')`);
  await db.exec(`insert into rate_periods (user_id, effective_from, weekday_rate1, weekday_rate2, weekday_rate3, saturday_rate1, saturday_rate2, saturday_rate3)
                 values ('${U}', '2026-01-01', 500, 750, 1000, 600, 900, 1200)`);
  // Sunday 8 Nov and Saturday 7 Nov, saved under the OLD rules (Colombo time)
  await db.exec(`insert into attendance (user_id, work_date, check_in, check_out) values
    ('${U}', '2026-11-08', '2026-11-08 08:00+05:30', '2026-11-08 19:00+05:30'),
    ('${U}', '2026-11-07', '2026-11-07 08:00+05:30', '2026-11-07 19:00+05:30')`);
  const before = (await db.query<{ day_type: string; total_pay: string }>(`select day_type, total_pay from attendance order by work_date`)).rows;
  expect(before.map((r) => r.day_type)).toEqual(["saturday", "sunday"]);
  expect(Number(before[1].total_pay)).toBe(7800); // old: Sunday paid at Saturday rates

  await db.exec(upgrade);
  const after = (await db.query<{ day_type: string; total_pay: string; rate1: string }>(`select day_type, total_pay, rate1 from attendance order by work_date`)).rows;
  expect(after[0]).toMatchObject({ day_type: "saturday" });
  expect(Number(after[0].total_pay)).toBe(7800); // Saturday unchanged
  expect(after[1].day_type).toBe("weekday");
  expect(Number(after[1].total_pay)).toBe(6500); // Sunday now at regular rates
  const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'rate_periods' and column_name like 'sunday%'`)).rows;
  expect(cols).toHaveLength(0);
  const s = (await db.query(`select currency, timezone, time_format, working_days from user_settings`)).rows[0];
  expect(s).toMatchObject({ currency: "ILS", timezone: "Asia/Jerusalem", time_format: "24h", working_days: [1, 2, 3, 4, 5, 7] });
  const audit = (await db.query<{ source: string }>(`select source from audit_log where table_name = 'attendance' and action = 'update'`)).rows;
  expect(audit.map((a) => a.source)).toEqual(["recalculate"]);

  await db.exec(upgrade); // second run is harmless
  const again = (await db.query<{ total_pay: string }>(`select total_pay from attendance order by work_date`)).rows.map((r) => Number(r.total_pay));
  expect(again).toEqual([7800, 6500]);
  await db.close();
}, 60_000);
