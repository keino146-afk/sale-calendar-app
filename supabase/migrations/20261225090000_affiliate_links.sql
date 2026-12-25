-- Affiliate links (monetization roadmap 2, database only).
--
-- A sale may have one affiliate link next to its official source URL. The
-- official URL (public.sale_events.source_url) is not touched: an app uses
-- the affiliate link only when the public RPC below returns it, and falls
-- back to the official URL otherwise.
--
--   public.sale_affiliate_links   one link per sale: registered, approved and
--                                 enabled in three separate admin steps
--   public.app_public_settings    one typed row of delivery switches
--   private.affiliate_provider_retailers  which retailer each provider is for
--   private.affiliate_allowed_hosts       exact hosts a link may start on
--   private.affiliate_audit       history of every link and switch change
--
-- Everything starts switched off, and no host is allowed yet, so no link can
-- even be saved until a host is approved in a separate migration.
--
-- The stored URL is the one the affiliate programme issued, kept exactly as
-- given: it is validated, never normalised, rebuilt or shortened. The host
-- check only covers the first page the link opens; it says nothing about
-- where redirects end or whether a referral is credited.
--
-- Writes go only through the admin RPCs (private.is_admin() is checked
-- first). Clients have no INSERT, UPDATE or DELETE privilege on any of these
-- tables, admins included. The public reads one link at a time through
-- public.get_public_affiliate_link, which applies every delivery condition.

-- ============================================================
-- Tables
-- ============================================================

create table public.sale_affiliate_links (
  id uuid primary key default gen_random_uuid(),
  -- Sales are never deleted (they are archived), and sale_event_audit
  -- already restricts deletes, so RESTRICT changes no existing operation.
  sale_event_id uuid not null references public.sale_events (id) on delete restrict,
  provider text not null,
  url text not null,
  approval_status text not null default 'pending',
  is_enabled boolean not null default false,
  approved_at timestamptz null,
  approved_by uuid null,
  created_by uuid null,
  updated_by uuid null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),

  constraint sale_affiliate_links_one_per_sale unique (sale_event_id),
  constraint sale_affiliate_links_provider_valid check (provider in ('rakuten', 'amazon', 'qoo10')),
  constraint sale_affiliate_links_url_shape check (
    pg_catalog.char_length(url) <= 2048 and url ~ '^https://[a-z0-9.-]+([/?#]|$)'
  ),
  constraint sale_affiliate_links_approval_valid check (approval_status in ('pending', 'approved')),
  constraint sale_affiliate_links_approval_consistent check (
    (approval_status = 'approved') = (approved_at is not null)
    and (approval_status = 'approved' or approved_by is null)
  ),
  -- A link that is not approved can never be enabled.
  constraint sale_affiliate_links_enabled_needs_approval check (not is_enabled or approval_status = 'approved')
);

-- One typed row. Each provider and platform pair has its own switch, so
-- turning on one pair never turns on another, and affiliate_enabled stops
-- them all. A missing row means everything is off.
create table public.app_public_settings (
  id smallint primary key default 1,
  affiliate_enabled boolean not null default false,
  affiliate_rakuten_ios_enabled boolean not null default false,
  affiliate_rakuten_android_enabled boolean not null default false,
  affiliate_amazon_ios_enabled boolean not null default false,
  affiliate_amazon_android_enabled boolean not null default false,
  affiliate_qoo10_ios_enabled boolean not null default false,
  affiliate_qoo10_android_enabled boolean not null default false,
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  -- Admin only: no client role may read this column.
  updated_by uuid null,

  constraint app_public_settings_single_row check (id = 1)
);

-- Which retailer each provider serves (by the retailer's id, so a renamed
-- slug changes nothing). Changing or removing a row withdraws the approval
-- of that provider's links (see the trigger below).
create table private.affiliate_provider_retailers (
  provider text primary key,
  retailer_id uuid not null unique references public.retailers (id) on delete restrict,

  constraint affiliate_provider_retailers_provider_valid check (provider in ('rakuten', 'amazon', 'qoo10'))
);

-- Exact hosts a provider's link may start on. Empty here on purpose: the
-- real hosts are added in a later migration once confirmed from the
-- provider's own documentation. Removing a host withdraws the approval of
-- links on it.
create table private.affiliate_allowed_hosts (
  provider text not null,
  host text not null,

  primary key (provider, host),
  constraint affiliate_allowed_hosts_provider_valid check (provider in ('rakuten', 'amazon', 'qoo10'))
);

-- Operation history. No full URL is kept: only its host and a SHA-256 of
-- the exact stored value, enough to tell which URL was approved.
create table private.affiliate_audit (
  id bigint generated always as identity primary key,
  action text not null,
  actor_user_id uuid null,
  sale_affiliate_link_id uuid null,
  sale_event_id uuid null,
  provider text null,
  url_host text null,
  url_sha256 text null,
  setting_name text null,
  old_value boolean null,
  new_value boolean null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),

  constraint affiliate_audit_action_valid check (action in (
    'link_create', 'link_url_change', 'link_approve', 'link_revoke',
    'link_enable', 'link_disable', 'setting_change'
  )),
  constraint affiliate_audit_target check (
    (action = 'setting_change'
      and setting_name is not null and old_value is not null and new_value is not null
      and sale_affiliate_link_id is null)
    or (action <> 'setting_change'
      and sale_affiliate_link_id is not null and sale_event_id is not null and setting_name is null)
  )
);

create index affiliate_audit_link_idx on private.affiliate_audit (sale_affiliate_link_id, id);

-- ============================================================
-- Validation helpers (SECURITY INVOKER; only called from the RPCs below)
-- ============================================================

-- The host of an acceptable link URL, or null. The URL is only inspected,
-- never changed. Accepted: printable ASCII only, "https://" in lower case,
-- then a host of lower-case letters, digits, dots and hyphens (so no
-- user info "@", no port ":", no percent-encoding, no IPv6 brackets), at
-- least two labels, no all-numeric last label (no IPv4-style hosts), then
-- the end of the URL or "/", "?" or "#". No whitespace, control character
-- or backslash anywhere.
create function private.affiliate_url_host(p_url text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_host text;
begin
  if p_url is null or pg_catalog.char_length(p_url) > 2048 then
    return null;
  end if;
  if pg_catalog.octet_length(p_url) <> pg_catalog.char_length(p_url)
     or p_url ~ '[[:space:][:cntrl:]]'
     or pg_catalog.strpos(p_url, pg_catalog.chr(92)) > 0 then
    return null;
  end if;
  if pg_catalog.substr(p_url, 1, 8) <> 'https://' then
    return null;
  end if;

  v_host := pg_catalog.substring(p_url, '^https://([^/?#]*)');
  if v_host is null
     or pg_catalog.char_length(v_host) > 253
     or v_host !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
     or v_host ~ '\.[0-9]+$' then
    return null;
  end if;
  return v_host;
end;
$$;

-- An allowed host must itself pass the same host rules (so no IP address,
-- port, user info or upper case can ever be allowed). An internationalised
-- (xn--) host passes only if a migration lists it exactly.
alter table private.affiliate_allowed_hosts
  add constraint affiliate_allowed_hosts_host_valid
  check (private.affiliate_url_host('https://' || host) is not distinct from host);

-- The provider for a retailer, or null when it has none.
create function private.affiliate_provider_for_retailer(p_retailer_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select m.provider
  from private.affiliate_provider_retailers m
  where m.retailer_id = p_retailer_id
$$;

-- Null when the link is acceptable for the sale's retailer right now,
-- otherwise the reason. Hosts are compared exactly: no suffix or
-- look-alike matching.
create function private.affiliate_link_problem(p_provider text, p_retailer_id uuid, p_url text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_host text;
begin
  if p_provider is null
     or private.affiliate_provider_for_retailer(p_retailer_id) is distinct from p_provider then
    return 'provider does not match the retailer';
  end if;
  v_host := private.affiliate_url_host(p_url);
  if v_host is null then
    return 'invalid affiliate url';
  end if;
  if not exists (
    select 1 from private.affiliate_allowed_hosts h
    where h.provider = p_provider and h.host = v_host
  ) then
    return 'affiliate url host is not allowed';
  end if;
  return null;
end;
$$;

-- Whether the master switch and the switch for this exact provider and
-- platform are both on. Anything unknown, and a missing row, is off.
create function private.affiliate_switch_on(p_provider text, p_platform text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select s.affiliate_enabled and case
      when p_provider = 'rakuten' and p_platform = 'ios' then s.affiliate_rakuten_ios_enabled
      when p_provider = 'rakuten' and p_platform = 'android' then s.affiliate_rakuten_android_enabled
      when p_provider = 'amazon' and p_platform = 'ios' then s.affiliate_amazon_ios_enabled
      when p_provider = 'amazon' and p_platform = 'android' then s.affiliate_amazon_android_enabled
      when p_provider = 'qoo10' and p_platform = 'ios' then s.affiliate_qoo10_ios_enabled
      when p_provider = 'qoo10' and p_platform = 'android' then s.affiliate_qoo10_android_enabled
      else false
    end
    from public.app_public_settings s
    where s.id = 1
  ), false)
$$;

create function private.affiliate_url_sha256(p_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_url, 'UTF8')), 'hex')
$$;

-- ============================================================
-- Trigger functions
-- ============================================================

-- New links always start pending and disabled, whatever the caller sends.
-- On update: the sale and the creation fields never change, and a new URL
-- or provider withdraws the approval and disables the link.
create function private.sale_affiliate_links_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.approval_status := 'pending';
    new.is_enabled := false;
    new.approved_at := null;
    new.approved_by := null;
    new.created_at := pg_catalog.clock_timestamp();
    new.updated_at := new.created_at;
    return new;
  end if;

  if new.sale_event_id is distinct from old.sale_event_id or new.id is distinct from old.id then
    raise exception 'affiliate link target cannot change' using errcode = '55000';
  end if;
  new.created_at := old.created_at;
  new.created_by := old.created_by;

  if new.url is distinct from old.url or new.provider is distinct from old.provider then
    new.approval_status := 'pending';
    new.is_enabled := false;
    new.approved_at := null;
    new.approved_by := null;
  end if;

  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

create function private.log_sale_affiliate_link_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_host text := private.affiliate_url_host(new.url);
  v_sha text := private.affiliate_url_sha256(new.url);
begin
  if tg_op = 'INSERT' then
    insert into private.affiliate_audit (action, actor_user_id, sale_affiliate_link_id, sale_event_id, provider, url_host, url_sha256)
    values ('link_create', v_actor, new.id, new.sale_event_id, new.provider, v_host, v_sha);
    return null;
  end if;

  if new.url is distinct from old.url or new.provider is distinct from old.provider then
    insert into private.affiliate_audit (action, actor_user_id, sale_affiliate_link_id, sale_event_id, provider, url_host, url_sha256)
    values ('link_url_change', v_actor, new.id, new.sale_event_id, new.provider, v_host, v_sha);
  end if;
  if new.approval_status is distinct from old.approval_status then
    insert into private.affiliate_audit (action, actor_user_id, sale_affiliate_link_id, sale_event_id, provider, url_host, url_sha256)
    values (case when new.approval_status = 'approved' then 'link_approve' else 'link_revoke' end,
            v_actor, new.id, new.sale_event_id, new.provider, v_host, v_sha);
  end if;
  if new.is_enabled is distinct from old.is_enabled then
    insert into private.affiliate_audit (action, actor_user_id, sale_affiliate_link_id, sale_event_id, provider, url_host, url_sha256)
    values (case when new.is_enabled then 'link_enable' else 'link_disable' end,
            v_actor, new.id, new.sale_event_id, new.provider, v_host, v_sha);
  end if;
  return null;
end;
$$;

create function private.app_public_settings_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

-- One audit row per switch that changed.
create function private.log_app_public_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.affiliate_audit (action, actor_user_id, setting_name, old_value, new_value)
  select 'setting_change', auth.uid(), c.name, c.old_value, c.new_value
  from (values
    ('affiliate_enabled', old.affiliate_enabled, new.affiliate_enabled),
    ('affiliate_rakuten_ios_enabled', old.affiliate_rakuten_ios_enabled, new.affiliate_rakuten_ios_enabled),
    ('affiliate_rakuten_android_enabled', old.affiliate_rakuten_android_enabled, new.affiliate_rakuten_android_enabled),
    ('affiliate_amazon_ios_enabled', old.affiliate_amazon_ios_enabled, new.affiliate_amazon_ios_enabled),
    ('affiliate_amazon_android_enabled', old.affiliate_amazon_android_enabled, new.affiliate_amazon_android_enabled),
    ('affiliate_qoo10_ios_enabled', old.affiliate_qoo10_ios_enabled, new.affiliate_qoo10_ios_enabled),
    ('affiliate_qoo10_android_enabled', old.affiliate_qoo10_android_enabled, new.affiliate_qoo10_android_enabled)
  ) as c (name, old_value, new_value)
  where c.old_value is distinct from c.new_value;
  return null;
end;
$$;

-- A changed or removed provider mapping withdraws every approval of that
-- provider's links, so an approval is never reused for another retailer.
create function private.affiliate_provider_mapping_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sale_affiliate_links l
  set approval_status = 'pending',
      is_enabled = false,
      approved_at = null,
      approved_by = null,
      updated_by = auth.uid()
  where l.provider = old.provider
    and l.approval_status = 'approved';
  return null;
end;
$$;

-- A changed or removed host withdraws the approval of the links on it, so
-- adding the host back later does not silently revive them.
create function private.affiliate_allowed_host_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.sale_affiliate_links l
  set approval_status = 'pending',
      is_enabled = false,
      approved_at = null,
      approved_by = null,
      updated_by = auth.uid()
  where l.provider = old.provider
    and private.affiliate_url_host(l.url) = old.host
    and l.approval_status = 'approved';
  return null;
end;
$$;

-- ============================================================
-- Triggers (same-timing triggers fire in name order)
-- ============================================================

create trigger sale_affiliate_links_10_guard
  before insert or update on public.sale_affiliate_links
  for each row execute function private.sale_affiliate_links_guard();

create trigger sale_affiliate_links_90_audit
  after insert or update on public.sale_affiliate_links
  for each row execute function private.log_sale_affiliate_link_change();

create trigger app_public_settings_10_touch
  before update on public.app_public_settings
  for each row execute function private.app_public_settings_touch();

create trigger app_public_settings_90_audit
  after update on public.app_public_settings
  for each row execute function private.log_app_public_settings_change();

create trigger affiliate_provider_retailers_90_withdraw
  after update or delete on private.affiliate_provider_retailers
  for each row execute function private.affiliate_provider_mapping_changed();

create trigger affiliate_allowed_hosts_90_withdraw
  after update or delete on private.affiliate_allowed_hosts
  for each row execute function private.affiliate_allowed_host_changed();

-- ============================================================
-- Public RPC
-- ============================================================

-- The affiliate link for one sale, or no row. A row is returned only when
-- the sale is published, its retailer is active, the link is approved and
-- enabled, the master switch and this provider and platform's switch are
-- on, the provider is the retailer's, and the URL's host is allowed now.
--
-- p_platform ('ios' or 'android') only selects which delivery switch
-- applies. It is sent by the client and proves nothing about the device:
-- any caller may ask for either platform and receive the same approved,
-- public link. It is a delivery setting, not an authorization check.
create function public.get_public_affiliate_link(p_sale_event_id uuid, p_platform text)
returns table (provider text, url text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.provider, l.url
  from public.sale_affiliate_links l
  join public.sale_events e on e.id = l.sale_event_id
  join public.retailers r on r.id = e.retailer_id
  where l.sale_event_id = p_sale_event_id
    and p_platform in ('ios', 'android')
    and e.status = 'published'
    and r.is_active
    and l.approval_status = 'approved'
    and l.is_enabled
    and private.affiliate_switch_on(l.provider, p_platform)
    and private.affiliate_link_problem(l.provider, e.retailer_id, l.url) is null
$$;

-- ============================================================
-- Admin RPCs
-- ============================================================
--
-- Errors:
--   42501 not an admin
--   P0002 sale or link not found
--   55000 archived sale, or a link that is not approved being enabled
--   40001 the row changed since the caller loaded it (stale)
--   22023 invalid input (missing value, bad URL, host not allowed, no
--         provider for the retailer, unknown setting)
--
-- Stopping is never blocked by a stale screen: disabling a link, revoking
-- an approval and switching a setting off need no expected updated_at and
-- no confirmation. Saving, approving, enabling and switching on need the
-- expected updated_at; enabling and switching on also need
-- p_confirmed = true (false, null or omitted is refused, 22023).
--
-- p_confirmed only makes the caller state that the person confirmed the
-- change on screen. It is not an authorization check (private.is_admin()
-- is) and proves nothing about affiliate programme registration.

-- Registers the sale's link, or changes its URL. The provider is derived
-- from the sale's retailer, never chosen by the caller. A new link, or a
-- changed URL, is pending and disabled (enforced by the guard trigger).
-- p_expected_updated_at: null when no link exists yet, otherwise the
-- updated_at the caller loaded. Returns the link id.
create function public.upsert_sale_affiliate_link(
  p_sale_event_id uuid,
  p_url text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sale_events%rowtype;
  v_link public.sale_affiliate_links%rowtype;
  v_provider text;
  v_problem text;
  v_id uuid;
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_sale_event_id is null or p_url is null then
    raise exception 'missing field' using errcode = '22023';
  end if;

  select * into v_sale from public.sale_events where id = p_sale_event_id for share;
  if not found then
    raise exception 'sale event not found' using errcode = 'P0002';
  end if;
  if v_sale.status = 'archived' then
    raise exception 'sale event is archived' using errcode = '55000';
  end if;

  v_provider := private.affiliate_provider_for_retailer(v_sale.retailer_id);
  if v_provider is null then
    raise exception 'retailer has no affiliate provider' using errcode = '22023';
  end if;
  v_problem := private.affiliate_link_problem(v_provider, v_sale.retailer_id, p_url);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;

  select * into v_link from public.sale_affiliate_links where sale_event_id = p_sale_event_id for update;
  if not found then
    if p_expected_updated_at is not null then
      raise exception 'affiliate link changed since it was loaded' using errcode = '40001';
    end if;
    begin
      insert into public.sale_affiliate_links (sale_event_id, provider, url, created_by, updated_by)
      values (p_sale_event_id, v_provider, p_url, auth.uid(), auth.uid())
      returning id into v_id;
    exception when unique_violation then
      raise exception 'affiliate link changed since it was loaded' using errcode = '40001';
    end;
    return v_id;
  end if;

  if p_expected_updated_at is null or v_link.updated_at is distinct from p_expected_updated_at then
    raise exception 'affiliate link changed since it was loaded' using errcode = '40001';
  end if;
  if v_link.url = p_url and v_link.provider = v_provider then
    return v_link.id;
  end if;

  update public.sale_affiliate_links
  set url = p_url, provider = v_provider, updated_by = auth.uid()
  where id = v_link.id;
  return v_link.id;
end;
$$;

-- Approves exactly the URL the caller loaded (by updated_at), after checking
-- it again against the current provider mapping and allowed hosts.
create function public.approve_sale_affiliate_link(p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.sale_affiliate_links%rowtype;
  v_sale public.sale_events%rowtype;
  v_problem text;
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_id is null or p_expected_updated_at is null then
    raise exception 'missing field' using errcode = '22023';
  end if;

  select * into v_link from public.sale_affiliate_links where id = p_id for update;
  if not found then
    raise exception 'affiliate link not found' using errcode = 'P0002';
  end if;
  if v_link.updated_at is distinct from p_expected_updated_at then
    raise exception 'affiliate link changed since it was loaded' using errcode = '40001';
  end if;
  select * into v_sale from public.sale_events where id = v_link.sale_event_id for share;
  if v_sale.status = 'archived' then
    raise exception 'sale event is archived' using errcode = '55000';
  end if;
  v_problem := private.affiliate_link_problem(v_link.provider, v_sale.retailer_id, v_link.url);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if v_link.approval_status = 'approved' then
    return;
  end if;

  update public.sale_affiliate_links
  set approval_status = 'approved',
      approved_at = pg_catalog.clock_timestamp(),
      approved_by = auth.uid(),
      updated_by = auth.uid()
  where id = p_id;
end;
$$;

-- Turns one link on or off. On needs p_confirmed = true, the loaded
-- updated_at, an approval and a link that is still valid now; off always
-- succeeds and ignores p_confirmed.
create function public.set_sale_affiliate_link_enabled(
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_enabled boolean,
  p_confirmed boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.sale_affiliate_links%rowtype;
  v_sale public.sale_events%rowtype;
  v_problem text;
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_id is null or p_enabled is null then
    raise exception 'missing field' using errcode = '22023';
  end if;
  if p_enabled and p_confirmed is not true then
    raise exception 'enabling requires confirmation' using errcode = '22023';
  end if;

  select * into v_link from public.sale_affiliate_links where id = p_id for update;
  if not found then
    raise exception 'affiliate link not found' using errcode = 'P0002';
  end if;

  if not p_enabled then
    if v_link.is_enabled then
      update public.sale_affiliate_links
      set is_enabled = false, updated_by = auth.uid()
      where id = p_id;
    end if;
    return;
  end if;

  if p_expected_updated_at is null or v_link.updated_at is distinct from p_expected_updated_at then
    raise exception 'affiliate link changed since it was loaded' using errcode = '40001';
  end if;
  if v_link.approval_status <> 'approved' then
    raise exception 'affiliate link is not approved' using errcode = '55000';
  end if;
  select * into v_sale from public.sale_events where id = v_link.sale_event_id for share;
  if v_sale.status = 'archived' then
    raise exception 'sale event is archived' using errcode = '55000';
  end if;
  v_problem := private.affiliate_link_problem(v_link.provider, v_sale.retailer_id, v_link.url);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if v_link.is_enabled then
    return;
  end if;

  update public.sale_affiliate_links
  set is_enabled = p_enabled, updated_by = auth.uid()
  where id = p_id;
end;
$$;

-- Withdraws the approval and disables the link. Always allowed.
create function public.revoke_sale_affiliate_link(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'insufficient privilege' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'missing field' using errcode = '22023';
  end if;
  perform 1 from public.sale_affiliate_links where id = p_id for update;
  if not found then
    raise exception 'affiliate link not found' using errcode = 'P0002';
  end if;

  update public.sale_affiliate_links
  set approval_status = 'pending',
      is_enabled = false,
      approved_at = null,
      approved_by = null,
      updated_by = auth.uid()
  where id = p_id
    and (approval_status <> 'pending' or is_enabled);
end;
$$;

-- Changes one switch at a time, so two switches are never turned on by one
-- call. Switching on needs p_confirmed = true and the loaded updated_at;
-- switching off needs neither.
create function public.update_app_public_settings(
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
    when 'affiliate_enabled' then v_row.affiliate_enabled
    when 'affiliate_rakuten_ios_enabled' then v_row.affiliate_rakuten_ios_enabled
    when 'affiliate_rakuten_android_enabled' then v_row.affiliate_rakuten_android_enabled
    when 'affiliate_amazon_ios_enabled' then v_row.affiliate_amazon_ios_enabled
    when 'affiliate_amazon_android_enabled' then v_row.affiliate_amazon_android_enabled
    when 'affiliate_qoo10_ios_enabled' then v_row.affiliate_qoo10_ios_enabled
    when 'affiliate_qoo10_android_enabled' then v_row.affiliate_qoo10_android_enabled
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
  set affiliate_enabled = case when p_setting = 'affiliate_enabled' then p_enabled else affiliate_enabled end,
      affiliate_rakuten_ios_enabled = case when p_setting = 'affiliate_rakuten_ios_enabled' then p_enabled else affiliate_rakuten_ios_enabled end,
      affiliate_rakuten_android_enabled = case when p_setting = 'affiliate_rakuten_android_enabled' then p_enabled else affiliate_rakuten_android_enabled end,
      affiliate_amazon_ios_enabled = case when p_setting = 'affiliate_amazon_ios_enabled' then p_enabled else affiliate_amazon_ios_enabled end,
      affiliate_amazon_android_enabled = case when p_setting = 'affiliate_amazon_android_enabled' then p_enabled else affiliate_amazon_android_enabled end,
      affiliate_qoo10_ios_enabled = case when p_setting = 'affiliate_qoo10_ios_enabled' then p_enabled else affiliate_qoo10_ios_enabled end,
      affiliate_qoo10_android_enabled = case when p_setting = 'affiliate_qoo10_android_enabled' then p_enabled else affiliate_qoo10_android_enabled end,
      updated_by = auth.uid()
  where id = 1;
end;
$$;

-- ============================================================
-- Function privileges (Supabase grants EXECUTE on new functions to the
-- client roles by default, so everything is revoked first)
-- ============================================================

revoke all on function private.affiliate_url_host(text) from public, anon, authenticated;
revoke all on function private.affiliate_provider_for_retailer(uuid) from public, anon, authenticated;
revoke all on function private.affiliate_link_problem(text, uuid, text) from public, anon, authenticated;
revoke all on function private.affiliate_switch_on(text, text) from public, anon, authenticated;
revoke all on function private.affiliate_url_sha256(text) from public, anon, authenticated;
revoke all on function private.sale_affiliate_links_guard() from public, anon, authenticated;
revoke all on function private.log_sale_affiliate_link_change() from public, anon, authenticated;
revoke all on function private.app_public_settings_touch() from public, anon, authenticated;
revoke all on function private.log_app_public_settings_change() from public, anon, authenticated;
revoke all on function private.affiliate_provider_mapping_changed() from public, anon, authenticated;
revoke all on function private.affiliate_allowed_host_changed() from public, anon, authenticated;

revoke all on function public.get_public_affiliate_link(uuid, text) from public, anon, authenticated;
revoke all on function public.upsert_sale_affiliate_link(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.approve_sale_affiliate_link(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.set_sale_affiliate_link_enabled(uuid, timestamptz, boolean, boolean) from public, anon, authenticated;
revoke all on function public.revoke_sale_affiliate_link(uuid) from public, anon, authenticated;
revoke all on function public.update_app_public_settings(timestamptz, text, boolean, boolean) from public, anon, authenticated;

grant execute on function public.get_public_affiliate_link(uuid, text) to anon, authenticated;
-- Admin RPCs: authenticated may call them; private.is_admin() is checked inside.
grant execute on function public.upsert_sale_affiliate_link(uuid, text, timestamptz) to authenticated;
grant execute on function public.approve_sale_affiliate_link(uuid, timestamptz) to authenticated;
grant execute on function public.set_sale_affiliate_link_enabled(uuid, timestamptz, boolean, boolean) to authenticated;
grant execute on function public.revoke_sale_affiliate_link(uuid) to authenticated;
grant execute on function public.update_app_public_settings(timestamptz, text, boolean, boolean) to authenticated;

-- ============================================================
-- Row level security and table privileges
-- ============================================================

alter table public.sale_affiliate_links enable row level security;
alter table public.app_public_settings enable row level security;
alter table private.affiliate_provider_retailers enable row level security;
alter table private.affiliate_allowed_hosts enable row level security;
alter table private.affiliate_audit enable row level security;

-- Links: admins may read them (for the admin screens); nobody else, and no
-- client may write. The public reads only through get_public_affiliate_link.
create policy sale_affiliate_links_admin_read
  on public.sale_affiliate_links
  for select
  to authenticated
  using ((select private.is_admin()));

-- Settings: the switches are public. The policy allows reading the row; the
-- column grants below decide which columns.
create policy app_public_settings_public_read
  on public.app_public_settings
  for select
  to anon, authenticated
  using (true);

-- private.* tables: RLS enabled with no policies and no grants (no client
-- access at all, including the audit history).

revoke all on table public.sale_affiliate_links from public, anon, authenticated;
revoke all on table public.app_public_settings from public, anon, authenticated;
revoke all on table private.affiliate_provider_retailers from public, anon, authenticated;
revoke all on table private.affiliate_allowed_hosts from public, anon, authenticated;
revoke all on table private.affiliate_audit from public, anon, authenticated;
revoke all on sequence private.affiliate_audit_id_seq from public, anon, authenticated;

grant select on table public.sale_affiliate_links to authenticated;
-- Column grants only (no table-level SELECT), so updated_by stays hidden.
grant select (
  id,
  affiliate_enabled,
  affiliate_rakuten_ios_enabled,
  affiliate_rakuten_android_enabled,
  affiliate_amazon_ios_enabled,
  affiliate_amazon_android_enabled,
  affiliate_qoo10_ios_enabled,
  affiliate_qoo10_android_enabled,
  updated_at
) on table public.app_public_settings to anon, authenticated;

-- ============================================================
-- Initial data
-- ============================================================

-- Every switch off.
insert into public.app_public_settings (id) values (1);

-- Provider mapping from the existing retailer master rows (inserted by the
-- initial schema with these slugs). The ids are looked up, never assumed; a
-- slug that does not exist adds no row. This enables nothing: no host is
-- allowed and every switch is off.
insert into private.affiliate_provider_retailers (provider, retailer_id)
select v.provider, r.id
from (values ('rakuten'), ('amazon'), ('qoo10')) as v (provider)
join public.retailers r on r.slug = v.provider;

-- private.affiliate_allowed_hosts stays empty: real hosts are added only in
-- a later, separately approved migration.
