-- =============================================================================
-- Shifts are no longer limited to one per date.
--
-- Hourly workers often work through midnight and start again the same
-- evening (e.g. Mon 18:00 – Tue 06:00, then Tue 18:00 – Wed 04:00), or work
-- two separate shifts that start on the same date. Every shift is now its
-- own record, calculated on its own hours. Its date (work_date) is the date
-- it started, which picks the rate period and regular / Saturday rates.
--
-- Unchanged: only one shift can be open at a time, and a shift can last at
-- most 24 hours.
-- =============================================================================
alter table public.attendance drop constraint if exists attendance_one_per_day;

create or replace function public.check_in(p_note text default null)
returns public.attendance language plpgsql security invoker set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_tz   text;
  v_date date;
  v_row  public.attendance%rowtype;
begin
  if v_uid is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  v_tz   := public.user_tz(v_uid);
  v_date := (now() at time zone v_tz)::date;

  if exists (select 1 from public.attendance where user_id = v_uid and check_out is null) then
    raise exception 'You are already checked in. Check out before starting a new shift.' using errcode = 'P0001';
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

-- A new shift can only start after the previous one has finished: shifts of
-- the same person may touch (one ends at 06:00, the next starts at 06:00) but
-- never overlap. An open shift (no check-out yet) blocks the 24 hours after
-- its check-in, the longest it can still become.
create or replace function public.attendance_no_overlap()
returns trigger language plpgsql set search_path = public as $$
declare
  v_other public.attendance%rowtype;
begin
  if tg_op = 'UPDATE'
     and new.check_in is not distinct from old.check_in
     and new.check_out is not distinct from old.check_out then
    return new; -- times unchanged (e.g. a recalculation)
  end if;
  if new.check_out is not null and new.check_out <= new.check_in then
    return new; -- attendance_out_after_in reports this
  end if;

  select * into v_other from public.attendance a
  where a.user_id = new.user_id
    and a.id <> new.id
    and tstzrange(a.check_in, coalesce(a.check_out, a.check_in + interval '24 hours'))
        && tstzrange(new.check_in, coalesce(new.check_out, new.check_in + interval '24 hours'))
  order by a.check_in
  limit 1;
  if found then
    raise exception 'attendance_overlap: This shift overlaps the shift that started on % at %. A new shift can only start after the previous one has finished.',
      v_other.work_date, to_char(v_other.check_in at time zone public.user_tz(new.user_id), 'HH24:MI')
      using errcode = '23P01';
  end if;
  return new;
end $$;

drop trigger if exists attendance_no_overlap on public.attendance;
create trigger attendance_no_overlap before insert or update on public.attendance
  for each row execute function public.attendance_no_overlap();
