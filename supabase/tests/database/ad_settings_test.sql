-- pgTAP tests for the ad delivery switches (20261228090000_ad_settings.sql):
-- public.get_public_ad_settings, public.update_app_ad_settings,
-- public.admin_get_ad_settings and private.ad_settings_audit. Everything runs
-- inside one transaction and is rolled back. Only synthetic users are used.
-- Values the client roles cannot read are checked in the owner context.

begin;

create extension if not exists pgtap with schema extensions;

select plan(123);

-- ============================================================
-- Structure, privileges and initial state
-- ============================================================

select ok((select data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false' from information_schema.columns where table_schema = 'public' and table_name = 'app_public_settings' and column_name = 'ads_enabled'), 'ads_enabled: boolean not null default false');
select ok((select data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false' from information_schema.columns where table_schema = 'public' and table_name = 'app_public_settings' and column_name = 'ads_ios_enabled'), 'ads_ios_enabled: boolean not null default false');
select ok((select data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false' from information_schema.columns where table_schema = 'public' and table_name = 'app_public_settings' and column_name = 'ads_android_enabled'), 'ads_android_enabled: boolean not null default false');
select has_table('private', 'ad_settings_audit', 'ad history is in schema private');
select ok((select relrowsecurity from pg_class where oid = 'private.ad_settings_audit'::regclass), 'ad history: RLS enabled');

select is((select count(*)::int from public.app_public_settings), 1, 'still exactly one settings row');
select ok((select not (ads_enabled or ads_ios_enabled or ads_android_enabled) from public.app_public_settings), 'every ads switch starts off');
select ok((select not (affiliate_enabled or affiliate_rakuten_ios_enabled or affiliate_rakuten_android_enabled or affiliate_amazon_ios_enabled or affiliate_amazon_android_enabled or affiliate_qoo10_ios_enabled or affiliate_qoo10_android_enabled) from public.app_public_settings), 'the affiliate switches are unchanged (all off)');
select is((select count(*)::int from private.ad_settings_audit), 0, 'the migration writes no ad history');

create temporary table ad_rpcs (sig regprocedure);
insert into ad_rpcs values
  ('public.get_public_ad_settings(text)'),
  ('public.update_app_ad_settings(timestamptz, text, boolean, boolean)'),
  ('public.admin_get_ad_settings()');

select function_returns('public', 'get_public_ad_settings', array['text']::name[], 'boolean', 'public RPC returns one boolean');
select function_returns('public', 'admin_get_ad_settings', array[]::name[], 'jsonb', 'admin read returns jsonb');
select ok((select count(*) = 3 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p join ad_rpcs r on r.sig = p.oid), 'RPCs: SECURITY DEFINER with empty search_path');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'private.log_app_ad_settings_change()'::regprocedure), 'history trigger function: SECURITY DEFINER with empty search_path');
select is((select provolatile::text from pg_proc where oid = 'public.get_public_ad_settings(text)'::regprocedure), 's', 'public RPC is STABLE');
select is((select provolatile::text from pg_proc where oid = 'public.admin_get_ad_settings()'::regprocedure), 's', 'admin read is STABLE');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('get_public_ad_settings', 'update_app_ad_settings', 'admin_get_ad_settings')), 3, 'exactly one version of each RPC (no overload)');
select ok(to_regprocedure('public.update_app_ad_settings(timestamptz, text, boolean)') is null, 'no switch-on version without p_confirmed');
select ok(not exists (select 1 from pg_proc p join ad_rpcs r on r.sig = p.oid, aclexplode(p.proacl) a where a.grantee = 0), 'RPCs: no PUBLIC execute');
select ok(has_function_privilege('anon', 'public.get_public_ad_settings(text)', 'execute') and has_function_privilege('authenticated', 'public.get_public_ad_settings(text)', 'execute'), 'anon and authenticated may call the public RPC');
select ok(not has_function_privilege('anon', 'public.update_app_ad_settings(timestamptz, text, boolean, boolean)', 'execute') and not has_function_privilege('anon', 'public.admin_get_ad_settings()', 'execute'), 'anon cannot call the admin RPCs');
select ok(has_function_privilege('authenticated', 'public.update_app_ad_settings(timestamptz, text, boolean, boolean)', 'execute') and has_function_privilege('authenticated', 'public.admin_get_ad_settings()', 'execute'), 'authenticated may call the admin RPCs (admin checked inside)');
select ok(not has_function_privilege('service_role', 'public.update_app_ad_settings(timestamptz, text, boolean, boolean)', 'execute') and not has_function_privilege('service_role', 'public.admin_get_ad_settings()', 'execute'), 'service_role has no execute grant on the admin RPCs');
select ok(not has_function_privilege('anon', 'private.log_app_ad_settings_change()', 'execute') and not has_function_privilege('authenticated', 'private.log_app_ad_settings_change()', 'execute'), 'history trigger function: no client execute');
select ok((select prosrc !~* '\m(insert|update|delete|truncate|execute|merge|copy)\M' from pg_proc where oid = 'public.admin_get_ad_settings()'::regprocedure), 'admin read: no write or dynamic SQL');
select ok((select prosrc !~* 'to_jsonb|row_to_json|affiliate|updated_by' from pg_proc where oid = 'public.admin_get_ad_settings()'::regprocedure), 'admin read converts no whole row and returns no affiliate data or updated_by');
select ok((select prosrc !~* '\m(insert|update|delete|execute)\M|affiliate|audit|admin_users|updated_by' from pg_proc where oid = 'public.get_public_ad_settings(text)'::regprocedure), 'public RPC reads only the ads switches');
select ok(exists (select 1 from pg_trigger where tgrelid = 'public.app_public_settings'::regclass and tgname = 'app_public_settings_91_ads_audit' and not tgisinternal), 'history trigger is installed after the affiliate audit trigger');

select ok(not (select bool_or(has_column_privilege(rl, 'public.app_public_settings', c, priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['ads_enabled', 'ads_ios_enabled', 'ads_android_enabled']) c, unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) priv), 'ads columns: no client column privilege');
select ok(not has_table_privilege('anon', 'public.app_public_settings', 'SELECT') and not has_table_privilege('authenticated', 'public.app_public_settings', 'SELECT'), 'settings: still no table-level SELECT');
select ok(not (select bool_or(has_table_privilege(rl, 'public.app_public_settings', priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) priv), 'settings: still no client write privilege');
select ok(has_column_privilege('anon', 'public.app_public_settings', 'affiliate_enabled', 'SELECT') and has_column_privilege('anon', 'public.app_public_settings', 'updated_at', 'SELECT') and not has_column_privilege('anon', 'public.app_public_settings', 'updated_by', 'SELECT'), 'existing affiliate column grants unchanged');
select ok(not (select bool_or(has_table_privilege(rl, 'private.ad_settings_audit', priv)) from unnest(array['anon', 'authenticated']) rl, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) priv), 'ad history: no client privilege');

-- ============================================================
-- Fixtures (owner context)
-- ============================================================

insert into auth.users (id, email, aud, role)
values
  ('00000000-0000-4000-8000-0000000c1a01', 'ads-admin@example.invalid', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000c1b01', 'ads-user@example.invalid', 'authenticated', 'authenticated');
insert into public.admin_users (user_id) values ('00000000-0000-4000-8000-0000000c1a01');

create temporary table saved (name text primary key, ts timestamptz);
create temporary table got (label text primary key, doc jsonb);
grant select, insert on saved, got to authenticated;

-- ============================================================
-- Delivery rule: all eight combinations, iOS and Android, as anon
-- ============================================================

update public.app_public_settings set ads_enabled = false, ads_ios_enabled = false, ads_android_enabled = false;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master off, iOS off, Android off: neither');
reset role;

update public.app_public_settings set ads_enabled = false, ads_ios_enabled = true, ads_android_enabled = false;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master off, iOS on, Android off: neither (master stops iOS)');
reset role;

update public.app_public_settings set ads_enabled = false, ads_ios_enabled = false, ads_android_enabled = true;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master off, iOS off, Android on: neither (master stops Android)');
reset role;

update public.app_public_settings set ads_enabled = false, ads_ios_enabled = true, ads_android_enabled = true;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master off, both platforms on: neither');
reset role;

update public.app_public_settings set ads_enabled = true, ads_ios_enabled = false, ads_android_enabled = false;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master on, both platforms off: neither');
reset role;

update public.app_public_settings set ads_enabled = true, ads_ios_enabled = true, ads_android_enabled = false;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[true, false], 'master on, iOS on, Android off: iOS only');
reset role;

update public.app_public_settings set ads_enabled = true, ads_ios_enabled = false, ads_android_enabled = true;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, true], 'master on, iOS off, Android on: Android only');
reset role;

update public.app_public_settings set ads_enabled = true, ads_ios_enabled = true, ads_android_enabled = true;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[true, true], 'master on, both platforms on: both');

-- Everything on: only the two exact platform names are true.
select is(public.get_public_ad_settings('web'), false, 'an unsupported platform is false');
select is(public.get_public_ad_settings(null), false, 'a null platform is false');
select is(public.get_public_ad_settings(''), false, 'an empty platform is false');
select is(public.get_public_ad_settings('IOS'), false, 'platform names are exact (no case folding)');
select is(public.get_public_ad_settings(' ios'), false, 'platform names are exact (no trimming)');
select is(public.get_public_ad_settings('ios;android'), false, 'a combined value is false');
select throws_ok($$select ads_enabled from public.app_public_settings$$, '42501', null, 'anon: the ads columns themselves are not readable');
select throws_ok($$update public.app_public_settings set ads_enabled = false$$, '42501', null, 'anon: direct write denied');
select throws_ok($$select * from private.ad_settings_audit$$, '42501', null, 'anon: ad history denied');
select throws_ok($$select public.update_app_ad_settings(now(), 'ads_enabled', false)$$, '42501', null, 'anon: switch RPC denied');
select throws_ok($$select public.admin_get_ad_settings()$$, '42501', null, 'anon: admin read denied');
reset role;

-- A signed-in user who is not an admin may read the public result too.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1b01","role":"authenticated"}', true);
set local role authenticated;
select is(public.get_public_ad_settings('android'), true, 'non-admin: public RPC readable');
reset role;

-- ============================================================
-- No settings row, or a row that cannot be valid: no ads
-- ============================================================

create temporary table settings_copy as select * from public.app_public_settings;
delete from public.app_public_settings;
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'no settings row: no ads on either platform');
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1a01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.update_app_ad_settings(null, 'ads_enabled', false)$$, 'P0002', 'settings not found', 'admin: no settings row is reported, not created');
select is((select public.admin_get_ad_settings() -> 'settings'), 'null'::jsonb, 'admin read: settings is null without a row');
reset role;
insert into public.app_public_settings select * from settings_copy;
select is((select count(*)::int from public.app_public_settings), 1, 'settings row restored');

select throws_ok($$insert into public.app_public_settings (id) values (2)$$, '23514', null, 'a second settings row cannot exist');
select throws_ok($$update public.app_public_settings set ads_enabled = null$$, '23502', null, 'an ads switch cannot be null');
select throws_ok($$update public.app_public_settings set ads_ios_enabled = null$$, '23502', null, 'the iOS switch cannot be null');
select throws_ok($$update public.app_public_settings set ads_android_enabled = null$$, '23502', null, 'the Android switch cannot be null');

-- ============================================================
-- Not an admin
-- ============================================================

update public.app_public_settings set ads_enabled = false, ads_ios_enabled = false, ads_android_enabled = false;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1b01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', true, true)$$, '42501', 'insufficient privilege', 'non-admin: confirmed switch-on denied');
select throws_ok($$select public.update_app_ad_settings(null, 'ads_enabled', false)$$, '42501', 'insufficient privilege', 'non-admin: switch-off denied');
select throws_ok($$select public.admin_get_ad_settings()$$, '42501', 'insufficient privilege', 'non-admin: admin read denied');
select throws_ok($$update public.app_public_settings set ads_enabled = true$$, '42501', null, 'non-admin: direct write denied');
select throws_ok($$select ads_ios_enabled from public.app_public_settings$$, '42501', null, 'non-admin: ads columns not readable');
select throws_ok($$select * from private.ad_settings_audit$$, '42501', null, 'non-admin: ad history denied');
select throws_ok($$insert into private.ad_settings_audit (setting_name, old_value, new_value) values ('ads_enabled', false, true)$$, '42501', null, 'non-admin: ad history cannot be written');
reset role;
select ok((select not (ads_enabled or ads_ios_enabled or ads_android_enabled) from public.app_public_settings), 'nothing changed by the refused calls');

-- ============================================================
-- Admin: refused input
-- ============================================================

create temporary table audit_before as
select (select count(*)::int from private.ad_settings_audit) as ads,
       (select coalesce(max(id), 0) from private.ad_settings_audit) as ads_max_id,
       (select count(*)::int from private.affiliate_audit) as affiliate;
grant select on audit_before to authenticated;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1a01","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$update public.app_public_settings set ads_enabled = true$$, '42501', null, 'admin: direct write denied (RPC only)');
select throws_ok($$select ads_enabled from public.app_public_settings$$, '42501', null, 'admin: ads columns not readable directly (admin read only)');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'affiliate_enabled', true, true)$$, '22023', 'unknown setting', 'an affiliate switch cannot be changed through the ads RPC');
select throws_ok($$select public.update_app_ad_settings(null, 'affiliate_rakuten_ios_enabled', false)$$, '22023', 'unknown setting', 'not even switched off');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'updated_by', false)$$, '22023', 'unknown setting', 'a non-switch column cannot be set');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_web_enabled', true, true)$$, '22023', 'unknown setting', 'an unknown platform switch is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), '', true, true)$$, '22023', 'unknown setting', 'an empty setting name is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ADS_ENABLED', true, true)$$, '22023', 'unknown setting', 'setting names are exact');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), null, true, true)$$, '22023', 'missing field', 'a null setting name is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', null, true)$$, '22023', 'missing field', 'a null value is refused');
select throws_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'ads_enabled', true, true)$$, '22023', 'unknown setting', 'the affiliate RPC still refuses the ads switches (on)');
select throws_ok($$select public.update_app_public_settings(null, 'ads_ios_enabled', false)$$, '22023', 'unknown setting', 'the affiliate RPC still refuses the ads switches (off)');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', true, false)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed false is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', true, null)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed null is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', true)$$, '22023', 'enabling requires confirmation', 'switch-on with p_confirmed omitted is refused');
select throws_ok($$select public.update_app_ad_settings((select updated_at - interval '1 second' from public.app_public_settings), 'ads_ios_enabled', true, true)$$, '40001', null, 'stale switch-on is refused');
select throws_ok($$select public.update_app_ad_settings(null, 'ads_ios_enabled', true, true)$$, '40001', null, 'switch-on without the loaded updated_at is refused');
reset role;
select ok((select not (ads_enabled or ads_ios_enabled or ads_android_enabled) from public.app_public_settings), 'nothing changed by the refused input');
select is((select count(*)::int from private.ad_settings_audit), (select ads from audit_before), 'refused calls write no ad history');

-- ============================================================
-- Admin: switching on and off
-- ============================================================

insert into saved values ('start', (select updated_at from public.app_public_settings));

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_ios_enabled', true, true)$$, 'admin: iOS switched on');
select is(public.get_public_ad_settings('ios'), false, 'iOS on but master off: still no ads');
select lives_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_enabled', true, true)$$, 'admin: master switched on');
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[true, false], 'master and iOS on: iOS only (platforms independent)');
select lives_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_android_enabled', true, true)$$, 'admin: Android switched on');
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[true, true], 'both platforms delivered');
select lives_ok($$select public.update_app_ad_settings((select updated_at from public.app_public_settings), 'ads_android_enabled', true, true)$$, 'switching on what is already on succeeds');
insert into saved values ('before_stop', (select updated_at from public.app_public_settings));
select lives_ok($$select public.update_app_ad_settings(null, 'ads_android_enabled', false)$$, 'Android switched off without the loaded version');
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[true, false], 'Android off leaves iOS delivered');
select lives_ok($$select public.update_app_ad_settings(null, 'ads_enabled', false)$$, 'master switched off without the loaded version (the stop)');
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'master off stops iOS although its switch is on');
select lives_ok($$select public.update_app_ad_settings(null, 'ads_enabled', false)$$, 'switching off what is already off succeeds');
select throws_ok($$select public.update_app_ad_settings((select ts from saved where name = 'before_stop'), 'ads_enabled', true, true)$$, '40001', null, 'switching back on from the pre-stop screen is refused as stale');
insert into got values ('admin_read', public.admin_get_ad_settings());
insert into saved values ('admin_read', (select updated_at from public.app_public_settings));
reset role;

-- ============================================================
-- History: accurate and consistent with the switches
-- ============================================================

select is(
  (select string_agg(setting_name || ':' || old_value || '>' || new_value, ',' order by id)
     from private.ad_settings_audit where id > (select ads_max_id from audit_before)),
  'ads_ios_enabled:false>true,ads_enabled:false>true,ads_android_enabled:false>true,ads_android_enabled:true>false,ads_enabled:true>false',
  'exactly one history row per real change, in order (none for no-op calls)');
select is((select count(*)::int from private.ad_settings_audit), (select ads from audit_before) + 5, 'five history rows for five changes');
select ok((select bool_and(actor_user_id = '00000000-0000-4000-8000-0000000c1a01') from (select actor_user_id from private.ad_settings_audit order by id desc limit 5) a), 'each row records the admin as the actor');
select ok((select bool_and(created_at is not null and created_at >= (select ts from saved where name = 'start')) from (select created_at from private.ad_settings_audit order by id desc limit 5) a), 'each row records when it happened');
select ok((select bool_and(a.new_value = case a.setting_name when 'ads_enabled' then s.ads_enabled when 'ads_ios_enabled' then s.ads_ios_enabled else s.ads_android_enabled end)
             from (select distinct on (setting_name) setting_name, new_value from private.ad_settings_audit order by setting_name, id desc) a, public.app_public_settings s), 'the latest history value of each switch equals the switch');
select ok((select not ads_enabled and ads_ios_enabled and not ads_android_enabled from public.app_public_settings), 'final switches: master off, iOS on, Android off');
select is((select updated_by from public.app_public_settings), '00000000-0000-4000-8000-0000000c1a01'::uuid, 'the row records the admin as the last updater');
select ok((select updated_at > (select ts from saved where name = 'start') from public.app_public_settings), 'the row version moved on');
select is((select count(*)::int from private.affiliate_audit), (select affiliate from audit_before), 'ads changes write nothing to the affiliate history');
select ok((select not (affiliate_enabled or affiliate_rakuten_ios_enabled or affiliate_rakuten_android_enabled or affiliate_amazon_ios_enabled or affiliate_amazon_android_enabled or affiliate_qoo10_ios_enabled or affiliate_qoo10_android_enabled) from public.app_public_settings), 'ads changes leave the affiliate switches unchanged');

select throws_ok($$insert into private.ad_settings_audit (setting_name, old_value, new_value) values ('affiliate_enabled', false, true)$$, '23514', null, 'history accepts only the ads switch names');
select throws_ok($$insert into private.ad_settings_audit (setting_name, old_value, new_value) values ('ads_enabled', true, true)$$, '23514', null, 'history accepts only real changes');

-- A change made outside the RPC (owner context, no signed-in actor) is still recorded.
select set_config('request.jwt.claims', '', true);
update public.app_public_settings set ads_android_enabled = true;
select ok((select setting_name = 'ads_android_enabled' and not old_value and new_value and actor_user_id is null from private.ad_settings_audit order by id desc limit 1), 'a direct owner change is recorded too, with no actor');
update public.app_public_settings set ads_android_enabled = false;

-- ============================================================
-- Admin read
-- ============================================================

select is((select doc -> 'settings' from got where label = 'admin_read'),
  jsonb_build_object('ads_enabled', false, 'ads_ios_enabled', true, 'ads_android_enabled', false, 'updated_at', (select ts from saved where name = 'admin_read')),
  'admin read: settings exactly as stored at the time');
select ok((select (select array_agg(k order by k) from jsonb_object_keys(doc) k) = array['recent_audit', 'settings'] from got where label = 'admin_read'), 'admin read: only settings and recent_audit');
select ok((select (select array_agg(k order by k) from jsonb_object_keys(doc -> 'recent_audit' -> 0) k) = array['actor_user_id_prefix', 'created_at', 'new_value', 'old_value', 'setting_name'] from got where label = 'admin_read'), 'admin read: history rows carry only the shown fields');
select is((select doc -> 'recent_audit' -> 0 ->> 'actor_user_id_prefix' from got where label = 'admin_read'), '00000000', 'admin read: actor is the 8-character prefix only');
select is((select doc -> 'recent_audit' -> 0 ->> 'setting_name' from got where label = 'admin_read'), 'ads_enabled', 'admin read: newest history row first');
select ok((select jsonb_array_length(doc -> 'recent_audit') between 1 and 20 from got where label = 'admin_read'), 'admin read: at most 20 history rows');

-- ============================================================
-- Independence from the affiliate switches
-- ============================================================

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000c1a01","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$select public.update_app_public_settings((select updated_at from public.app_public_settings), 'affiliate_enabled', true, true)$$, 'admin: affiliate master switched on');
reset role;
select ok((select not ads_enabled and ads_ios_enabled and not ads_android_enabled from public.app_public_settings), 'an affiliate change leaves the ads switches unchanged');
select is((select count(*)::int from private.ad_settings_audit), (select ads from audit_before) + 7, 'an affiliate change writes no ad history');
set local role anon;
select is(array[public.get_public_ad_settings('ios'), public.get_public_ad_settings('android')], array[false, false], 'affiliate master on does not turn ads on');
reset role;

select * from finish();
rollback;
