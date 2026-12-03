-- =============================================================================
-- PayTrack update: Israel defaults + Saturday-only special rates
--
-- For databases created with the first version of the setup file:
--   * Removes the optional Sunday rates. Saturday is the only day with special
--     rates; Sunday – Friday use the regular rates.
--   * Any Sunday already saved is recalculated with the regular rates
--     (recorded in the audit history as "recalculate").
--   * New defaults: currency ILS (₪), time zone Asia/Jerusalem, 24-hour time,
--     working week Sunday – Friday. Your own settings row is updated only if it
--     still has the old untouched defaults (LKR + Asia/Colombo).
--
-- Safe to run more than once, and safe on a database created with the updated
-- setup file (it then changes nothing).
-- =============================================================================

-- 1) Salary calculation: Saturday special, every other day regular -------------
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

  if v_src = 'manual' then
    if tg_op = 'INSERT'
       or new.check_in is distinct from old.check_in
       or new.check_out is distinct from old.check_out
       or new.work_date is distinct from old.work_date then
      new.is_manual := true;
    end if;
  end if;

  if v_src = 'restore' then
    return new;
  end if;

  v_recalc := tg_op = 'INSERT'
    or new.check_in  is distinct from old.check_in
    or new.check_out is distinct from old.check_out
    or new.work_date is distinct from old.work_date
    or new.rate_period_id is null;

  if not v_recalc then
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
  new.normal_pay := round(v_r1 * new.normal_seconds / 3600.0, 2);
  new.ot1_pay    := round(v_r2 * new.ot1_seconds    / 3600.0, 2);
  new.ot2_pay    := round(v_r3 * new.ot2_seconds    / 3600.0, 2);
  new.total_pay  := new.normal_pay + new.ot1_pay + new.ot2_pay;
  new.calculated_at := now();
  return new;
end $$;

-- 2) Recalculate any Sunday that was saved with the old Sunday/Saturday rates --
select set_config('paytrack.source', 'recalculate', false);
update public.attendance
   set rate_period_id = null
 where day_type = 'sunday' and check_out is not null;
select set_config('paytrack.source', '', false);

-- 3) Day types: only 'weekday' and 'saturday' -----------------------------------
alter table public.attendance drop constraint if exists attendance_day_type_check;
alter table public.attendance
  add constraint attendance_day_type_check check (day_type in ('weekday', 'saturday'));

-- 4) Remove the Sunday rate columns ----------------------------------------------
alter table public.rate_periods drop constraint if exists rate_periods_sunday_all_or_none;
alter table public.rate_periods drop column if exists sunday_rate1;
alter table public.rate_periods drop column if exists sunday_rate2;
alter table public.rate_periods drop column if exists sunday_rate3;

-- 5) Israel defaults -------------------------------------------------------------
alter table public.user_settings alter column currency     set default 'ILS';
alter table public.user_settings alter column timezone     set default 'Asia/Jerusalem';
alter table public.user_settings alter column time_format  set default '24h';
alter table public.user_settings alter column working_days set default '{1,2,3,4,5,7}';

create or replace function public.user_tz(p_user uuid)
returns text language sql stable set search_path = public as $$
  select coalesce((select timezone from public.user_settings where user_id = p_user), 'Asia/Jerusalem')
$$;

-- Existing accounts that still have the untouched old defaults
update public.user_settings
   set currency = 'ILS',
       timezone = 'Asia/Jerusalem',
       time_format = '24h',
       working_days = '{1,2,3,4,5,7}'
 where currency = 'LKR' and timezone = 'Asia/Colombo';
