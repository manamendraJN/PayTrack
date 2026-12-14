-- =============================================================================
-- Language of the app (English or Sinhala), saved per account so it follows
-- the person to every device. Empty = not chosen yet: the app then keeps the
-- language picked on that device (e.g. on the sign-in page).
-- =============================================================================
alter table public.user_settings add column if not exists language text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_settings_language_valid') then
    alter table public.user_settings
      add constraint user_settings_language_valid check (language is null or language in ('en', 'si'));
  end if;
end $$;
