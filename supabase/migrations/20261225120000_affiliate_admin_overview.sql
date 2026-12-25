-- Admin read of the private affiliate data (monetization roadmap 2, admin UI).
--
-- public.admin_get_affiliate_overview() returns, as jsonb, only what the
-- admin screens show and cannot read themselves (the tables are in schema
-- private, with no client privileges):
--
--   provider_retailers  [{provider, retailer_id, retailer_slug, retailer_name}]
--                       ordered by provider
--   allowed_hosts       [{provider, host}] ordered by provider, host
--   recent_audit        at most 20 [{created_at, action, sale_event_id,
--                       provider, setting_name, old_value, new_value,
--                       url_host, actor_user_id_prefix}], newest first
--                       (created_at, then id, descending)
--
-- actor_user_id_prefix is only the first 8 characters of the admin's user id
-- (what the screens show), null when the change had no signed-in actor (for
-- example one made by a migration). old_value and new_value are the
-- switches' booleans, null for link rows.
--
-- Every value is picked explicitly; no row is converted whole. No affiliate
-- URL, URL hash, link id or other audit column is returned. Each list is an
-- empty array when there is nothing.
--
-- Same pattern as public.admin_get_p6_status: admin checked first (42501
-- otherwise), read only, no dynamic SQL, no client privilege on the private
-- tables. Allowed hosts stay read-only here; they change only through
-- separately approved migrations.

create function public.admin_get_affiliate_overview()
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
    'provider_retailers', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'provider', m.provider,
        'retailer_id', m.retailer_id,
        'retailer_slug', r.slug,
        'retailer_name', r.name) order by m.provider), '[]'::jsonb)
      from private.affiliate_provider_retailers m
      join public.retailers r on r.id = m.retailer_id),
    'allowed_hosts', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'provider', h.provider,
        'host', h.host) order by h.provider, h.host), '[]'::jsonb)
      from private.affiliate_allowed_hosts h),
    'recent_audit', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'created_at', a.created_at,
        'action', a.action,
        'sale_event_id', a.sale_event_id,
        'provider', a.provider,
        'setting_name', a.setting_name,
        'old_value', a.old_value,
        'new_value', a.new_value,
        'url_host', a.url_host,
        'actor_user_id_prefix', pg_catalog.left(a.actor_user_id::text, 8)) order by a.created_at desc, a.id desc), '[]'::jsonb)
      from (
        select x.id, x.created_at, x.action, x.sale_event_id, x.provider, x.setting_name,
               x.old_value, x.new_value, x.url_host, x.actor_user_id
        from private.affiliate_audit x
        order by x.created_at desc, x.id desc
        limit 20
      ) a)
  );
end;
$$;

-- Supabase grants EXECUTE on new functions to the client roles by default,
-- so everything is revoked first; only authenticated may call it (the admin
-- check is inside).
revoke all on function public.admin_get_affiliate_overview() from public, anon, authenticated, service_role;
grant execute on function public.admin_get_affiliate_overview() to authenticated;
