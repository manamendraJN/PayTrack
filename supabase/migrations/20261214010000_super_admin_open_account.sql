-- =============================================================================
-- Super admin: open any account and work with its data
--
-- A super admin can "open" another account from Administration. The app then
-- sends the header `x-act-as: <account id>` with every database request, and
-- every page shows and edits that account's data: attendance, rates,
-- categories, transactions, month closings and settings.
--
-- How it works: everything that used to say "the signed-in user"
-- (auth.uid()) in security rules, column defaults and functions now asks
-- public.acting_uid() instead. That is the signed-in user, unless a super
-- admin sent `x-act-as`. The role is checked on every request against the
-- live account (not the session token), so removing the role or blocking the
-- admin takes effect immediately. Anyone else who sends the header gets an
-- error.
--
-- The audit log records the person who really made each change (changed_by).
--
-- Note for future migrations: use public.acting_uid(), not auth.uid(), to
-- mean "the account being worked on". Running this file again also converts
-- anything new that still uses auth.uid().
-- =============================================================================

-- Is this account a super admin right now (live role, not blocked)?
create or replace function public.is_super_admin(p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user
      and u.raw_app_meta_data ->> 'role' = 'super_admin'
      and (u.banned_until is null or u.banned_until <= now())
  )
$$;

-- The account this request works on.
create or replace function public.acting_uid()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_act text;
begin
  if v_uid is null then
    return null;
  end if;
  begin
    v_act := nullif(trim(current_setting('request.headers', true)::json ->> 'x-act-as'), '');
  exception when others then
    v_act := null; -- no or unreadable headers: a normal request
  end;
  if v_act is null or v_act = v_uid::text then
    return v_uid;
  end if;
  if not public.is_super_admin(v_uid) then
    raise exception 'Only a super admin can open another account.' using errcode = '42501';
  end if;
  return v_act::uuid;
end $$;

revoke all on function public.is_super_admin(uuid) from public, anon;
revoke all on function public.acting_uid() from public, anon;
grant execute on function public.is_super_admin(uuid) to authenticated, service_role;
grant execute on function public.acting_uid() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Switch every "signed-in user" check to acting_uid()
-- ---------------------------------------------------------------------------
do $$
declare
  r   record;
  def text;
begin
  -- Functions
  for r in
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname not in ('acting_uid', 'is_super_admin')
      and p.prosrc like '%auth.uid()%'
  loop
    def := replace(pg_get_functiondef(r.oid), 'auth.uid()', 'public.acting_uid()');
    execute def;
  end loop;

  -- Row-level security policies
  for r in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') like '%auth.uid()%' or coalesce(with_check, '') like '%auth.uid()%')
  loop
    if r.qual is not null then
      execute format('alter policy %I on %I.%I using (%s)', r.policyname, r.schemaname, r.tablename,
        replace(r.qual, 'auth.uid()', 'public.acting_uid()'));
    end if;
    if r.with_check is not null then
      execute format('alter policy %I on %I.%I with check (%s)', r.policyname, r.schemaname, r.tablename,
        replace(r.with_check, 'auth.uid()', 'public.acting_uid()'));
    end if;
  end loop;

  -- "user_id defaults to the signed-in user"
  for r in
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'user_id' and column_default = 'auth.uid()'
  loop
    execute format('alter table public.%I alter column user_id set default public.acting_uid()', r.table_name);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Audit: who really made the change (the admin, when an account is opened)
-- ---------------------------------------------------------------------------
alter table public.audit_log add column if not exists changed_by uuid default auth.uid();
