-- =============================================================================
-- Fix: "Database error creating new user"
--
-- The allocation-total check is a deferred constraint trigger. On PostgreSQL 17
-- and older it runs at COMMIT as the role that started the transaction. When
-- Supabase Auth creates a login that role is `supabase_auth_admin`, which has
-- no access to public.categories, so creating any user failed.
-- Running the check as its owner fixes this; it only ever reads the
-- categories of the account being changed.
-- =============================================================================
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
