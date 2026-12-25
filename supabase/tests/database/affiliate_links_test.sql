-- pgTAP tests for affiliate links (monetization roadmap 2, database only).
-- Everything runs inside one transaction and is rolled back. Only synthetic
-- data and fictitious hosts under the reserved .test domain are used. The
-- affiliate tables stamp updated_at with clock_timestamp(), so each save
-- moves it even inside this transaction; staleness is also tested with a
-- deliberately different expected value.

begin;

create extension if not exists pgtap with schema extensions;

select plan(198);

-- ============================================================
-- Structure, privileges and initial state
-- ============================================================

select has_table('public', 'sale_affiliate_links', 'sale_affiliate_links exists');
select has_table('public', 'app_public_settings', 'app_public_settings exists');
select has_table('private', 'affiliate_provider_retailers', 'provider mapping is in schema private');
select has_table('private', 'affiliate_allowed_hosts', 'allowed hosts are in schema private');
select has_table('private', 'affiliate_audit', 'audit history is in schema private');

create temporary table affiliate_rpcs (sig regprocedure);
insert into affiliate_rpcs values
  ('public.get_public_affiliate_link(uuid, text)'),
  ('public.upsert_sale_affiliate_link(uuid, text, timestamptz)'),
  ('public.approve_sale_affiliate_link(uuid, timestamptz)'),
  ('public.set_sale_affiliate_link_enabled(uuid, timestamptz, boolean, boolean)'),
  ('public.revoke_sale_affiliate_link(uuid)'),
  ('public.update_app_public_settings(timestamptz, text, boolean, boolean)');

select ok((select count(*) = 6 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p join affiliate_rpcs r on r.sig = p.oid), 'RPCs: SECURITY DEFINER with empty search_path');
select ok(not exists (select 1 from pg_proc p join affiliate_rpcs r on r.sig = p.oid, aclexplode(p.proacl) a where a.grantee = 0), 'RPCs: no PUBLIC execute');
select ok(has_function_privilege('anon', 'public.get_public_affiliate_link(uuid, text)', 'execute'), 'anon may call the public RPC');
select ok(not (select bool_or(has_function_privilege('anon', r.sig, 'execute')) from affiliate_rpcs r where r.sig <> 'public.get_public_affiliate_link(uuid, text)'::regprocedure), 'anon cannot call any admin RPC');
select ok((select bool_and(has_function_privilege('authenticated', r.sig, 'execute')) from affiliate_rpcs r), 'authenticated may call the RPCs (admin checked inside)');
select ok(not (select bool_or(has_function_privilege(rl, p.oid, 'execute')) from pg_proc p, unnest(array['anon', 'authenticated']) rl where p.pronamespace = 'private'::regnamespace and (p.proname like 'affiliate\_%' or p.proname in ('sale_affiliate_links_guard', 'log_sale_affiliate_link_change', 'app_public_settings_touch', 'log_app_public_settings_change'))), 'private helpers: no client execute');
select ok((select bool_and(p.proconfig @> array['search_path=""']) from pg_proc p where p.pronamespace = 'private'::regnamespace and (p.proname like 'affiliate\_%' or p.proname in ('sale_affiliate_links_guard', 'log_sale_affiliate_link_change', 'app_public_settings_touch', 'log_app_public_settings_change'))), 'private helpers: empty search_path');
select ok(to_regprocedure('public.set_sale_affiliate_link_enabled(uuid, timestamptz, boolean)') is null and to_regprocedure('public.update_app_public_settings(timestamptz, text, boolean)') is null, 'no enabling RPC version without p_confirmed remains');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('set_sale_affiliate_link_enabled', 'update_app_public_settings')), 2, 'exactly one version of each enabling RPC');
select is((select pg_get_function_result('public.get_public_affiliate_link(uuid, text)'::regprocedure)), 'TABLE(provider text, url text)', 'public RPC returns only provider and url');

select ok(not (select bool_or(has_table_privilege(rl, t, priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['public.sale_affiliate_links', 'public.app_public_settings']) t, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) priv), 'no client may write links or settings');
select ok(not has_table_privilege('anon', 'public.sale_affiliate_links', 'SELECT'), 'anon has no SELECT on links');
select ok(not has_table_privilege('anon', 'public.app_public_settings', 'SELECT') and not has_table_privilege('authenticated', 'public.app_public_settings', 'SELECT'), 'settings: no table-level SELECT (column grants are not bypassed)');
select ok(not has_column_privilege('anon', 'public.app_public_settings', 'updated_by', 'SELECT') and not has_column_privilege('authenticated', 'public.app_public_settings', 'updated_by', 'SELECT'), 'settings: updated_by is not readable by clients');
select ok(has_column_privilege('anon', 'public.app_public_settings', 'affiliate_enabled', 'SELECT') and has_column_privilege('anon', 'public.app_public_settings', 'affiliate_qoo10_android_enabled', 'SELECT'), 'settings: switches are readable');
select ok(not (select bool_or(has_table_privilege(rl, t, priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['private.affiliate_provider_retailers', 'private.affiliate_allowed_hosts', 'private.affiliate_audit']) t, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) priv), 'private tables: no client privilege');
select ok((select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.sale_affiliate_links'::regclass, 'public.app_public_settings'::regclass, 'private.affiliate_provider_retailers'::regclass, 'private.affiliate_allowed_hosts'::regclass, 'private.affiliate_audit'::regclass)), 'RLS enabled on every new table');

select is((select count(*)::int from public.app_public_settings), 1, 'exactly one settings row');
select ok((select not (affiliate_enabled or affiliate_rakuten_ios_enabled or affiliate_rakuten_android_enabled or affiliate_amazon_ios_enabled or affiliate_amazon_android_enabled or affiliate_qoo10_ios_enabled or affiliate_qoo10_android_enabled) from public.app_public_settings), 'every switch starts off');
select is((select count(*)::int from private.affiliate_allowed_hosts), 0, 'no host is allowed by the migration');
select is((select count(*)::int from public.sale_affiliate_links), 0, 'no link is created by the migration');
select ok((select count(*) = 3 and bool_and(r.slug = m.provider) from private.affiliate_provider_retailers m join public.retailers r on r.id = m.retailer_id), 'provider mapping uses the existing retailer ids');
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'sale_events' and column_name like '%affiliate%'), 0, 'sale_events has no affiliate column (source_url untouched)');

-- ============================================================
-- Fixtures (owner context)
-- ============================================================

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-4000-8000-0000000a1a01', 'aff-admin@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000a1b01', 'aff-user@example.invalid', 'authenticated', 'authenticated');
insert into public.admin_users (user_id) values ('00000000-0000-4000-8000-0000000a1a01');

insert into public.retailers (slug, name, official_base_url, sort_order, is_active)
values ('aff-test-shop', 'Affiliate Test Shop', 'https://shop.example.test/', 990, true);

insert into public.sale_events (id, retailer_id, title, starts_at, ends_at, is_date_only, source_url, source_checked_at)
values
  ('30000000-0000-4000-8000-000000000001', (select id from public.retailers where slug = 'rakuten'), 'Aff Published', '2027-09-01 00:00+09', '2027-09-03 00:00+09', true, 'https://www.rakuten.co.jp/event/aff1/', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000002', (select id from public.retailers where slug = 'rakuten'), 'Aff Pending', '2027-09-04 00:00+09', '2027-09-05 00:00+09', true, 'https://www.rakuten.co.jp/event/aff2/', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000003', (select id from public.retailers where slug = 'amazon'), 'Aff Amazon', '2027-09-06 00:00+09', '2027-09-07 00:00+09', true, 'https://www.amazon.co.jp/events/aff3', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000004', (select id from public.retailers where slug = 'qoo10'), 'Aff Qoo10', '2027-09-08 00:00+09', '2027-09-09 00:00+09', true, 'https://www.qoo10.jp/gmkt.inc/Special/aff4', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000005', (select id from public.retailers where slug = 'rakuten'), 'Aff Archived', '2027-09-10 00:00+09', '2027-09-11 00:00+09', true, 'https://www.rakuten.co.jp/event/aff5/', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000006', (select id from public.retailers where slug = 'rakuten'), 'Aff To Archive', '2027-09-12 00:00+09', '2027-09-13 00:00+09', true, 'https://www.rakuten.co.jp/event/aff6/', '2027-08-20 10:00+09'),
  ('30000000-0000-4000-8000-000000000007', (select id from public.retailers where slug = 'rakuten'), 'Aff Old Host', '2027-09-14 00:00+09', '2027-09-15 00:00+09', true, 'https://www.rakuten.co.jp/event/aff7/', '2027-08-20 10:00+09');
update public.sale_events set status = 'published' where id::text like '30000000-%' and id <> '30000000-0000-4000-8000-000000000002';
update public.sale_events set status = 'archived' where id = '30000000-0000-4000-8000-000000000005';

create temporary table sales_before as
select id, status, source_url, source_checked_at, updated_at from public.sale_events where id::text like '30000000-%';
create temporary table sale_audit_before as
select count(*)::int as n from public.sale_event_audit where sale_event_id::text like '30000000-%';
create temporary table saved (name text primary key, ts timestamptz);
grant select on sales_before, sale_audit_before to anon, authenticated;
grant select, insert on saved to authenticated;

-- ============================================================
-- No host allowed yet: nothing can be saved
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/1/', null)$$, '22023', 'affiliate url host is not allowed', 'empty allow list: saving is refused');
reset role;

-- Allowed hosts must themselves be plain hosts.
select throws_ok($$insert into private.affiliate_allowed_hosts values ('rakuten', '192.0.2.1')$$, '23514', null, 'an IP address cannot be allowed');
select throws_ok($$insert into private.affiliate_allowed_hosts values ('rakuten', 'Rakuten-Aff.example.test')$$, '23514', null, 'an upper-case host cannot be allowed');
select throws_ok($$insert into private.affiliate_allowed_hosts values ('rakuten', 'rakuten-aff.example.test:443')$$, '23514', null, 'a host with a port cannot be allowed');
select throws_ok($$insert into private.affiliate_allowed_hosts values ('rakuten-x', 'x.example.test')$$, '23514', null, 'an unknown provider cannot be allowed');

insert into private.affiliate_allowed_hosts (provider, host) values
  ('rakuten', 'rakuten-aff.example.test'),
  ('rakuten', 'old-aff.example.test'),
  ('amazon', 'amazon-aff.example.test'),
  ('qoo10', 'qoo10-aff.example.test');

-- ============================================================
-- Not an admin
-- ============================================================

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$select * from public.sale_affiliate_links$$, '42501', null, 'anon: direct read of links denied');
select throws_ok($$insert into public.sale_affiliate_links (sale_event_id, provider, url) values ('30000000-0000-4000-8000-000000000001', 'rakuten', 'https://rakuten-aff.example.test/x')$$, '42501', null, 'anon: direct insert denied');
select throws_ok($$select updated_by from public.app_public_settings$$, '42501', null, 'anon: settings updated_by denied');
select lives_ok($$select affiliate_enabled, affiliate_rakuten_ios_enabled, updated_at from public.app_public_settings$$, 'anon: switches readable');
select throws_ok($$select * from public.app_public_settings$$, '42501', null, 'anon: select * on settings denied (no table-level grant)');
select throws_ok($$select * from private.affiliate_audit$$, '42501', null, 'anon: audit history denied');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/x', null)$$, '42501', null, 'anon: upsert RPC denied');
select throws_ok($$select public.update_app_public_settings(now(), 'affiliate_enabled', true, true)$$, '42501', null, 'anon: settings RPC denied');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1b01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/x', null)$$, '42501', 'insufficient privilege', 'non-admin: upsert denied');
select throws_ok($$select public.approve_sale_affiliate_link('30000000-0000-4000-8000-0000000000ff', now())$$, '42501', 'insufficient privilege', 'non-admin: approve denied');
select throws_ok($$select public.set_sale_affiliate_link_enabled('30000000-0000-4000-8000-0000000000ff', now(), false)$$, '42501', 'insufficient privilege', 'non-admin: enable/disable denied');
select throws_ok($$select public.revoke_sale_affiliate_link('30000000-0000-4000-8000-0000000000ff')$$, '42501', 'insufficient privilege', 'non-admin: revoke denied');
select throws_ok($$select public.update_app_public_settings(now(), 'affiliate_enabled', false)$$, '42501', 'insufficient privilege', 'non-admin: settings change denied');
select throws_ok($$select public.set_sale_affiliate_link_enabled('30000000-0000-4000-8000-0000000000ff', now(), true, true)$$, '42501', 'insufficient privilege', 'non-admin: confirmed enable still denied');
select throws_ok($$select public.update_app_public_settings(now(), 'affiliate_enabled', true, true)$$, '42501', 'insufficient privilege', 'non-admin: confirmed switch-on still denied');
select throws_ok($$insert into public.sale_affiliate_links (sale_event_id, provider, url) values ('30000000-0000-4000-8000-000000000001', 'rakuten', 'https://rakuten-aff.example.test/x')$$, '42501', null, 'non-admin: direct insert denied');
select throws_ok($$update public.app_public_settings set affiliate_enabled = not affiliate_enabled$$, '42501', null, 'non-admin: direct settings update denied');
select throws_ok($$select * from private.affiliate_audit$$, '42501', null, 'non-admin: audit history denied');
reset role;

select is((select count(*)::int from public.sale_affiliate_links), 0, 'denied callers created nothing');

-- ============================================================
-- Admin: URL validation (nothing is saved)
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;

select throws_ok($$insert into public.sale_affiliate_links (sale_event_id, provider, url) values ('30000000-0000-4000-8000-000000000001', 'rakuten', 'https://rakuten-aff.example.test/x')$$, '42501', null, 'admin: direct insert denied (RPC only)');
select throws_ok($$update public.app_public_settings set affiliate_enabled = not affiliate_enabled$$, '42501', null, 'admin: direct settings update denied (RPC only)');

select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'http://rakuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'http is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'HTTPS://rakuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'upper-case scheme is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'rakuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'missing scheme is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https:///x', null)$$, '22023', 'invalid affiliate url', 'missing host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://user:pw@rakuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'credentials are refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test@evil.example.test/x', null)$$, '22023', 'invalid affiliate url', 'user-info host spoofing is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test:443/x', null)$$, '22023', 'invalid affiliate url', 'a port is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/a b', null)$$, '22023', 'invalid affiliate url', 'a space is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', E'https://rakuten-aff.example.test/a\tb', null)$$, '22023', 'invalid affiliate url', 'a control character is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/x' || chr(10), null)$$, '22023', 'invalid affiliate url', 'a trailing newline is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://evil.example.test\@rakuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'a backslash is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten%2Daff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'percent-encoding in the host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/' || repeat('a', 2016), null)$$, '22023', 'invalid affiliate url', 'a 2049-character URL is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://192.0.2.1/x', null)$$, '22023', 'invalid affiliate url', 'an IP address host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://[2001:db8::1]/x', null)$$, '22023', 'invalid affiliate url', 'an IPv6 host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://räkuten-aff.example.test/x', null)$$, '22023', 'invalid affiliate url', 'a non-ASCII host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://RAKUTEN-AFF.example.test/x', null)$$, '22023', 'invalid affiliate url', 'an upper-case host is refused (no normalisation)');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test./x', null)$$, '22023', 'invalid affiliate url', 'a trailing-dot host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://xn--rkuten-aff-q5a.example.test/x', null)$$, '22023', 'affiliate url host is not allowed', 'an unlisted punycode host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test.evil.example.test/x', null)$$, '22023', 'affiliate url host is not allowed', 'a look-alike suffix host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://xrakuten-aff.example.test/x', null)$$, '22023', 'affiliate url host is not allowed', 'a look-alike prefix host is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://www.rakuten-aff.example.test/x', null)$$, '22023', 'affiliate url host is not allowed', 'a subdomain of an allowed host is refused (exact match)');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000003', 'https://rakuten-aff.example.test/x', null)$$, '22023', 'affiliate url host is not allowed', 'another provider''s host is refused (provider follows the retailer)');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000005', 'https://rakuten-aff.example.test/x', null)$$, '55000', null, 'archived sale is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-0000000000ff', 'https://rakuten-aff.example.test/x', null)$$, 'P0002', null, 'missing sale is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', null, null)$$, '22023', 'missing field', 'missing URL is refused');

reset role;
select is((select count(*)::int from public.sale_affiliate_links), 0, 'refused URLs saved nothing');

-- ============================================================
-- Admin: register, approve, enable (rakuten, sale 1)
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~', null)$$, 'admin: link registered');
select is((select url from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), 'https://rakuten-aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~', 'URL stored exactly as given');
select is((select row(provider, approval_status, is_enabled, approved_at is null, approved_by is null, created_by = updated_by and created_by = '00000000-0000-4000-8000-0000000a1a01')::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('rakuten', 'pending', false, true, true, true)::text, 'new link: provider from the retailer, pending, disabled, created by the admin');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/other', null)$$, '40001', null, 'second create for the same sale is refused as stale');
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, '55000', 'affiliate link is not approved', 'unapproved link cannot be enabled');
select throws_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at - interval '1 second' from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, '40001', null, 'stale approve is refused');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'pending link is not delivered');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'admin: link approved');
select is((select row(approval_status, is_enabled, approved_at is not null, approved_by = '00000000-0000-4000-8000-0000000a1a01')::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('approved', false, true, true)::text, 'approved, not yet enabled, approver recorded');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'approved but disabled link is not delivered');
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at - interval '1 second' from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, '40001', null, 'stale enable is refused');
-- Enabling without confirmation is refused and changes nothing.
insert into saved values ('link1_before_confirm', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'));
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, false)$$, '22023', 'enabling requires confirmation', 'enable with p_confirmed false is refused');
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, null)$$, '22023', 'enabling requires confirmation', 'enable with p_confirmed null is refused');
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true)$$, '22023', 'enabling requires confirmation', 'enable with p_confirmed omitted is refused (no unconfirmed version)');
select ok((select not is_enabled and updated_at = (select ts from saved where name = 'link1_before_confirm') from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), 'refused enables left the link unchanged');
reset role;
select is((select count(*)::int from private.affiliate_audit a join public.sale_affiliate_links l on l.id = a.sale_affiliate_link_id where l.sale_event_id = '30000000-0000-4000-8000-000000000001' and a.action = 'link_enable'), 0, 'refused enables wrote no audit row');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, 'admin: link enabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'all switches off: enabled link is not delivered');

-- ============================================================
-- Switches: one per provider and platform, and the master switch
-- ============================================================

select throws_ok($$select public.update_app_public_settings((select updated_at - interval '1 second' from public.app_public_settings), 'affiliate_rakuten_ios_enabled', true, true)$$, '40001', null, 'stale switch-on is refused');
select throws_ok($$select public.update_app_public_settings(null, 'affiliate_rakuten_ios_enabled', true, true)$$, '40001', null, 'switch-on without the loaded updated_at is refused');
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_rakuten_web_enabled', true, true)$$, '22023', 'unknown setting', 'unknown setting is refused');
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'updated_by', false)$$, '22023', 'unknown setting', 'a non-switch column cannot be set');
-- Switching on without confirmation is refused and changes nothing.
insert into saved values ('settings_before_confirm', (select updated_at from public.app_public_settings));
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_rakuten_ios_enabled', true, false)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed false is refused');
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_rakuten_ios_enabled', true, null)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed null is refused');
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_rakuten_ios_enabled', true)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed omitted is refused (no unconfirmed version)');
select ok((select not (affiliate_enabled or affiliate_rakuten_ios_enabled or affiliate_rakuten_android_enabled or affiliate_amazon_ios_enabled or affiliate_amazon_android_enabled or affiliate_qoo10_ios_enabled or affiliate_qoo10_android_enabled) and updated_at = (select ts from saved where name = 'settings_before_confirm') from public.app_public_settings), 'refused switch-ons left every switch off and the row unchanged');
reset role;
select is((select count(*)::int from private.affiliate_audit where action = 'setting_change'), 0, 'refused switch-ons wrote no audit row');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_rakuten_ios_enabled', true, true)$$, 'admin: rakuten iOS switched on');
select ok((select affiliate_rakuten_ios_enabled and not affiliate_enabled and not affiliate_rakuten_android_enabled and not affiliate_amazon_ios_enabled from public.app_public_settings), 'only that one switch changed');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'master switch off: not delivered');
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_enabled', true, true)$$, 'admin: master switch on');
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is((select url from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 'https://rakuten-aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~', 'anon: delivered on iOS, URL returned exactly as stored');
select is((select provider from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 'rakuten', 'anon: provider returned');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'android')), 0, 'anon: Android switch off, not delivered on Android');
select is((select count(*)::int from unnest(array['IOS', 'iOS', 'web', '', ' ios', 'ios ']) p, lateral public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', p)), 0, 'anon: unknown platforms get nothing');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', null)), 0, 'anon: null platform gets nothing');
select is((select count(*)::int from public.get_public_affiliate_link(null, 'ios')), 0, 'anon: null sale gets nothing');
select throws_ok($$select * from public.sale_affiliate_links$$, '42501', null, 'anon: direct read still denied with a live link');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1b01","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.sale_affiliate_links), 0, 'non-admin: RLS hides every link row');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 1, 'non-admin: public RPC delivers like anon');
reset role;

-- Amazon (sale 3): its own switches; rakuten's switches do not apply.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000003', 'https://amazon-aff.example.test/dp/X0?tag=aff-22', null)$$, 'admin: amazon link registered');
select is((select provider from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), 'amazon', 'amazon sale gets provider amazon');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'))$$, 'admin: amazon link approved');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), true, true)$$, 'admin: amazon link enabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000003', 'ios')), 0, 'amazon iOS off: rakuten iOS switch does not deliver amazon');
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_amazon_android_enabled', true, true)$$, 'admin: amazon Android switched on');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000003', 'android')), 1, 'amazon delivered on Android');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000003', 'ios')), 0, 'amazon still not on iOS');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'android')), 0, 'amazon Android switch does not deliver rakuten on Android');

-- Qoo10 (sale 4): registered but never approved.
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000004', 'https://qoo10-aff.example.test/item/1', null)$$, 'admin: qoo10 link registered');
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_qoo10_ios_enabled', true, true)$$, 'admin: qoo10 iOS switched on');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000004', 'ios')), 0, 'switches on but link unapproved: not delivered');

-- Stopping needs no fresh screen.
insert into saved values ('settings_before_stop', (select updated_at from public.app_public_settings));
select lives_ok($$select public.update_app_public_settings(null, 'affiliate_enabled', false)$$, 'master switch off without the loaded updated_at');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')) + (select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000003', 'android')), 0, 'master switch off: nothing delivered');
select throws_ok($$select public.update_app_public_settings((select ts from saved where name = 'settings_before_stop'), 'affiliate_enabled', true, true)$$, '40001', null, 'switching back on from the pre-stop screen is refused as stale');
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_enabled', true, true)$$, 'master switch on again with a fresh screen');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 1, 'delivered again');

-- ============================================================
-- Sale and retailer state
-- ============================================================

-- Unpublished sale (sale 2, pending review): approval and enabling are
-- possible, delivery is not. A 2048-character URL is accepted unchanged.
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000002', 'https://rakuten-aff.example.test/' || repeat('b', 2015), null)$$, 'admin: 2048-character URL accepted');
select is((select char_length(url) from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000002'), 2048, '2048-character URL kept whole');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000002'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000002'))$$, 'admin: unpublished sale link approved');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000002'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000002'), true, true)$$, 'admin: unpublished sale link enabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000002', 'ios')), 0, 'unpublished sale: not delivered');

-- Sale archived after its link was enabled (sale 6).
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000006', 'https://rakuten-aff.example.test/hgc/6/', null)$$, 'admin: sale 6 link registered');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000006'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000006'))$$, 'admin: sale 6 link approved');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000006'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000006'), true, true)$$, 'admin: sale 6 link enabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000006', 'ios')), 1, 'sale 6 delivered while published');
reset role;

update public.sale_events set status = 'archived' where id = '30000000-0000-4000-8000-000000000006';
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000006', 'ios')), 0, 'archived sale: not delivered');

update public.retailers set is_active = false where slug = 'rakuten';
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'inactive retailer: not delivered');
update public.retailers set is_active = true where slug = 'rakuten';
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 1, 'retailer active again: delivered');

-- ============================================================
-- Disable, URL change, revoke
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;

insert into saved values ('link1_before_disable', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'));
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), null, false)$$, 'disable needs no loaded updated_at');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'disabled link: not delivered');
select throws_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select ts from saved where name = 'link1_before_disable'), true, true)$$, '40001', null, 're-enabling from the pre-disable screen is refused as stale');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, 're-enabled with a fresh screen');

-- Saving the same URL changes nothing.
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'saving the same URL is accepted');
select is((select row(approval_status, is_enabled)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('approved', true)::text, 'same URL keeps the approval');

insert into saved values ('link1_before_change', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'));
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/new/', (select updated_at - interval '1 second' from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, '40001', null, 'stale URL change is refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/new/', null)$$, '40001', null, 'URL change without the loaded updated_at is refused');
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/new/', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'admin: URL changed');
select is((select row(url, approval_status, is_enabled, approved_at is null, approved_by is null)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('https://rakuten-aff.example.test/hgc/new/', 'pending', false, true, true)::text, 'URL change resets approval and enabling');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'changed URL is not delivered until approved again');
select throws_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select ts from saved where name = 'link1_before_change'))$$, '40001', null, 'approving from the pre-change screen is refused (would approve an unseen URL)');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'new URL approved');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, 'new URL enabled');
select is((select url from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 'https://rakuten-aff.example.test/hgc/new/', 'new URL delivered');

select lives_ok($$select public.revoke_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'revoke needs no loaded updated_at');
select is((select row(approval_status, is_enabled, approved_at is null)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('pending', false, true)::text, 'revoked: pending and disabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'revoked link: not delivered');
select lives_ok($$select public.revoke_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'revoking again is harmless');
select throws_ok($$select public.revoke_sale_affiliate_link('30000000-0000-4000-8000-0000000000ff')$$, 'P0002', null, 'revoking a missing link is refused');

-- Re-approve and enable for the mapping test.
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, 'approved again after revoke');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), true, true)$$, 'enabled again after revoke');

-- Old host (sale 7): delivered, then the host is removed.
select lives_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000007', 'https://old-aff.example.test/r/7', null)$$, 'admin: link on the old host registered');
select lives_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000007'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000007'))$$, 'admin: old-host link approved');
select lives_ok($$select public.set_sale_affiliate_link_enabled((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000007'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000007'), true, true)$$, 'admin: old-host link enabled');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000007', 'ios')), 1, 'old-host link delivered');
reset role;

delete from private.affiliate_allowed_hosts where host = 'old-aff.example.test';
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000007', 'ios')), 0, 'host removed: not delivered');
select is((select row(approval_status, is_enabled)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000007'), row('pending', false)::text, 'host removed: approval withdrawn');
insert into private.affiliate_allowed_hosts (provider, host) values ('rakuten', 'old-aff.example.test');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000007', 'ios')), 0, 'host added back: link is not revived');
select is((select row(approval_status, is_enabled)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('approved', true)::text, 'removing another host left sale 1 approved');

-- Provider mapping moved to another retailer: rakuten approvals are withdrawn
-- and cannot be given again while the mapping does not match.
update private.affiliate_provider_retailers set retailer_id = (select id from public.retailers where slug = 'aff-test-shop') where provider = 'rakuten';
select is((select row(approval_status, is_enabled)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), row('pending', false)::text, 'mapping changed: rakuten approval withdrawn');
select is((select row(approval_status, is_enabled)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), row('approved', true)::text, 'mapping changed: other providers untouched');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.approve_sale_affiliate_link((select id from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'), (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, '22023', 'provider does not match the retailer', 'provider and retailer mismatch: approval refused');
select throws_ok($$select public.upsert_sale_affiliate_link('30000000-0000-4000-8000-000000000001', 'https://rakuten-aff.example.test/hgc/again/', (select updated_at from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000001'))$$, '22023', 'retailer has no affiliate provider', 'retailer without a provider: saving refused');
reset role;

update private.affiliate_provider_retailers set retailer_id = (select id from public.retailers where slug = 'rakuten') where provider = 'rakuten';
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000001', 'ios')), 0, 'mapping restored: old approval is not revived');

-- ============================================================
-- Audit history
-- ============================================================

select is((select string_agg(a.action, ',' order by a.id) from private.affiliate_audit a join public.sale_affiliate_links l on l.id = a.sale_affiliate_link_id where l.sale_event_id = '30000000-0000-4000-8000-000000000001'),
  'link_create,link_approve,link_enable,link_disable,link_enable,link_url_change,link_revoke,link_disable,link_approve,link_enable,link_revoke,link_disable,link_approve,link_enable,link_revoke,link_disable',
  'sale 1: every link operation recorded in order');
select ok((select bool_and(a.actor_user_id = '00000000-0000-4000-8000-0000000a1a01') from private.affiliate_audit a join public.sale_affiliate_links l on l.id = a.sale_affiliate_link_id where l.sale_event_id = '30000000-0000-4000-8000-000000000001' and a.id < (select max(b.id) - 1 from private.affiliate_audit b where b.sale_affiliate_link_id = a.sale_affiliate_link_id)), 'admin operations record the admin as actor');
select is((select row(a.url_host, a.url_sha256)::text from private.affiliate_audit a join public.sale_affiliate_links l on l.id = a.sale_affiliate_link_id where l.sale_event_id = '30000000-0000-4000-8000-000000000001' and a.action = 'link_create'),
  row('rakuten-aff.example.test', encode(sha256(convert_to('https://rakuten-aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~', 'UTF8')), 'hex'))::text,
  'audit keeps the host and a hash, not the URL');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'affiliate_audit' and column_name in ('url', 'old_data', 'new_data')), 'audit has no URL or row-copy column');
select is((select string_agg(a.setting_name || ':' || a.old_value::text || '>' || a.new_value::text, ',' order by a.id) from private.affiliate_audit a where a.action = 'setting_change'),
  'affiliate_rakuten_ios_enabled:false>true,affiliate_enabled:false>true,affiliate_amazon_android_enabled:false>true,affiliate_qoo10_ios_enabled:false>true,affiliate_enabled:true>false,affiliate_enabled:false>true',
  'every switch change recorded, one row each');
select ok((select bool_and(a.actor_user_id = '00000000-0000-4000-8000-0000000a1a01') from private.affiliate_audit a where a.action = 'setting_change'), 'switch changes record the admin as actor');
select is((select updated_by from public.app_public_settings), '00000000-0000-4000-8000-0000000a1a01'::uuid, 'settings keep the last admin (owner-only column)');

-- ============================================================
-- Existing data and functions unaffected
-- ============================================================

select is((select count(*)::int from public.sale_events e join sales_before b using (id) where e.source_url is distinct from b.source_url or e.source_checked_at is distinct from b.source_checked_at), 0, 'official source URLs unchanged');
select is((select count(*)::int from public.sale_events e join sales_before b using (id) where e.status is distinct from b.status and e.id <> '30000000-0000-4000-8000-000000000006'), 0, 'no sale status changed by affiliate operations');
select is((select count(*)::int from public.sale_event_audit where sale_event_id::text like '30000000-%'), (select n from sale_audit_before) + 1, 'sale audit gained only the fixture archive of sale 6');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000a1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.update_sale_event('30000000-0000-4000-8000-000000000003', (select updated_at from public.sale_events where id = '30000000-0000-4000-8000-000000000003'), true, 'Aff Amazon Edited', null, '2027-09-06 00:00+09', '2027-09-07 00:00+09', true, 'https://www.amazon.co.jp/events/aff3', '2027-08-20 10:00+09')$$, 'existing sale editing still works on a sale with a link');
select is((select row(approval_status, is_enabled, url)::text from public.sale_affiliate_links where sale_event_id = '30000000-0000-4000-8000-000000000003'), row('approved', true, 'https://amazon-aff.example.test/dp/X0?tag=aff-22')::text, 'editing the sale leaves its link untouched');
select is((select count(*)::int from public.get_public_affiliate_link('30000000-0000-4000-8000-000000000003', 'android')), 1, 'edited published sale still delivered');
reset role;

select * from finish();
rollback;
