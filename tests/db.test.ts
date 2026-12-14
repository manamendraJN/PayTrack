/**
 * Runs the real Supabase migration inside PGlite (in-memory Postgres) with a
 * minimal stub of Supabase's `auth` schema, then exercises triggers, RPCs and
 * RLS exactly as the app uses them.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeShift, type RatePeriodLike } from "../src/lib/calc";

const USER = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

const STUB = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to authenticated, anon;
create table auth.users (id uuid primary key, email text, created_at timestamptz not null default now(),
  raw_app_meta_data jsonb not null default '{}', banned_until timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to authenticated, anon;
grant select on auth.users to authenticated;
grant usage on schema public to authenticated, anon;
create publication supabase_realtime;
`;

let db: PGlite;

async function asUser<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set request.jwt.claim.sub = '${uid}'; set role authenticated;`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; reset request.jwt.claim.sub;`);
  }
}

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

const RATE_ROW = {
  basic_hours: 8,
  ot1_until_hours: 10,
  weekday_rate1: 500,
  weekday_rate2: 750,
  weekday_rate3: 1000,
  saturday_rate1: 600,
  saturday_rate2: 900,
  saturday_rate3: 1200,
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STUB);
  const dir = join(__dirname, "..", "supabase", "migrations");
  for (const f of readdirSync(dir).sort()) await db.exec(readFileSync(join(dir, f), "utf8"));
  // mimic Supabase's default privileges for the service role
  await db.exec(`grant usage on schema public to service_role; grant all on all tables in schema public to service_role;`);
  await db.exec(`insert into auth.users (id, email) values ('${USER}', 'me@example.com'), ('${OTHER}', 'x@example.com')`);
  await asUser(USER, () =>
    q(
      `insert into rate_periods (effective_from, basic_hours, ot1_until_hours, weekday_rate1, weekday_rate2, weekday_rate3,
         saturday_rate1, saturday_rate2, saturday_rate3) values ('2026-01-01', 8, 10, 500, 750, 1000, 600, 900, 1200)`,
    ),
  );
}, 60_000);

afterAll(async () => {
  await db?.close();
});

/** Insert a manual record from local Israel wall-clock times. */
async function manual(date: string, inTime: string, outTime: string | null) {
  return asUser(USER, async () => {
    const outFull = outTime === null ? null : outTime.includes(" ") ? outTime : `${date} ${outTime}`;
    const rows = await q<Record<string, unknown>>(
      `insert into attendance (work_date, check_in, check_out)
       values ($1::date, $2::timestamp at time zone 'Asia/Jerusalem', $3::timestamp at time zone 'Asia/Jerusalem')
       returning *`,
      [date, `${date} ${inTime}`, outFull],
    );
    return rows[0];
  });
}

const num = (v: unknown) => Number(v);

describe("signup bootstrap", () => {
  it("creates settings and the 4 default categories (100%)", async () => {
    const s = await q(`select timezone, currency from user_settings where user_id = $1`, [USER]);
    expect(s[0]).toMatchObject({ timezone: "Asia/Jerusalem", currency: "ILS" });
    const c = await q<{ name: string; percentage: string }>(
      `select name, percentage from categories where user_id = $1 order by sort_order`,
      [USER],
    );
    expect(c.map((r) => r.name)).toEqual(["Fixed Deposit", "Savings Account", "Health Growth", "Personal Expenses"]);
    expect(c.reduce((s, r) => s + num(r.percentage), 0)).toBe(100);
  });
});

describe("salary trigger matches the TypeScript engine", () => {
  const period: RatePeriodLike = { effective_from: "2026-01-01", ...RATE_ROW };
  const cases: [string, string, string, string][] = [
    ["exactly 8h (Mon)", "2026-11-02", "08:00", "16:00"],
    ["9h (Tue)", "2026-11-03", "08:00", "17:00"],
    ["10h (Wed)", "2026-11-04", "08:00", "18:00"],
    ["11h (Thu)", "2026-11-05", "08:00", "19:00"],
    ["13h 17m 41s (Fri)", "2026-11-06", "07:12:19", "20:30:00"],
    ["Saturday 11h", "2026-11-07", "08:00", "19:00"],
    ["Sunday 11h (regular rates)", "2026-11-08", "08:00", "19:00"],
    ["overnight across DST change (Thu 26 Mar 22:00 -> Fri 07:00)", "2026-03-26", "22:00", "2026-03-27 07:00"],
    ["partial 3h 47m", "2026-11-09", "09:13", "13:00"],
    ["overnight 23:00 -> 07:30", "2026-11-10", "23:00", "2026-11-11 07:30"],
  ];
  it.each(cases)("%s", async (_label, date, tin, tout) => {
    const row = await manual(date, tin, tout);
    const ts = computeShift(
      [period],
      date,
      row.check_in as string | Date,
      row.check_out as string | Date,
    )!;
    expect(num(row.total_seconds)).toBe(ts.totalSeconds);
    expect(num(row.normal_seconds)).toBe(ts.normalSeconds);
    expect(num(row.ot1_seconds)).toBe(ts.ot1Seconds);
    expect(num(row.ot2_seconds)).toBe(ts.ot2Seconds);
    expect(Math.round(num(row.normal_pay) * 100)).toBe(ts.normalPay);
    expect(Math.round(num(row.ot1_pay) * 100)).toBe(ts.ot1Pay);
    expect(Math.round(num(row.ot2_pay) * 100)).toBe(ts.ot2Pay);
    expect(Math.round(num(row.total_pay) * 100)).toBe(ts.totalPay);
    expect(row.is_manual).toBe(true);
  });

  it("11h weekday matches the spec breakdown exactly", async () => {
    const [r] = await q(`select normal_pay, ot1_pay, ot2_pay, total_pay, day_type from attendance where work_date = '2026-11-05'`);
    expect([num(r.normal_pay), num(r.ot1_pay), num(r.ot2_pay), num(r.total_pay)]).toEqual([4000, 1500, 1000, 6500]);
    expect(r.day_type).toBe("weekday");
  });

  it("Sunday is paid at regular rates; Saturday at Saturday rates", async () => {
    const [sun] = await q(`select day_type, rate1, total_pay from attendance where work_date = '2026-11-08'`);
    expect(sun.day_type).toBe("weekday");
    expect(num(sun.rate1)).toBe(500);
    expect(num(sun.total_pay)).toBe(6500);
    const [sat] = await q(`select day_type, rate1, total_pay from attendance where work_date = '2026-11-07'`);
    expect(sat.day_type).toBe("saturday");
    expect(num(sat.total_pay)).toBe(4800 + 1800 + 1200);
  });

  it("an overnight shift across the daylight-saving change counts real elapsed time", async () => {
    const [r] = await q(`select total_seconds from attendance where work_date = '2026-03-26'`);
    expect(num(r.total_seconds)).toBe(8 * 3600); // 22:00 -> 07:00 is 8h, not 9h, when clocks jump forward
  });
});

describe("validation", () => {
  it("rejects a shift that overlaps another one", async () => {
    await expect(manual("2026-11-02", "09:00", "10:00")).rejects.toThrow(/overlaps the shift that started on 2026-11-02 at 08:00/);
  });
  it("rejects check-out before check-in", async () => {
    await expect(manual("2026-11-12", "10:00", "09:00")).rejects.toThrow(/attendance_out_after_in/);
  });
  it("rejects shifts over 24 hours", async () => {
    await expect(manual("2026-11-13", "08:00", "2026-11-14 09:00")).rejects.toThrow(/attendance_max_24h/);
  });
  it("rejects a check-in that is not on the work date", async () => {
    await expect(
      asUser(USER, () =>
        q(`insert into attendance (work_date, check_in) values ('2026-11-15', '2026-11-16 09:00+02:00')`),
      ),
    ).rejects.toThrow(/must fall on the work date/);
  });
  it("ignores client writes to calculated fields", async () => {
    const [r] = await asUser(USER, () =>
      q(`update attendance set total_pay = 999999, note = 'x' where work_date = '2026-11-02' returning total_pay`),
    );
    expect(num(r.total_pay)).toBe(4000);
  });
});

describe("incomplete records, check-in / check-out RPCs", () => {
  it("an open record blocks a new check-in until it is completed", async () => {
    await manual("2026-11-20", "08:00", null);
    await expect(asUser(USER, () => q(`select check_in()`))).rejects.toThrow(/already checked in/);
    const [open] = await q(`select total_pay from attendance where work_date = '2026-11-20'`);
    expect(open.total_pay).toBeNull();
    // complete it manually
    const [done] = await asUser(USER, () =>
      q(
        `update attendance set check_out = '2026-11-20 17:30+02:00', edit_reason = 'forgot to check out'
         where work_date = '2026-11-20' returning total_pay, ot1_seconds`,
      ),
    );
    expect(num(done.total_pay)).toBe(4000 + 750 * 1.5);
  });

  it("check_in / check_out use server time and prevent double check-in", async () => {
    const [ci] = await asUser(USER, () => q<{ check_in: { work_date: string } }>(`select check_in() as check_in`));
    expect(ci.check_in).toBeTruthy();
    await expect(asUser(USER, () => q(`select check_in()`))).rejects.toThrow(/already checked in/);
    // move check-in back 9 hours so check-out produces a real shift
    await db.exec(`update attendance set check_in = check_in - interval '9 hours' where check_out is null`);
    // (the update above ran as owner without request context = manual)
    const [co] = await asUser(USER, () => q<{ r: Record<string, unknown> }>(`select to_jsonb(check_out()) as r`));
    expect(num(co.r.total_seconds)).toBeGreaterThanOrEqual(9 * 3600);
    await expect(asUser(USER, () => q(`select check_out()`))).rejects.toThrow(/not checked in/);
  });
});

describe("rate history", () => {
  it("adding a new rate period does not change saved records; recalculate is explicit", async () => {
    await asUser(USER, () =>
      q(
        `insert into rate_periods (effective_from, weekday_rate1, weekday_rate2, weekday_rate3, saturday_rate1, saturday_rate2, saturday_rate3)
         values ('2026-11-01', 600, 800, 1100, 700, 950, 1300)`,
      ),
    );
    const [before] = await q(`select total_pay from attendance where work_date = '2026-11-02'`);
    expect(num(before.total_pay)).toBe(4000);
    const [n] = await asUser(USER, () => q<{ n: number }>(`select recalculate_attendance('2026-11-02', '2026-11-02') as n`));
    expect(n.n).toBe(1);
    const [after] = await q(`select total_pay from attendance where work_date = '2026-11-02'`);
    expect(num(after.total_pay)).toBe(4800);
    const audit = await q(
      `select source from audit_log where table_name = 'attendance' and new_data->>'work_date' = '2026-11-02' order by id`,
    );
    expect(audit.map((a) => a.source)).toContain("recalculate");
  });
  it("a rate period used by attendance cannot be deleted", async () => {
    await expect(
      asUser(USER, () => q(`delete from rate_periods where effective_from = '2026-11-01'`)),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("allocations", () => {
  it("rejects a total above 100% but allows moving percentage atomically", async () => {
    const cats = await q<{ id: string; name: string }>(`select id, name from categories where user_id = $1 order by sort_order`, [USER]);
    await expect(
      asUser(USER, () => q(`update categories set percentage = 50 where id = $1`, [cats[0].id])),
    ).rejects.toThrow(/cannot exceed 100/);
    // move 10% from Personal Expenses to Fixed Deposit in one RPC
    await asUser(USER, () =>
      q(`select save_allocations($1::jsonb)`, [
        JSON.stringify([
          { id: cats[0].id, percentage: 30 },
          { id: cats[3].id, percentage: 30 },
        ]),
      ]),
    );
    const rows = await q<{ percentage: string }>(`select percentage from categories where user_id = $1 order by sort_order`, [USER]);
    expect(rows.map((r) => num(r.percentage))).toEqual([30, 30, 10, 30]);
  });

  it("finalizes a month into a preserved snapshot", async () => {
    const [c] = await asUser(USER, () => q<{ r: Record<string, unknown> }>(`select to_jsonb(finalize_month('2026-11-01')) as r`));
    const [sum] = await q(`select sum(total_pay) as s, count(*) as n from attendance where work_date between '2026-11-01' and '2026-11-30'`);
    expect(num(c.r.total_salary)).toBe(num(sum.s));
    expect(num(c.r.working_days)).toBe(num(sum.n));
    expect(num(c.r.allocated_total) + num(c.r.unallocated)).toBeCloseTo(num(c.r.total_salary), 2);

    // changing categories later does not change the snapshot
    await asUser(USER, () => q(`update categories set percentage = 0 where name = 'Health Growth'`));
    const allocs = await q(`select category_name, percentage from month_allocations where month = '2026-11-01' order by percentage`);
    expect(allocs.find((a) => a.category_name === "Health Growth")!.percentage).toBe("10.00");
  });

  it("a category with history cannot be deleted (disable instead)", async () => {
    await expect(
      asUser(USER, () => q(`delete from categories where name = 'Fixed Deposit'`)),
    ).rejects.toThrow(/foreign key/);
  });

  it("auto-finalizes past months only", async () => {
    await manual("2026-10-15", "08:00", "16:00");
    const [r] = await asUser(USER, () => q<{ n: number }>(`select finalize_due_months() as n`));
    expect(r.n).toBe(2); // March (DST test day) and October; November was finalized above
    const [again] = await asUser(USER, () => q<{ n: number }>(`select finalize_due_months() as n`));
    expect(again.n).toBe(0);
  });
});

describe("transactions", () => {
  it("records deposits, withdrawals and atomic transfers with correct signs", async () => {
    const cats = await q<{ id: string }>(`select id from categories where user_id = $1 order by sort_order`, [USER]);
    await asUser(USER, async () => {
      await q(`insert into transactions (txn_date, for_month, category_id, type, amount) values ('2026-12-01','2026-11-01',$1,'deposit',25000)`, [cats[1].id]);
      await q(`insert into transactions (txn_date, for_month, category_id, type, amount) values ('2026-12-02','2026-11-01',$1,'withdrawal',-3000)`, [cats[1].id]);
      await q(`select create_transfer($1, $2, 5000, '2026-12-03')`, [cats[1].id, cats[0].id]);
    });
    await expect(
      asUser(USER, () =>
        q(`insert into transactions (txn_date, for_month, category_id, type, amount) values ('2026-12-01','2026-12-01',$1,'deposit',-5)`, [cats[1].id]),
      ),
    ).rejects.toThrow(/transactions_sign/);
    const bal = await q<{ category_id: string; s: string }>(`select category_id, sum(amount) s from transactions group by 1`);
    const by = Object.fromEntries(bal.map((b) => [b.category_id, num(b.s)]));
    expect(by[cats[1].id]).toBe(25000 - 3000 - 5000);
    expect(by[cats[0].id]).toBe(5000);
  });
});

describe("row level security", () => {
  it("another user sees nothing and cannot write into someone else's category", async () => {
    const rows = await asUser(OTHER, () => q(`select * from attendance`));
    expect(rows).toHaveLength(0);
    const [cat] = await q<{ id: string }>(`select id from categories where user_id = $1 limit 1`, [USER]);
    await expect(
      asUser(OTHER, () =>
        q(`insert into transactions (txn_date, for_month, category_id, type, amount) values ('2026-12-01','2026-12-01',$1,'deposit',1)`, [cat.id]),
      ),
    ).rejects.toThrow(/row-level security/);
  });
  it("the audit log is read-only for users", async () => {
    await expect(asUser(USER, () => q(`delete from audit_log`))).rejects.toThrow(/permission denied/);
  });
});

describe("backup & restore", () => {
  it("round-trips everything into an empty account with identical snapshots", async () => {
    const [b] = await asUser(USER, () => q<{ b: Record<string, unknown[]> }>(`select export_backup() as b`));
    const backup = b.b;
    expect(backup.attendance.length).toBeGreaterThan(5);

    const RESTORED = "33333333-3333-3333-3333-333333333333";
    await db.exec(`insert into auth.users (id) values ('${RESTORED}')`);
    // restoring into a second account in the same database: give every row a
    // fresh primary key (consistently, so foreign keys still line up)
    const ids = new Map<string, string>();
    const json = JSON.stringify(backup).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      (id) => {
        if (id === USER) return id;
        if (!ids.has(id)) ids.set(id, crypto.randomUUID());
        return ids.get(id)!;
      },
    );

    const [res] = await asUser(RESTORED, () => q<{ r: Record<string, number> }>(`select restore_backup($1::jsonb) as r`, [json]));
    expect(res.r.attendance).toBe(backup.attendance.length);
    const [a] = await q(`select sum(total_pay) s from attendance where user_id = $1`, [USER]);
    const [r] = await q(`select sum(total_pay) s from attendance where user_id = $1`, [RESTORED]);
    expect(num(r.s)).toBe(num(a.s));
    // restoring twice is refused
    await expect(asUser(RESTORED, () => q(`select restore_backup($1::jsonb)`, [json]))).rejects.toThrow(/empty account/);
  });
});

async function asService<T>(fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role service_role;`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role;`);
  }
}

describe("super admin (server-side service role only)", () => {
  it("normal users cannot call any admin function or read the admin log", async () => {
    for (const sql of [
      `select * from admin_user_stats()`,
      `select admin_wipe_user_data('${USER}')`,
      `select restore_user_data('${USER}', '{}'::jsonb)`,
      `select export_user_data('${USER}')`,
      `select * from admin_log`,
    ]) {
      await expect(asUser(USER, () => q(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("lists per-account activity", async () => {
    const rows = await asService(() => q<{ user_id: string; attendance_count: string; total_salary: string }>(`select * from admin_user_stats()`));
    const me = rows.find((r) => r.user_id === USER)!;
    expect(Number(me.attendance_count)).toBeGreaterThan(5);
    expect(Number(me.total_salary)).toBeGreaterThan(0);
  });

  it("exports, wipes and restores any account with identical salary totals", async () => {
    const [{ s: before }] = await q<{ s: string }>(`select sum(total_pay) s from attendance where user_id = $1`, [USER]);
    const [exp] = await asService(() => q<{ b: unknown }>(`select export_user_data($1) as b`, [USER]));
    const [wiped] = await asService(() => q<{ r: Record<string, number> }>(`select admin_wipe_user_data($1) as r`, [USER]));
    expect(wiped.r.attendance).toBeGreaterThan(5);
    const [{ n }] = await q<{ n: string }>(`select count(*) n from attendance where user_id = $1`, [USER]);
    expect(Number(n)).toBe(0);
    const cats = await q(`select name from categories where user_id = $1`, [USER]);
    expect(cats).toHaveLength(4); // defaults re-created
    await asService(() => q(`select restore_user_data($1, $2::jsonb)`, [USER, JSON.stringify(exp.b)]));
    const [{ s: after }] = await q<{ s: string }>(`select sum(total_pay) s from attendance where user_id = $1`, [USER]);
    expect(Number(after)).toBe(Number(before));
  });

  it("the admin log is writable by the server", async () => {
    await asService(() => q(`insert into admin_log (action, target_id) values ('test', $1)`, [USER]));
    const rows = await asService(() => q(`select action from admin_log`));
    expect(rows).toHaveLength(1);
  });
});

describe("nightly backup job query", () => {
  it("produces one valid full-backup JSON document covering every account", async () => {
    const wf = readFileSync(join(__dirname, "..", ".github", "workflows", "backup.yml"), "utf8");
    const sql = wf.match(/-c "\s*(select jsonb_build_object\([\s\S]*?from auth\.users u)"/)![1];
    const [row] = await q<{ t: string }>(sql.replace(/::text\s*from/, "::text as t from"));
    expect(row.t).toContain('"format": "paytrack-full-backup"'); // what the workflow greps for
    const doc = JSON.parse(row.t);
    const [{ n }] = await q<{ n: string }>(`select count(*) n from auth.users`);
    expect(doc.accounts).toHaveLength(Number(n));
    const mine = doc.accounts.find((a: { id: string }) => a.id === USER);
    expect(mine.backup.format).toBe("paytrack-backup");
    expect(mine.backup.attendance.length).toBeGreaterThan(5);
  });
});

describe("shifts are not tied to calendar days", () => {
  it("two shifts can start on the same date, each calculated on its own hours", async () => {
    const a = await manual("2026-09-07", "00:30", "06:30"); // 6h
    const b = await manual("2026-09-07", "18:00", "2026-09-08 02:00"); // 8h, ends next morning
    expect(num(a.total_pay)).toBe(6 * 500);
    expect(num(b.total_pay)).toBe(8 * 500); // no overtime: 14h that date, but no shift is over 8h
    const c = await manual("2026-09-08", "18:00", "2026-09-09 03:00"); // next evening after finishing that morning
    expect(num(c.total_seconds)).toBe(9 * 3600);
  });

  it("a new shift can start exactly when the previous one ends", async () => {
    const r = await manual("2026-09-07", "06:30", "07:00");
    expect(num(r.total_seconds)).toBe(1800);
  });

  it("a new shift can only start after the previous one has finished", async () => {
    await expect(manual("2026-09-07", "05:00", "09:00")).rejects.toThrow(/overlaps the shift that started on 2026-09-07 at 00:30/);
    await expect(manual("2026-09-07", "23:00", "2026-09-08 01:00")).rejects.toThrow(/overlaps the shift that started on 2026-09-07 at 18:00/);
    // editing a shift into another one is refused too
    await expect(
      asUser(USER, () => q(`update attendance set check_in = '2026-09-07 06:00+03:00' where work_date = '2026-09-07' and check_in > '2026-09-07 12:00+03:00'`)),
    ).rejects.toThrow(/overlaps/);
  });

  it("an open shift blocks the next 24 hours until it is checked out", async () => {
    const open = await manual("2026-09-10", "10:00", null);
    await expect(manual("2026-09-10", "12:00", "13:00")).rejects.toThrow(/overlaps/);
    await expect(asUser(USER, () => q(`select check_in()`))).rejects.toThrow(/already checked in/);
    await asUser(USER, () => q(`update attendance set check_out = '2026-09-10 14:00+03:00' where id = $1`, [open.id]));
    expect(num((await manual("2026-09-10", "14:00", "15:00")).total_seconds)).toBe(3600);
  });

  it("check_in works again after checking out on the same date", async () => {
    const [ci] = await asUser(USER, () => q<{ r: { id: string } }>(`select to_jsonb(check_in()) as r`));
    expect(ci.r.id).toBeTruthy();
    await db.exec(`delete from attendance where id = '${ci.r.id}'`);
  });
});

describe("super admin: open another account", () => {
  /** Run as `uid` with the app's "open account" header set to `actAs`. */
  async function actingAs<T>(uid: string, actAs: string, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set request.headers = '${JSON.stringify({ "x-act-as": actAs })}'`);
    try {
      return await asUser(uid, fn);
    } finally {
      await db.exec(`reset request.headers`);
    }
  }
  const setRole = (uid: string, role: string | null) =>
    q(`update auth.users set raw_app_meta_data = $2::jsonb where id = $1`, [uid, JSON.stringify(role ? { role } : {})]);

  it("a normal user can't open someone else's account", async () => {
    await expect(actingAs(OTHER, USER, () => q(`select count(*) from attendance`))).rejects.toThrow(/Only a super admin/);
  });

  it("a super admin sees and edits the opened account's data, and the audit log names the admin", async () => {
    await setRole(OTHER, "super_admin");
    const [{ n: own }] = await asUser(OTHER, () => q<{ n: string }>(`select count(*) n from attendance`));
    expect(Number(own)).toBe(0); // without the header: only their own data
    const [{ n }] = await actingAs(OTHER, USER, () => q<{ n: string }>(`select count(*) n from attendance`));
    expect(Number(n)).toBeGreaterThan(5);

    // edit, add and delete in the opened account
    const [ed] = await actingAs(OTHER, USER, () =>
      q<{ id: string; user_id: string }>(`update attendance set note = 'fixed by admin' where work_date = '2026-11-03' returning id, user_id`),
    );
    expect(ed.user_id).toBe(USER);
    const [added] = await actingAs(OTHER, USER, () =>
      q<{ id: string; user_id: string; total_pay: string }>(
        `insert into attendance (work_date, check_in, check_out) values ('2026-08-03', '2026-08-03 08:00+03:00', '2026-08-03 16:00+03:00') returning id, user_id, total_pay`,
      ),
    );
    expect(added.user_id).toBe(USER); // belongs to the opened account
    expect(Number(added.total_pay)).toBe(4000); // calculated with that account's rates
    await actingAs(OTHER, USER, () => q(`delete from attendance where id = $1`, [added.id]));
    const audit = await q<{ action: string; user_id: string; changed_by: string }>(
      `select action, user_id, changed_by from audit_log where record_id in ($1, $2) and changed_by = $3 order by id`,
      [ed.id, added.id, OTHER],
    );
    expect(audit.map((a) => a.action)).toEqual(["update", "insert", "delete"]);
    expect(audit.every((a) => a.user_id === USER && a.changed_by === OTHER)).toBe(true);

    // RPCs work on the opened account too
    const [r] = await actingAs(OTHER, USER, () => q<{ n: number }>(`select recalculate_attendance('2026-11-03', '2026-11-03') as n`));
    expect(r.n).toBe(1);
  });

  it("removing the role or blocking the admin takes effect immediately", async () => {
    await q(`update auth.users set banned_until = now() + interval '1 day' where id = $1`, [OTHER]);
    await expect(actingAs(OTHER, USER, () => q(`select count(*) from attendance`))).rejects.toThrow(/Only a super admin/);
    await q(`update auth.users set banned_until = null where id = $1`, [OTHER]);
    await setRole(OTHER, null);
    await expect(actingAs(OTHER, USER, () => q(`select count(*) from attendance`))).rejects.toThrow(/Only a super admin/);
  });

  it("the migration leaves nothing that still means 'the signed-in user'", async () => {
    const fns = await q(
      `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and prosrc like '%auth.uid()%' and proname not in ('acting_uid', 'is_super_admin')`,
    );
    expect(fns).toEqual([]);
    const pols = await q(`select policyname from pg_policies where schemaname = 'public' and (qual like '%auth.uid()%' or with_check like '%auth.uid()%')`);
    expect(pols).toEqual([]);
  });
});
