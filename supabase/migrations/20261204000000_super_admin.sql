-- =============================================================================
-- PayTrack update: super admin support
--
-- The super admin is a normal account whose auth `app_metadata.role` is
-- 'super_admin'. app_metadata can only be changed with the service role, so a
-- user can never grant it to themselves. All admin operations run on the
-- server with the service role key; nothing here is callable by normal users.
--
-- Make an account super admin (run once in the SQL editor, then sign out and
-- back in):
--
--   update auth.users
--      set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"super_admin"}'
--    where email = 'you@example.com';
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Admin activity log (invisible to normal users: RLS on, no policies)
-- ---------------------------------------------------------------------------
create table if not exists public.admin_log (
  id           bigint generated always as identity primary key,
  admin_id     uuid,
  admin_email  text,
  action       text not null,
  target_id    uuid,
  target_email text,
  details      jsonb,
  created_at   timestamptz not null default now()
);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
create index if not exists admin_log_created on public.admin_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Restore into any account (used by restore_backup and by the admin)
-- ---------------------------------------------------------------------------
create or replace function public.restore_user_data(p_user uuid, p_backup jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ins jsonb := jsonb_build_object('user_id', p_user);
begin
  if p_user is null or not exists (select 1 from auth.users where id = p_user) then
    raise exception 'Unknown account.' using errcode = '22023';
  end if;
  if p_backup ->> 'format' is distinct from 'paytrack-backup' then
    raise exception 'This file is not a PayTrack backup.' using errcode = '22023';
  end if;
  if exists (select 1 from public.attendance where user_id = p_user)
     or exists (select 1 from public.transactions where user_id = p_user)
     or exists (select 1 from public.month_closings where user_id = p_user) then
    raise exception 'Restore is only possible into an empty account (no attendance, closings or transactions).'
      using errcode = 'P0001';
  end if;

  perform set_config('paytrack.source', 'restore', true);

  delete from public.categories where user_id = p_user;
  delete from public.rate_periods where user_id = p_user;

  if jsonb_typeof(p_backup -> 'settings') = 'object' then
    update public.user_settings s set
      display_name = r.display_name, currency = r.currency, timezone = r.timezone,
      time_format = r.time_format, working_days = r.working_days, theme = r.theme
    from jsonb_populate_record(null::public.user_settings, p_backup -> 'settings') r
    where s.user_id = p_user;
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

-- The signed-in user's own restore now goes through the shared function
create or replace function public.restore_backup(p_backup jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'You must be signed in.' using errcode = '42501';
  end if;
  return public.restore_user_data(auth.uid(), p_backup);
end $$;

-- ---------------------------------------------------------------------------
-- Wipe an account's data (keeps the login and settings, re-adds default
-- categories) so a backup can be restored into it.
-- ---------------------------------------------------------------------------
create or replace function public.admin_wipe_user_data(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_att int; v_txn int; v_cls int;
begin
  perform set_config('paytrack.source', 'admin_wipe', true);
  delete from public.transactions where user_id = p_user;
  get diagnostics v_txn = row_count;
  delete from public.month_closings where user_id = p_user; -- allocations cascade
  get diagnostics v_cls = row_count;
  delete from public.attendance where user_id = p_user;
  get diagnostics v_att = row_count;
  delete from public.categories where user_id = p_user;
  delete from public.rate_periods where user_id = p_user;
  insert into public.categories (user_id, name, percentage, color, is_savings, sort_order) values
    (p_user, 'Fixed Deposit',     20, '#257de0', true,  1),
    (p_user, 'Savings Account',   30, '#00b894', true,  2),
    (p_user, 'Health Growth',     10, '#f47230', true,  3),
    (p_user, 'Personal Expenses', 40, '#6a4ce2', false, 4);
  perform set_config('paytrack.source', '', true);
  return jsonb_build_object('attendance', v_att, 'transactions', v_txn, 'month_closings', v_cls);
end $$;

-- ---------------------------------------------------------------------------
-- Per-account activity summary for the admin user list
-- ---------------------------------------------------------------------------
create or replace function public.admin_user_stats()
returns table (
  user_id uuid, display_name text, attendance_count bigint, last_work_date date,
  open_shift boolean, transaction_count bigint, total_salary numeric)
language sql stable security definer set search_path = public as $$
  select u.id,
         s.display_name,
         (select count(*) from public.attendance a where a.user_id = u.id),
         (select max(work_date) from public.attendance a where a.user_id = u.id),
         exists (select 1 from public.attendance a where a.user_id = u.id and a.check_out is null),
         (select count(*) from public.transactions t where t.user_id = u.id),
         coalesce((select sum(total_pay) from public.attendance a where a.user_id = u.id), 0)
  from auth.users u
  left join public.user_settings s on s.user_id = u.id
$$;

-- ---------------------------------------------------------------------------
-- Privileges: admin functions only for the service role (server side)
-- ---------------------------------------------------------------------------
revoke all on function public.restore_user_data(uuid, jsonb)  from public, anon, authenticated;
revoke all on function public.admin_wipe_user_data(uuid)      from public, anon, authenticated;
revoke all on function public.admin_user_stats()              from public, anon, authenticated;
revoke all on function public.export_user_data(uuid)          from public, anon, authenticated;
grant execute on function
  public.restore_user_data(uuid, jsonb), public.admin_wipe_user_data(uuid),
  public.admin_user_stats(), public.export_user_data(uuid)
  to service_role;
grant all on public.admin_log to service_role;
grant usage, select on sequence public.admin_log_id_seq to service_role;
grant execute on function public.restore_backup(jsonb) to authenticated;
