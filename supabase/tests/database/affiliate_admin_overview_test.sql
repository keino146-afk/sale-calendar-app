-- pgTAP tests for public.admin_get_affiliate_overview() (admin read of the
-- private affiliate data). Everything runs inside one transaction and is
-- rolled back. Only synthetic data and fictitious hosts under the reserved
-- .test domain are used. Results are captured as the admin into a temporary
-- table and then checked in the owner context, which can also read the
-- private tables to build the expected values.

begin;

create extension if not exists pgtap with schema extensions;

select plan(46);

-- ============================================================
-- Structure and privileges
-- ============================================================

select has_function('public', 'admin_get_affiliate_overview', array[]::name[], 'admin_get_affiliate_overview() exists');
select function_returns('public', 'admin_get_affiliate_overview', array[]::name[], 'jsonb', 'returns jsonb');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_get_affiliate_overview'), 1, 'exactly one version (no overload)');
select ok((select prosecdef from pg_proc where oid = 'public.admin_get_affiliate_overview()'::regprocedure), 'SECURITY DEFINER');
select is((select provolatile::text from pg_proc where oid = 'public.admin_get_affiliate_overview()'::regprocedure), 's', 'STABLE');
select ok((select proconfig @> array['search_path=""'] from pg_proc where oid = 'public.admin_get_affiliate_overview()'::regprocedure), 'empty search_path');
select ok((select prosrc !~* '\m(insert|update|delete|truncate|execute|merge|copy)\M' from pg_proc where oid = 'public.admin_get_affiliate_overview()'::regprocedure), 'body has no write or dynamic SQL');
select ok((select prosrc !~* 'to_jsonb|row_to_json|\murl_sha256\M|sale_affiliate_link_id|sale_affiliate_links' from pg_proc where oid = 'public.admin_get_affiliate_overview()'::regprocedure), 'body converts no whole row and never touches link URLs or hashes');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.admin_get_affiliate_overview()'::regprocedure and a.grantee = 0), 'no PUBLIC execute');
select ok(not has_function_privilege('anon', 'public.admin_get_affiliate_overview()', 'execute'), 'anon cannot execute');
select ok(not has_function_privilege('service_role', 'public.admin_get_affiliate_overview()', 'execute'), 'service_role has no execute grant');
select ok(has_function_privilege('authenticated', 'public.admin_get_affiliate_overview()', 'execute'), 'authenticated may execute (admin checked inside)');
select ok(not (select bool_or(has_table_privilege(rl, t, priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['private.affiliate_provider_retailers', 'private.affiliate_allowed_hosts', 'private.affiliate_audit']) t, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) priv), 'private affiliate tables: still no client privilege');
select ok(not has_table_privilege('anon', 'public.sale_affiliate_links', 'SELECT') and not has_column_privilege('authenticated', 'public.app_public_settings', 'updated_by', 'SELECT'), 'existing link and settings privileges unchanged');

-- ============================================================
-- Fixtures (owner context)
-- ============================================================

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-4000-8000-0000000b1a01', 'ov-admin@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000b1b01', 'ov-user@example.invalid', 'authenticated', 'authenticated');
insert into public.admin_users (user_id) values ('00000000-0000-4000-8000-0000000b1a01');

create temporary table ov (label text primary key, doc jsonb not null);
grant select, insert on ov to authenticated;

create function pg_temp.snapshot() returns text language sql as $f$
  select concat_ws('|',
    (select count(*) from private.affiliate_audit),
    (select count(*) from private.affiliate_allowed_hosts),
    (select string_agg(provider || ':' || retailer_id, ',' order by provider) from private.affiliate_provider_retailers),
    (select count(*) from public.sale_affiliate_links),
    (select row(s.*)::text from public.app_public_settings s))
$f$;
create temporary table before_call as select pg_temp.snapshot() as s;

-- ============================================================
-- Not an admin
-- ============================================================

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$select public.admin_get_affiliate_overview()$$, '42501', null, 'anon: call denied');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000b1b01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.admin_get_affiliate_overview()$$, '42501', 'insufficient privilege', 'non-admin authenticated: call denied');
reset role;

-- ============================================================
-- Admin, initial state: no host, no audit
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000b1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$insert into ov values ('empty', public.admin_get_affiliate_overview())$$, 'admin: overview returned');
reset role;

select is((select array_agg(k order by k) from ov, jsonb_object_keys(ov.doc) k where ov.label = 'empty'), array['allowed_hosts', 'provider_retailers', 'recent_audit'], 'top level has exactly the three lists');
select is((select doc->'allowed_hosts' from ov where label = 'empty'), '[]'::jsonb, 'no allowed host: empty array');
select is((select doc->'recent_audit' from ov where label = 'empty'), '[]'::jsonb, 'no audit row: empty array');
select is((select jsonb_typeof(doc->'provider_retailers') from ov where label = 'empty'), 'array', 'provider_retailers is an array');
select is((select doc->'provider_retailers' from ov where label = 'empty'),
  (select jsonb_agg(jsonb_build_object('provider', m.provider, 'retailer_id', m.retailer_id, 'retailer_slug', r.slug, 'retailer_name', r.name) order by m.provider)
   from private.affiliate_provider_retailers m join public.retailers r on r.id = m.retailer_id),
  'provider_retailers matches the mapping and the retailers');
select is((select string_agg(e->>'provider' || '=' || (e->>'retailer_slug'), ',') from ov, jsonb_array_elements(ov.doc->'provider_retailers') e where ov.label = 'empty'), 'amazon=amazon,qoo10=qoo10,rakuten=rakuten', 'provider order and retailers as migrated');
select ok((select bool_and((select array_agg(k order by k) from jsonb_object_keys(e) k) = array['provider', 'retailer_id', 'retailer_name', 'retailer_slug']) from ov, jsonb_array_elements(ov.doc->'provider_retailers') e where ov.label = 'empty'), 'mapping entries carry only provider and retailer fields');
select is(pg_temp.snapshot(), (select s from before_call), 'calls changed no data');

-- ============================================================
-- Hosts, a link and audit rows (owner context, synthetic)
-- ============================================================

insert into private.affiliate_allowed_hosts (provider, host) values
  ('rakuten', 'b-aff.example.test'),
  ('rakuten', 'a-aff.example.test'),
  ('amazon', 'amazon-aff.example.test');

insert into public.sale_events (id, retailer_id, title, starts_at, ends_at, is_date_only, source_url, source_checked_at)
values ('40000000-0000-4000-8000-000000000001', (select id from public.retailers where slug = 'rakuten'), 'Overview Sale',
        '2027-10-01 00:00+09', '2027-10-02 00:00+09', true, 'https://www.rakuten.co.jp/event/ov1/', '2027-09-20 10:00+09');
-- Owner insert (fixture only): the guard trigger keeps it pending and
-- disabled, and the audit trigger records link_create with host and hash.
insert into public.sale_affiliate_links (sale_event_id, provider, url)
values ('40000000-0000-4000-8000-000000000001', 'rakuten', 'https://a-aff.example.test/hgc/ov-secret-path/?pc=ov-secret-query');

-- 25 newer synthetic audit rows: 24 switch changes and one link row. Each
-- has a distinct created_at except the last two, which share one and differ
-- in action and setting, so the id decides their order. Row n = 23 has no
-- actor (as for a change made by a migration).
insert into private.affiliate_audit (action, actor_user_id, setting_name, old_value, new_value, created_at)
select 'setting_change', case when n = 23 then null else '00000000-0000-4000-8000-0000000b1a01'::uuid end,
       'affiliate_rakuten_ios_enabled', n % 2 = 0, n % 2 = 1,
       timestamptz '2030-01-01 00:00+00' + make_interval(mins => n)
from generate_series(1, 23) n;
insert into private.affiliate_audit (action, actor_user_id, sale_affiliate_link_id, sale_event_id, provider, url_host, url_sha256, created_at)
values ('link_approve', '00000000-0000-4000-8000-0000000b1a01', '40000000-0000-4000-8000-0000000000aa', '40000000-0000-4000-8000-000000000001',
        'rakuten', 'a-aff.example.test', 'ov-hash-value-0123456789abcdef', timestamptz '2030-01-01 00:24+00');
insert into private.affiliate_audit (action, actor_user_id, setting_name, old_value, new_value, created_at)
values ('setting_change', '00000000-0000-4000-8000-0000000b1a01', 'affiliate_enabled', false, true, timestamptz '2030-01-01 00:24+00');

delete from before_call;
insert into before_call select pg_temp.snapshot();

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000b1b01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.admin_get_affiliate_overview()$$, '42501', 'insufficient privilege', 'non-admin: still denied with data present');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000b1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$insert into ov values ('full', public.admin_get_affiliate_overview())$$, 'admin: overview with data returned');
select throws_ok($$select * from private.affiliate_audit$$, '42501', null, 'admin: the private audit table itself stays unreadable');
reset role;

select is((select doc->'allowed_hosts' from ov where label = 'full'),
  '[{"provider":"amazon","host":"amazon-aff.example.test"},{"provider":"rakuten","host":"a-aff.example.test"},{"provider":"rakuten","host":"b-aff.example.test"}]'::jsonb,
  'allowed hosts: every host, ordered by provider then host');
select ok((select bool_and((select array_agg(k order by k) from jsonb_object_keys(e) k) = array['host', 'provider']) from ov, jsonb_array_elements(ov.doc->'allowed_hosts') e where ov.label = 'full'), 'host entries carry only provider and host');
select is((select jsonb_array_length(doc->'recent_audit') from ov where label = 'full'), 20, 'audit: at most 20 rows');
select is((select (select count(*) from private.affiliate_audit)::int), 26, 'fixture: 26 audit rows exist (so the limit applied)');
select ok((select bool_and((select array_agg(k order by k) from jsonb_object_keys(e) k) = array['action', 'actor_user_id_prefix', 'created_at', 'new_value', 'old_value', 'provider', 'sale_event_id', 'setting_name', 'url_host']) from ov, jsonb_array_elements(ov.doc->'recent_audit') e where ov.label = 'full'), 'audit entries carry only the display fields');
select is((select doc->'recent_audit' from ov where label = 'full'),
  (select jsonb_agg(jsonb_build_object(
     'created_at', t.created_at, 'action', t.action, 'sale_event_id', t.sale_event_id, 'provider', t.provider,
     'setting_name', t.setting_name, 'old_value', t.old_value, 'new_value', t.new_value, 'url_host', t.url_host,
     'actor_user_id_prefix', left(t.actor_user_id::text, 8)) order by t.created_at desc, t.id desc)
   from (select * from private.affiliate_audit order by created_at desc, id desc limit 20) t),
  'audit: the 20 newest rows by created_at then id, descending, compared field by field in array order');
select is((select string_agg(coalesce(e->>'setting_name', e->>'action') || '@' || to_char((e->>'created_at')::timestamptz at time zone 'UTC', 'HH24:MI'), ',' order by o)
           from ov cross join lateral jsonb_array_elements(ov.doc->'recent_audit') with ordinality x(e, o) where ov.label = 'full' and o in (1, 2, 3, 20)),
  'affiliate_enabled@00:24,link_approve@00:24,affiliate_rakuten_ios_enabled@00:23,affiliate_rakuten_ios_enabled@00:06',
  'audit order by hand: the tie pair (higher id first), then 00:23, and the 20th row is 00:06');
select is((select doc->'recent_audit'->0->>'setting_name' from ov where label = 'full'), 'affiliate_enabled', 'tie at the newest time: the later row (higher id) comes first');
select is((select row(e->>'action', e->>'sale_event_id', e->>'provider', e->>'url_host', e->>'actor_user_id_prefix', e->'setting_name')::text from ov, jsonb_array_elements(ov.doc->'recent_audit') e where ov.label = 'full' and e->>'action' = 'link_approve'),
  row('link_approve', '40000000-0000-4000-8000-000000000001', 'rakuten', 'a-aff.example.test', '00000000', 'null'::jsonb)::text,
  'link audit entry: action, sale, provider, host and the actor id prefix');
select is((select doc->'recent_audit'->2->'actor_user_id_prefix' from ov where label = 'full'), 'null'::jsonb, 'an audit row without an actor returns a JSON null prefix');
select ok((select bool_and(e->'actor_user_id_prefix' = 'null'::jsonb or char_length(e->>'actor_user_id_prefix') = 8) from ov, jsonb_array_elements(ov.doc->'recent_audit') e where ov.label = 'full'), 'every actor prefix is 8 characters or null');
select ok((select doc::text !~ '0000000b1a01|actor_user_id"' from ov where label = 'full'), 'no full admin user id is returned');
select is((select row(e->>'setting_name', e->'old_value', e->'new_value')::text from ov, jsonb_array_elements(ov.doc->'recent_audit') e where ov.label = 'full' and e->>'setting_name' = 'affiliate_enabled'),
  row('affiliate_enabled', 'false'::jsonb, 'true'::jsonb)::text,
  'switch audit entry: setting and old and new values');
select ok((select doc::text !~ 'ov-secret-path|ov-secret-query|https://a-aff' from ov where label = 'full'), 'no affiliate URL is returned');
select ok((select doc::text !~ 'ov-hash-value|url_sha256|sale_affiliate_link_id|40000000-0000-4000-8000-0000000000aa' from ov where label = 'full'), 'no URL hash, link id or other audit column is returned');
select ok((select doc::text !~ '@example\.invalid|email|password|token' from ov where label = 'full'), 'no e-mail address or credential is returned');
select is(pg_temp.snapshot(), (select s from before_call), 'calls with data changed no data');
select is((select count(*)::int from ov), 2, 'exactly the two admin calls were captured');

select * from finish();
rollback;
