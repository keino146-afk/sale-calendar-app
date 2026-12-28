-- Ad delivery switches (monetization: AdMob banner ads on the mobile Home
-- and Search screens). Database and admin side only; the mobile app reads
-- the result through public.get_public_ad_settings(p_platform).
--
-- Adds three switches to the one settings row (public.app_public_settings,
-- id = 1):
--   ads_enabled           ads as a whole
--   ads_ios_enabled       iOS
--   ads_android_enabled   Android
-- Each is boolean not null default false, so the existing row gets false and
-- ads start off. The seven affiliate switches and their values are not
-- touched, and no existing function, trigger, policy or grant is changed.
--
-- Delivery rule, decided only by get_public_ad_settings:
--   ios      ads_enabled and ads_ios_enabled
--   android  ads_enabled and ads_android_enabled
-- Anything else - another platform, null, an empty string, no settings row
-- or not exactly one - is false. The master switch off stops both platforms
-- whatever their own switch says.
--
-- Reads and writes:
--   * The new columns get no client column grant (the existing grants list
--     only the affiliate columns, so nothing else changes). The public sees
--     only the boolean of get_public_ad_settings; the admin screen reads
--     through admin_get_ad_settings().
--   * Writes go only through update_app_ad_settings: admin checked inside
--     (private.is_admin()), exactly one of the three names per call,
--     switching on needs p_confirmed = true and the loaded updated_at,
--     switching off needs neither. update_app_public_settings is unchanged
--     and still refuses these names ("unknown setting"), and this RPC
--     refuses the affiliate names, so neither screen can change the other's
--     switches.
--   * History: private.ad_settings_audit, separate from the affiliate
--     history so neither screen shows the other's changes. One row per
--     switch that changed, written by an AFTER UPDATE trigger whatever path
--     changed it, with the actor (auth.uid(), null when none) and the time.
--     The existing affiliate audit trigger logs only the affiliate columns,
--     so it writes nothing for an ads change.
--   * updated_at stays one version for the whole row (the existing touch
--     trigger): a change on one screen makes the other screen's loaded
--     version stale for switching on, never for switching off.
--
-- Errors of update_app_ad_settings (same codes as the affiliate RPCs):
--   42501 not an admin
--   P0002 no settings row
--   40001 the row changed since the caller loaded it (switching on only)
--   22023 missing field, unknown setting, or switching on without
--         confirmation
--
-- p_confirmed only makes the caller state that the person confirmed the
-- change on screen. It is not an authorization check (private.is_admin()
-- is) and proves nothing about AdMob, consent or store requirements.

-- ============================================================
-- Switches
-- ============================================================

alter table public.app_public_settings
  add column ads_enabled boolean not null default false,
  add column ads_ios_enabled boolean not null default false,
  add column ads_android_enabled boolean not null default false;

-- ============================================================
-- History
-- ============================================================

create table private.ad_settings_audit (
  id bigint generated always as identity primary key,
  setting_name text not null,
  old_value boolean not null,
  new_value boolean not null,
  actor_user_id uuid null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),

  constraint ad_settings_audit_setting_valid check (setting_name in ('ads_enabled', 'ads_ios_enabled', 'ads_android_enabled')),
  constraint ad_settings_audit_changed check (old_value <> new_value)
);

-- One history row per ads switch that changed.
create function private.log_app_ad_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.ad_settings_audit (setting_name, old_value, new_value, actor_user_id)
  select c.name, c.old_value, c.new_value, auth.uid()
  from (values
    ('ads_enabled', old.ads_enabled, new.ads_enabled),
    ('ads_ios_enabled', old.ads_ios_enabled, new.ads_ios_enabled),
    ('ads_android_enabled', old.ads_android_enabled, new.ads_android_enabled)
  ) as c (name, old_value, new_value)
  where c.old_value is distinct from c.new_value;
  return null;
end;
$$;

-- After the existing app_public_settings_90_audit (same-timing triggers fire
-- in name order); both only read old and new.
create trigger app_public_settings_91_ads_audit
  after update on public.app_public_settings
  for each row execute function private.log_app_ad_settings_change();

-- ============================================================
-- Public RPC
-- ============================================================

-- Whether ads may be requested on this platform: true only when the master
-- switch and this platform's switch are both on in the one settings row.
-- p_platform only selects which switch applies; it proves nothing about the
-- device. Returns exactly one boolean, never null, and nothing else.
create function public.get_public_ad_settings(p_platform text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case
              when count(*) <> 1 then false
              else bool_and(case p_platform
                              when 'ios' then s.ads_enabled and s.ads_ios_enabled
                              when 'android' then s.ads_enabled and s.ads_android_enabled
                              else false
                            end)
            end
     from public.app_public_settings s),
    false)
$$;

-- ============================================================
-- Admin RPCs
-- ============================================================

-- Changes one ads switch at a time, so two switches are never turned on by
-- one call. Switching on needs p_confirmed = true and the loaded
-- updated_at; switching off needs neither, so stopping always works.
create function public.update_app_ad_settings(
  p_expected_updated_at timestamptz,
  p_setting text,
  p_enabled boolean,
  p_confirmed boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.app_public_settings%rowtype;
  v_current boolean;
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_setting is null or p_enabled is null then
    raise exception 'missing field' using errcode = '22023';
  end if;
  if p_enabled and p_confirmed is not true then
    raise exception 'enabling requires confirmation' using errcode = '22023';
  end if;

  select * into v_row from public.app_public_settings where id = 1 for update;
  if not found then
    raise exception 'settings not found' using errcode = 'P0002';
  end if;

  v_current := case p_setting
    when 'ads_enabled' then v_row.ads_enabled
    when 'ads_ios_enabled' then v_row.ads_ios_enabled
    when 'ads_android_enabled' then v_row.ads_android_enabled
  end;
  if v_current is null then
    raise exception 'unknown setting' using errcode = '22023';
  end if;

  if p_enabled
     and (p_expected_updated_at is null or v_row.updated_at is distinct from p_expected_updated_at) then
    raise exception 'settings changed since they were loaded' using errcode = '40001';
  end if;
  if v_current = p_enabled then
    return;
  end if;

  update public.app_public_settings
  set ads_enabled = case when p_setting = 'ads_enabled' then p_enabled else ads_enabled end,
      ads_ios_enabled = case when p_setting = 'ads_ios_enabled' then p_enabled else ads_ios_enabled end,
      ads_android_enabled = case when p_setting = 'ads_android_enabled' then p_enabled else ads_android_enabled end,
      updated_by = auth.uid()
  where id = 1;
end;
$$;

-- The admin screen's read, as jsonb: only what it shows.
--   settings      {ads_enabled, ads_ios_enabled, ads_android_enabled,
--                 updated_at}, or null when there is no settings row
--   recent_audit  at most 20 [{created_at, setting_name, old_value,
--                 new_value, actor_user_id_prefix}], newest first
--                 (created_at, then id, descending)
-- actor_user_id_prefix is only the first 8 characters of the admin's user id,
-- null when the change had no signed-in actor. Every value is picked
-- explicitly; no row is converted whole and no affiliate data is returned.
-- Admin checked first (42501 otherwise), read only, no dynamic SQL.
create function public.admin_get_ad_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'settings', (
      select pg_catalog.jsonb_build_object(
        'ads_enabled', s.ads_enabled,
        'ads_ios_enabled', s.ads_ios_enabled,
        'ads_android_enabled', s.ads_android_enabled,
        'updated_at', s.updated_at)
      from public.app_public_settings s
      where s.id = 1),
    'recent_audit', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'created_at', a.created_at,
        'setting_name', a.setting_name,
        'old_value', a.old_value,
        'new_value', a.new_value,
        'actor_user_id_prefix', pg_catalog.left(a.actor_user_id::text, 8)) order by a.created_at desc, a.id desc), '[]'::jsonb)
      from (
        select x.id, x.created_at, x.setting_name, x.old_value, x.new_value, x.actor_user_id
        from private.ad_settings_audit x
        order by x.created_at desc, x.id desc
        limit 20
      ) a)
  );
end;
$$;

-- ============================================================
-- Function privileges (Supabase grants EXECUTE on new functions to the
-- client roles by default, so everything is revoked first)
-- ============================================================

revoke all on function private.log_app_ad_settings_change() from public, anon, authenticated;

revoke all on function public.get_public_ad_settings(text) from public, anon, authenticated;
revoke all on function public.update_app_ad_settings(timestamptz, text, boolean, boolean) from public, anon, authenticated, service_role;
revoke all on function public.admin_get_ad_settings() from public, anon, authenticated, service_role;

-- The public read: no sign-in needed.
grant execute on function public.get_public_ad_settings(text) to anon, authenticated;
-- Admin RPCs: authenticated may call them; private.is_admin() is checked inside.
grant execute on function public.update_app_ad_settings(timestamptz, text, boolean, boolean) to authenticated;
grant execute on function public.admin_get_ad_settings() to authenticated;

-- ============================================================
-- Row level security and table privileges
-- ============================================================

-- The history: RLS enabled with no policy and no grant (no client access).
alter table private.ad_settings_audit enable row level security;
revoke all on table private.ad_settings_audit from public, anon, authenticated;
revoke all on sequence private.ad_settings_audit_id_seq from public, anon, authenticated;

-- public.app_public_settings: no new grant. Its RLS, its public read policy
-- and its column grants (affiliate columns only) stay as they are, so the
-- new columns are not readable or writable by any client role.
