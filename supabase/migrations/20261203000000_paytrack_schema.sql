-- =============================================================================
-- PayTrack — Personal Salary, Attendance & Financial Management
-- Schema v1 (Supabase / PostgreSQL 15+)
--
-- Design principles
--  * Every row belongs to one auth user (user_id) and is protected by RLS.
--  * Salary for a day is calculated INSIDE the database (trigger) at check-out /
--    edit time and stored as an immutable snapshot (rates, tier hours, amounts).
--    Changing hourly rates later never silently changes past records; an
--    explicit "recalculate" action is required (and is audited).
--  * Month-end allocations are stored as snapshots (month_closings +
--    month_allocations) so historic percentages/amounts are preserved.
--  * Planned allocations (month_allocations) are kept separate from real money
--    movements (transactions).
--  * Important tables write to an append-only audit_log.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Source of the current change (check_in / check_out / recalculate / finalize /
-- restore). Unset means a manual edit made by the user.
create or replace function public.change_source()
returns text language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('paytrack.source', true), ''), 'manual')
$$;

-- ---------------------------------------------------------------------------
-- User settings
-- ---------------------------------------------------------------------------
create table public.user_settings (
  user_id       uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  display_name  text check (display_name is null or char_length(display_name) <= 80),
  currency      text not null default 'ILS' check (char_length(currency) between 1 and 8),
  timezone      text not null default 'Asia/Jerusalem',
  time_format   text not null default '24h' check (time_format in ('12h', '24h')),
  -- ISO day numbers considered normal working days (1 = Monday … 7 = Sunday);
  -- default Sunday – Friday (Israeli working week)
  working_days  smallint[] not null default '{1,2,3,4,5,7}',
  theme         text not null default 'system' check (theme in ('system', 'light', 'dark')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint working_days_valid check (working_days <@ array[1,2,3,4,5,6,7]::smallint[])
);

create or replace function public.validate_settings()
returns trigger language plpgsql set search_path = public as $$
begin
  -- raises "time zone ... not recognized" for invalid names
  perform now() at time zone new.timezone;
  new.currency := upper(trim(new.currency));
  return new;
end $$;

create trigger user_settings_validate before insert or update on public.user_settings
  for each row execute function public.validate_settings();
create trigger user_settings_touch before update on public.user_settings
  for each row execute function public.touch_updated_at();

create or replace function public.user_tz(p_user uuid)
returns text language sql stable set search_path = public as $$
  select coalesce((select timezone from public.user_settings where user_id = p_user), 'Asia/Jerusalem')
$$;

-- ---------------------------------------------------------------------------
-- Hourly rate periods (effective-dated, history preserving)
-- Saturday has its own rates; every other day (Sunday – Friday) uses the
-- regular rates.
-- ---------------------------------------------------------------------------
create table public.rate_periods (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  effective_from   date not null,
  basic_hours      numeric(4,2) not null default 8  check (basic_hours > 0 and basic_hours <= 24),
  ot1_until_hours  numeric(4,2) not null default 10 check (ot1_until_hours <= 24),
  weekday_rate1    numeric(12,2) not null check (weekday_rate1 >= 0),
  weekday_rate2    numeric(12,2) not null check (weekday_rate2 >= 0),
  weekday_rate3    numeric(12,2) not null check (weekday_rate3 >= 0),
  saturday_rate1   numeric(12,2) not null check (saturday_rate1 >= 0),
  saturday_rate2   numeric(12,2) not null check (saturday_rate2 >= 0),
  saturday_rate3   numeric(12,2) not null check (saturday_rate3 >= 0),
  note             text check (note is null or char_length(note) <= 300),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint rate_periods_unique_start unique (user_id, effective_from),
  constraint rate_periods_ot_order check (ot1_until_hours >= basic_hours)
);
create trigger rate_periods_touch before update on public.rate_periods
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Attendance (one record per work date; salary snapshot stored on the row)
-- ---------------------------------------------------------------------------
create table public.attendance (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  work_date        date not null,
  check_in         timestamptz not null,
  check_out        timestamptz,
  is_manual        boolean not null default false,
  note             text check (note is null or char_length(note) <= 500),
  edit_reason      text check (edit_reason is null or char_length(edit_reason) <= 300),
  -- ---- calculation snapshot (written only by the trigger) ----
  rate_period_id   uuid references public.rate_periods(id) on delete restrict,
  day_type         text check (day_type in ('weekday', 'saturday')),
  rate1            numeric(12,2),
  rate2            numeric(12,2),
  rate3            numeric(12,2),
  basic_hours      numeric(4,2),
  ot1_until_hours  numeric(4,2),
  total_seconds    integer,
  normal_seconds   integer,
  ot1_seconds      integer,
  ot2_seconds      integer,
  normal_pay       numeric(12,2),
  ot1_pay          numeric(12,2),
  ot2_pay          numeric(12,2),
  total_pay        numeric(12,2),
  calculated_at    timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint attendance_one_per_day unique (user_id, work_date),
  constraint attendance_out_after_in check (check_out is null or check_out > check_in),
  constraint attendance_max_24h check (check_out is null or check_out - check_in <= interval '24 hours')
);
-- At most one open (not checked-out) record per user
create unique index attendance_one_open on public.attendance (user_id) where check_out is null;
create index attendance_user_date on public.attendance (user_id, work_date desc);

create or replace function public.attendance_compute()
returns trigger language plpgsql set search_path = public as $$
declare
  v_tz        text;
  v_rp        public.rate_periods%rowtype;
  v_dow       int;
  v_secs      int;
  v_basic_s   int;
  v_ot1_s     int;
  v_r1        numeric; v_r2 numeric; v_r3 numeric;
  v_src       text := public.change_source();
  v_recalc    boolean;
begin
  if new.user_id is null then
    new.user_id := auth.uid();
  end if;

  v_tz := public.user_tz(new.user_id);
  if (new.check_in at time zone v_tz)::date <> new.work_date then
    raise exception 'The check-in time must fall on the work date (%).', new.work_date
      using errcode = '22023';
  end if;
  if new.check_out is not null and new.check_out > now() + interval '5 minutes' then
    raise exception 'Check-out time cannot be in the future.' using errcode = '22023';
  end if;
  if new.check_in > now() + interval '5 minutes' then
    raise exception 'Check-in time cannot be in the future.' using errcode = '22023';
  end if;

  -- Anything not done through check_in/check_out/recalculate/restore is a manual edit
  if v_src = 'manual' then
    if tg_op = 'INSERT'
       or new.check_in is distinct from old.check_in
       or new.check_out is distinct from old.check_out
       or new.work_date is distinct from old.work_date then
      new.is_manual := true;
    end if;
  end if;

  -- Restores keep the exact snapshot from the backup
  if v_src = 'restore' then
    return new;
  end if;

  v_recalc := tg_op = 'INSERT'
    or new.check_in  is distinct from old.check_in
    or new.check_out is distinct from old.check_out
    or new.work_date is distinct from old.work_date
    or new.rate_period_id is null;

  if not v_recalc then
    -- Snapshot fields are owned by the database: ignore client writes to them
    new.rate_period_id  := old.rate_period_id;
    new.day_type        := old.day_type;
    new.rate1 := old.rate1; new.rate2 := old.rate2; new.rate3 := old.rate3;
    new.basic_hours     := old.basic_hours;
    new.ot1_until_hours := old.ot1_until_hours;
    new.total_seconds   := old.total_seconds;
    new.normal_seconds  := old.normal_seconds;
    new.ot1_seconds     := old.ot1_seconds;
    new.ot2_seconds     := old.ot2_seconds;
    new.normal_pay := old.normal_pay; new.ot1_pay := old.ot1_pay;
    new.ot2_pay    := old.ot2_pay;    new.total_pay := old.total_pay;
    new.calculated_at   := old.calculated_at;
    return new;
  end if;

  if new.check_out is null then
    new.rate_period_id := null; new.day_type := null;
    new.rate1 := null; new.rate2 := null; new.rate3 := null;
    new.basic_hours := null; new.ot1_until_hours := null;
    new.total_seconds := null; new.normal_seconds := null;
    new.ot1_seconds := null; new.ot2_seconds := null;
    new.normal_pay := null; new.ot1_pay := null; new.ot2_pay := null; new.total_pay := null;
    new.calculated_at := null;
    return new;
  end if;

  select * into v_rp
  from public.rate_periods
  where user_id = new.user_id and effective_from <= new.work_date
  order by effective_from desc
  limit 1;

  if not found then
    raise exception 'No hourly rates are configured for %. Add rates in Settings first.', new.work_date
      using errcode = 'P0002';
  end if;

  -- Saturday has special rates; Sunday – Friday are regular working days
  v_dow := extract(isodow from new.work_date)::int;
  if v_dow = 6 then
    new.day_type := 'saturday';
    v_r1 := v_rp.saturday_rate1; v_r2 := v_rp.saturday_rate2; v_r3 := v_rp.saturday_rate3;
  else
    new.day_type := 'weekday';
    v_r1 := v_rp.weekday_rate1; v_r2 := v_rp.weekday_rate2; v_r3 := v_rp.weekday_rate3;
  end if;

  -- Exact seconds worked (fractional seconds are dropped)
  v_secs    := floor(extract(epoch from (new.check_out - new.check_in)))::int;
  v_basic_s := round(v_rp.basic_hours * 3600)::int;
  v_ot1_s   := round(v_rp.ot1_until_hours * 3600)::int;

  new.rate_period_id  := v_rp.id;
  new.rate1 := v_r1; new.rate2 := v_r2; new.rate3 := v_r3;
  new.basic_hours     := v_rp.basic_hours;
  new.ot1_until_hours := v_rp.ot1_until_hours;
  new.total_seconds   := v_secs;
  new.normal_seconds  := least(v_secs, v_basic_s);
  new.ot1_seconds     := greatest(least(v_secs, v_ot1_s) - v_basic_s, 0);
  new.ot2_seconds     := greatest(v_secs - v_ot1_s, 0);
  -- Each tier is rounded to cents (half away from zero); the day total is the sum
  new.normal_pay := round(v_r1 * new.normal_seconds / 3600.0, 2);
  new.ot1_pay    := round(v_r2 * new.ot1_seconds    / 3600.0, 2);
  new.ot2_pay    := round(v_r3 * new.ot2_seconds    / 3600.0, 2);
  new.total_pay  := new.normal_pay + new.ot1_pay + new.ot2_pay;
  new.calculated_at := now();
  return new;
end $$;

create trigger attendance_compute before insert or update on public.attendance
  for each row execute function public.attendance_compute();
create trigger attendance_touch before update on public.attendance
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Financial categories
-- ---------------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (char_length(trim(name)) between 1 and 60),
  percentage  numeric(5,2) not null default 0 check (percentage >= 0 and percentage <= 100),
  color       text not null default '#257de0' check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_savings  boolean not null default true,
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index categories_unique_name on public.categories (user_id, lower(trim(name)));
create trigger categories_touch before update on public.categories
  for each row execute function public.touch_updated_at();

-- Active allocation percentages may never exceed 100% (checked at commit so a
-- multi-row save can move percentage between categories).
-- security definer: the check also runs at COMMIT of Supabase Auth's signup
-- transaction (role supabase_auth_admin), which can't read public tables.
create or replace function public.check_allocation_total()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_user  uuid := coalesce(new.user_id, old.user_id);
  v_total numeric;
begin
  select coalesce(sum(percentage), 0) into v_total
  from public.categories where user_id = v_user and is_active;
  if v_total > 100 then
    raise exception using
      message = format('Total allocation would be %s%%. It cannot exceed 100%%.', v_total),
      errcode = '23514';
  end if;
  return null;
end $$;

create constraint trigger categories_allocation_total
  after insert or update on public.categories
  deferrable initially deferred
  for each row execute function public.check_allocation_total();

-- ---------------------------------------------------------------------------
-- Month closings (salary + allocation snapshot per month)
-- ---------------------------------------------------------------------------
create table public.month_closings (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month            date not null check (extract(day from month) = 1),
  working_days     int not null,
  total_seconds    bigint not null,
  normal_seconds   bigint not null,
  ot1_seconds      bigint not null,
  ot2_seconds      bigint not null,
  normal_pay       numeric(14,2) not null,
  ot1_pay          numeric(14,2) not null,
  ot2_pay          numeric(14,2) not null,
  total_salary     numeric(14,2) not null,
  allocated_total  numeric(14,2) not null,
  unallocated      numeric(14,2) not null,
  auto_finalized   boolean not null default false,
  finalized_at     timestamptz not null default now(),
  constraint month_closings_unique unique (user_id, month)
);

create table public.month_allocations (
  id             uuid primary key default gen_random_uuid(),
  closing_id     uuid not null references public.month_closings(id) on delete cascade,
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month          date not null,
  category_id    uuid not null references public.categories(id) on delete restrict,
  category_name  text not null,
  color          text not null,
  is_savings     boolean not null,
  percentage     numeric(5,2) not null,
  amount         numeric(14,2) not null,
  constraint month_allocations_unique unique (closing_id, category_id)
);
create index month_allocations_user_month on public.month_allocations (user_id, month);

-- ---------------------------------------------------------------------------
-- Financial transactions (actual money movements)
-- ---------------------------------------------------------------------------
create table public.transactions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  txn_date        date not null,
  -- the salary month this movement belongs to (for planned-vs-actual)
  for_month       date not null check (extract(day from for_month) = 1),
  category_id     uuid not null references public.categories(id) on delete restrict,
  type            text not null check (type in ('deposit', 'withdrawal', 'adjustment', 'transfer_in', 'transfer_out')),
  -- signed: deposits/transfer_in > 0, withdrawals/transfer_out < 0, adjustments either way
  amount          numeric(14,2) not null check (amount <> 0),
  note            text check (note is null or char_length(note) <= 500),
  transfer_group  uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint transactions_sign check (
    (type in ('deposit', 'transfer_in') and amount > 0) or
    (type in ('withdrawal', 'transfer_out') and amount < 0) or
    (type = 'adjustment'))
);
create index transactions_user_date on public.transactions (user_id, txn_date desc);
create index transactions_user_month on public.transactions (user_id, for_month);
create trigger transactions_touch before update on public.transactions
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Audit log (append-only from the client's point of view)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  table_name  text not null,
  record_id   uuid,
  action      text not null,
  source      text not null,
  reason      text,
  old_data    jsonb,
  new_data    jsonb,
  changed_at  timestamptz not null default now()
);
create index audit_log_lookup on public.audit_log (user_id, table_name, record_id, changed_at desc);

create or replace function public.audit_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_row  jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  -- rows removed by an account deletion cascade have no owner left to audit for
  if not exists (select 1 from auth.users where id = (v_row ->> 'user_id')::uuid) then
    return null;
  end if;
  insert into public.audit_log (user_id, table_name, record_id, action, source, reason, old_data, new_data)
  values (
    (v_row ->> 'user_id')::uuid,
    tg_table_name,
    (v_row ->> 'id')::uuid,
    lower(tg_op),
    public.change_source(),
    v_row ->> 'edit_reason',
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return null;
end $$;

create trigger audit_attendance   after insert or update or delete on public.attendance
  for each row execute function public.audit_trigger();
create trigger audit_rate_periods after insert or update or delete on public.rate_periods
  for each row execute function public.audit_trigger();
create trigger audit_categories   after insert or update or delete on public.categories
  for each row execute function public.audit_trigger();
create trigger audit_transactions after insert or update or delete on public.transactions
  for each row execute function public.audit_trigger();
create trigger audit_closings     after insert or update or delete on public.month_closings
  for each row execute function public.audit_trigger();
create trigger audit_settings     after update on public.user_settings
  for each row execute function public.audit_trigger();

-- ---------------------------------------------------------------------------
-- RPC: check in / check out (server time, server-side validation)
-- ---------------------------------------------------------------------------
create or replace function public.check_in(p_note text default null)
returns public.attendance language plpgsql security invoker set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_tz   text;
  v_date date;
  v_open public.attendance%rowtype;
  v_row  public.attendance%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  v_tz   := public.user_tz(v_uid);
  v_date := (now() at time zone v_tz)::date;

  select * into v_open from public.attendance
  where user_id = v_uid and check_out is null limit 1;
  if found then
    if v_open.work_date = v_date then
      raise exception 'You are already checked in.' using errcode = 'P0001';
    end if;
    raise exception 'Your attendance on % has no check-out time. Complete it before checking in.',
      v_open.work_date using errcode = 'P0001';
  end if;

  if exists (select 1 from public.attendance where user_id = v_uid and work_date = v_date) then
    raise exception 'Today''s attendance is already completed. Edit it from the Attendance page if needed.'
      using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.rate_periods where user_id = v_uid and effective_from <= v_date) then
    raise exception 'Set your hourly rates in Settings before checking in.' using errcode = 'P0002';
  end if;

  perform set_config('paytrack.source', 'check_in', true);
  insert into public.attendance (user_id, work_date, check_in, note)
  values (v_uid, v_date, now(), nullif(trim(p_note), ''))
  returning * into v_row;
  perform set_config('paytrack.source', '', true);
  return v_row;
end $$;

create or replace function public.check_out()
returns public.attendance language plpgsql security invoker set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_open public.attendance%rowtype;
  v_row  public.attendance%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;

  select * into v_open from public.attendance
  where user_id = v_uid and check_out is null
  for update;
  if not found then
    raise exception 'You are not checked in.' using errcode = 'P0001';
  end if;
  if now() - v_open.check_in > interval '24 hours' then
    raise exception 'Your check-in on % is more than 24 hours old. Enter the check-out time manually on the Attendance page.',
      v_open.work_date using errcode = 'P0001';
  end if;

  perform set_config('paytrack.source', 'check_out', true);
  update public.attendance set check_out = now()
  where id = v_open.id
  returning * into v_row;
  perform set_config('paytrack.source', '', true);
  return v_row;
end $$;

-- Explicitly re-apply the rates effective on each date (audited as "recalculate")
create or replace function public.recalculate_attendance(p_from date, p_to date)
returns int language plpgsql security invoker set search_path = public as $$
declare v_count int;
begin
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Invalid date range.' using errcode = '22023';
  end if;
  perform set_config('paytrack.source', 'recalculate', true);
  update public.attendance set rate_period_id = null
  where user_id = auth.uid() and work_date between p_from and p_to and check_out is not null;
  get diagnostics v_count = row_count;
  perform set_config('paytrack.source', '', true);
  return v_count;
end $$;

-- ---------------------------------------------------------------------------
-- RPC: allocation percentages (atomic multi-row save)
--   p_items: [{ "id": uuid, "percentage": number, "is_active": bool }]
-- ---------------------------------------------------------------------------
create or replace function public.save_allocations(p_items jsonb)
returns void language plpgsql security invoker set search_path = public as $$
declare v_item jsonb;
begin
  for v_item in select * from jsonb_array_elements(p_items) loop
    update public.categories
       set percentage = (v_item ->> 'percentage')::numeric,
           is_active  = coalesce((v_item ->> 'is_active')::boolean, is_active)
     where id = (v_item ->> 'id')::uuid and user_id = auth.uid();
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- RPC: finalize a month (salary snapshot + allocation snapshot)
-- ---------------------------------------------------------------------------
create or replace function public.finalize_month(p_month date, p_replace boolean default false, p_auto boolean default false)
returns public.month_closings language plpgsql security invoker set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_month   date := date_trunc('month', p_month)::date;
  v_end     date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_today   date;
  v_closing public.month_closings%rowtype;
  v_open    date;
  v_alloc   numeric;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  v_today := (now() at time zone public.user_tz(v_uid))::date;
  if v_month > date_trunc('month', v_today)::date then
    raise exception 'A future month cannot be finalized.' using errcode = '22023';
  end if;

  select * into v_closing from public.month_closings where user_id = v_uid and month = v_month;
  if found and not p_replace then
    return v_closing;
  end if;

  select work_date into v_open from public.attendance
  where user_id = v_uid and work_date between v_month and v_end and check_out is null limit 1;
  if found then
    raise exception 'Attendance on % has no check-out time. Complete it before finalizing the month.', v_open
      using errcode = 'P0001';
  end if;

  perform set_config('paytrack.source', case when p_auto then 'auto_finalize' else 'finalize' end, true);
  delete from public.month_closings where user_id = v_uid and month = v_month;

  insert into public.month_closings (
    user_id, month, working_days, total_seconds, normal_seconds, ot1_seconds, ot2_seconds,
    normal_pay, ot1_pay, ot2_pay, total_salary, allocated_total, unallocated, auto_finalized)
  select v_uid, v_month,
         count(*),
         coalesce(sum(total_seconds), 0), coalesce(sum(normal_seconds), 0),
         coalesce(sum(ot1_seconds), 0),   coalesce(sum(ot2_seconds), 0),
         coalesce(sum(normal_pay), 0), coalesce(sum(ot1_pay), 0), coalesce(sum(ot2_pay), 0),
         coalesce(sum(total_pay), 0), 0, 0, p_auto
  from public.attendance
  where user_id = v_uid and work_date between v_month and v_end and check_out is not null
  returning * into v_closing;

  insert into public.month_allocations (closing_id, user_id, month, category_id, category_name, color, is_savings, percentage, amount)
  select v_closing.id, v_uid, v_month, c.id, c.name, c.color, c.is_savings, c.percentage,
         round(v_closing.total_salary * c.percentage / 100.0, 2)
  from public.categories c
  where c.user_id = v_uid and c.is_active and c.percentage > 0;

  select coalesce(sum(amount), 0) into v_alloc from public.month_allocations where closing_id = v_closing.id;

  update public.month_closings
     set allocated_total = v_alloc,
         unallocated     = total_salary - v_alloc
   where id = v_closing.id
  returning * into v_closing;

  perform set_config('paytrack.source', '', true);
  return v_closing;
end $$;

-- Finalize every past month that has completed attendance but no snapshot yet.
create or replace function public.finalize_due_months()
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_today date;
  v_m     date;
  v_n     int := 0;
begin
  if v_uid is null then return 0; end if;
  v_today := (now() at time zone public.user_tz(v_uid))::date;
  for v_m in
    select distinct date_trunc('month', a.work_date)::date
    from public.attendance a
    where a.user_id = v_uid
      and a.work_date < date_trunc('month', v_today)::date
      and not exists (select 1 from public.month_closings mc
                      where mc.user_id = v_uid and mc.month = date_trunc('month', a.work_date)::date)
      and not exists (select 1 from public.attendance o
                      where o.user_id = v_uid and o.check_out is null
                        and date_trunc('month', o.work_date) = date_trunc('month', a.work_date))
    order by 1
  loop
    perform public.finalize_month(v_m, false, true);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- RPC: transfer between categories (two linked rows, atomic)
-- ---------------------------------------------------------------------------
create or replace function public.create_transfer(
  p_from uuid, p_to uuid, p_amount numeric, p_date date, p_for_month date default null, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_group uuid := gen_random_uuid();
  v_month date := date_trunc('month', coalesce(p_for_month, p_date))::date;
begin
  if p_from = p_to then
    raise exception 'Choose two different categories.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Transfer amount must be greater than zero.' using errcode = '22023';
  end if;
  insert into public.transactions (txn_date, for_month, category_id, type, amount, note, transfer_group)
  values (p_date, v_month, p_from, 'transfer_out', -round(p_amount, 2), p_note, v_group),
         (p_date, v_month, p_to,   'transfer_in',   round(p_amount, 2), p_note, v_group);
  return v_group;
end $$;

-- ---------------------------------------------------------------------------
-- Backup / restore (portable JSON, same format for app download & nightly job)
-- ---------------------------------------------------------------------------
create or replace function public.export_user_data(p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'format', 'paytrack-backup',
    'version', 1,
    'exported_at', now(),
    'settings',          (select to_jsonb(s) from public.user_settings s where s.user_id = p_user),
    'rate_periods',      coalesce((select jsonb_agg(to_jsonb(r) order by r.effective_from) from public.rate_periods r where r.user_id = p_user), '[]'),
    'categories',        coalesce((select jsonb_agg(to_jsonb(c) order by c.sort_order) from public.categories c where c.user_id = p_user), '[]'),
    'attendance',        coalesce((select jsonb_agg(to_jsonb(a) order by a.work_date) from public.attendance a where a.user_id = p_user), '[]'),
    'month_closings',    coalesce((select jsonb_agg(to_jsonb(m) order by m.month) from public.month_closings m where m.user_id = p_user), '[]'),
    'month_allocations', coalesce((select jsonb_agg(to_jsonb(m) order by m.month) from public.month_allocations m where m.user_id = p_user), '[]'),
    'transactions',      coalesce((select jsonb_agg(to_jsonb(t) order by t.txn_date) from public.transactions t where t.user_id = p_user), '[]')
  )
$$;

create or replace function public.export_backup()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  return public.export_user_data(auth.uid());
end $$;

-- Restores a backup into the signed-in account. Only allowed while the account
-- holds no attendance or transactions, so nothing can be overwritten.
create or replace function public.restore_backup(p_backup jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_ins jsonb := jsonb_build_object('user_id', auth.uid());
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  if p_backup ->> 'format' is distinct from 'paytrack-backup' then
    raise exception 'This file is not a PayTrack backup.' using errcode = '22023';
  end if;
  if exists (select 1 from public.attendance where user_id = v_uid)
     or exists (select 1 from public.transactions where user_id = v_uid)
     or exists (select 1 from public.month_closings where user_id = v_uid) then
    raise exception 'Restore is only possible into an empty account (no attendance, closings or transactions).'
      using errcode = 'P0001';
  end if;

  perform set_config('paytrack.source', 'restore', true);

  delete from public.categories where user_id = v_uid;
  delete from public.rate_periods where user_id = v_uid;

  if p_backup -> 'settings' is not null and jsonb_typeof(p_backup -> 'settings') = 'object' then
    update public.user_settings s set
      display_name = r.display_name, currency = r.currency, timezone = r.timezone,
      time_format = r.time_format, working_days = r.working_days, theme = r.theme
    from jsonb_populate_record(null::public.user_settings, p_backup -> 'settings') r
    where s.user_id = v_uid;
  end if;

  insert into public.rate_periods
  select (jsonb_populate_record(null::public.rate_periods, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'rate_periods', '[]')) e;

  insert into public.categories
  select (jsonb_populate_record(null::public.categories, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'categories', '[]')) e;

  insert into public.attendance
  select (jsonb_populate_record(null::public.attendance, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'attendance', '[]')) e;

  insert into public.month_closings
  select (jsonb_populate_record(null::public.month_closings, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'month_closings', '[]')) e;

  insert into public.month_allocations
  select (jsonb_populate_record(null::public.month_allocations, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'month_allocations', '[]')) e;

  insert into public.transactions
  select (jsonb_populate_record(null::public.transactions, e || v_ins)).*
  from jsonb_array_elements(coalesce(p_backup -> 'transactions', '[]')) e;

  perform set_config('paytrack.source', '', true);

  return jsonb_build_object(
    'rate_periods',   jsonb_array_length(coalesce(p_backup -> 'rate_periods', '[]')),
    'categories',     jsonb_array_length(coalesce(p_backup -> 'categories', '[]')),
    'attendance',     jsonb_array_length(coalesce(p_backup -> 'attendance', '[]')),
    'month_closings', jsonb_array_length(coalesce(p_backup -> 'month_closings', '[]')),
    'transactions',   jsonb_array_length(coalesce(p_backup -> 'transactions', '[]')));
end $$;

-- ---------------------------------------------------------------------------
-- New user bootstrap: settings + default categories
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  insert into public.categories (user_id, name, percentage, color, is_savings, sort_order) values
    (new.id, 'Fixed Deposit',     20, '#257de0', true,  1),
    (new.id, 'Savings Account',   30, '#00b894', true,  2),
    (new.id, 'Health Growth',     10, '#f47230', true,  3),
    (new.id, 'Personal Expenses', 40, '#6a4ce2', false, 4);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.user_settings     enable row level security;
alter table public.rate_periods      enable row level security;
alter table public.attendance        enable row level security;
alter table public.categories        enable row level security;
alter table public.month_closings    enable row level security;
alter table public.month_allocations enable row level security;
alter table public.transactions      enable row level security;
alter table public.audit_log         enable row level security;

create policy "own settings" on public.user_settings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rate periods" on public.rate_periods for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own attendance" on public.attendance for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own categories" on public.categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own closings" on public.month_closings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own allocations" on public.month_allocations for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.categories c where c.id = category_id and c.user_id = (select auth.uid())));
create policy "own transactions" on public.transactions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.categories c where c.id = category_id and c.user_id = (select auth.uid())));
-- audit log: read-only for the owner; rows are written by the security-definer trigger
create policy "read own audit" on public.audit_log for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Privileges: nothing for anonymous visitors
-- ---------------------------------------------------------------------------
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
grant select, insert, update, delete on
  public.user_settings, public.rate_periods, public.attendance, public.categories,
  public.month_closings, public.month_allocations, public.transactions
  to authenticated;
grant select on public.audit_log to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;

grant execute on function
  public.check_in(text), public.check_out(), public.recalculate_attendance(date, date),
  public.save_allocations(jsonb), public.finalize_month(date, boolean, boolean),
  public.finalize_due_months(), public.create_transfer(uuid, uuid, numeric, date, date, text),
  public.export_backup(), public.restore_backup(jsonb),
  public.change_source(), public.user_tz(uuid)
  to authenticated;
-- trigger helpers are executed by the database, not called directly
grant execute on function
  public.touch_updated_at(), public.validate_settings(), public.attendance_compute(),
  public.check_allocation_total(), public.audit_trigger()
  to authenticated;
-- export_user_data(uuid) is intentionally NOT granted: it is only used by the
-- nightly backup job (database owner) and through export_backup().

-- ---------------------------------------------------------------------------
-- Realtime: push changes to every open device
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.attendance, public.rate_periods, public.categories,
  public.month_closings, public.transactions, public.user_settings;
