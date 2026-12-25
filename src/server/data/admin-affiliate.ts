import "server-only";

import { adminReadSignal } from "./admin-read-timeout";
import { DataAccessError } from "./errors";
import { isSaleEventId } from "./admin-sale-events";
import type { AdminSupabaseClient } from "@/server/supabase/admin-client";
import type { Json } from "@/server/supabase/database.types";
import {
  AFFILIATE_SETTINGS,
  isAffiliateProvider,
  type AffiliateError,
  type AffiliateLink,
  type AffiliateProvider,
  type AffiliateSettingKey,
  type AffiliateSettings,
} from "@/lib/affiliate-admin";

// Affiliate admin data (20261225090000_affiliate_links.sql and
// 20261225120000_affiliate_admin_overview.sql). Reads run as the signed-in
// admin: the sale and the link through RLS (admin read policies), the
// switches through their column grants, and the private provider mapping,
// allowed hosts and audit history through admin_get_affiliate_overview().
// Writes go only through the admin RPCs, which check the admin, lock the row,
// refuse stale versions and re-validate every value:
//   upsert_sale_affiliate_link       save a sale's link (resets approval)
//   approve_sale_affiliate_link      approve exactly the loaded URL
//   set_sale_affiliate_link_enabled  enable (confirmed) or disable a link
//   revoke_sale_affiliate_link       withdraw the approval and disable
//   update_app_public_settings       switch one setting on (confirmed) or off
// Nothing here writes a table directly. Only error codes are logged; the
// affiliate URL never appears in a log.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAffiliateLinkId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function fail(context: string, code: string | undefined): never {
  console.error(`[admin-data] ${context} failed: ${code ?? "unknown"}`);
  throw new DataAccessError("Failed to load affiliate data");
}

// ------------------------------------------------------------------
// Reads
// ------------------------------------------------------------------

export type AffiliateSaleDto = {
  id: string;
  title: string;
  status: string;
  sourceUrl: string;
  retailer: { id: string; slug: string; name: string; isActive: boolean };
};

type AffiliateSaleRow = {
  id: string;
  title: string;
  status: string;
  source_url: string;
  retailers: { id: string; slug: string; name: string; is_active: boolean } | null;
};

// Returns null for a malformed id (without querying) or a missing row.
export async function getAffiliateSale(supabase: AdminSupabaseClient, id: string): Promise<AffiliateSaleDto | null> {
  if (!isSaleEventId(id)) return null;
  const { data, error } = await supabase
    .from("sale_events")
    .select("id, title, status, source_url, retailers!inner(id, slug, name, is_active)")
    .eq("id", id)
    .abortSignal(adminReadSignal())
    .maybeSingle()
    .overrideTypes<AffiliateSaleRow | null, { merge: false }>();
  if (error) fail("getAffiliateSale", error.code);
  if (data === null) return null;
  if (data.retailers === null) fail("getAffiliateSale", "unexpected_row");
  return {
    id: data.id,
    title: data.title,
    status: data.status,
    sourceUrl: data.source_url,
    retailer: {
      id: data.retailers.id,
      slug: data.retailers.slug,
      name: data.retailers.name,
      isActive: data.retailers.is_active,
    },
  };
}

type AffiliateLinkRow = {
  id: string;
  provider: string;
  url: string;
  approval_status: string;
  is_enabled: boolean;
  approved_at: string | null;
  updated_at: string;
};

// The sale's link (one per sale), or null when none is registered.
export async function getSaleAffiliateLink(
  supabase: AdminSupabaseClient,
  saleId: string,
): Promise<AffiliateLink | null> {
  if (!isSaleEventId(saleId)) return null;
  const { data, error } = await supabase
    .from("sale_affiliate_links")
    .select("id, provider, url, approval_status, is_enabled, approved_at, updated_at")
    .eq("sale_event_id", saleId)
    .abortSignal(adminReadSignal())
    .maybeSingle()
    .overrideTypes<AffiliateLinkRow | null, { merge: false }>();
  if (error) fail("getSaleAffiliateLink", error.code);
  if (data === null) return null;
  if (
    !isAffiliateProvider(data.provider) ||
    (data.approval_status !== "pending" && data.approval_status !== "approved") ||
    typeof data.url !== "string"
  ) {
    fail("getSaleAffiliateLink", "unexpected_row");
  }
  return {
    id: data.id,
    provider: data.provider,
    url: data.url,
    approvalStatus: data.approval_status,
    isEnabled: data.is_enabled,
    approvedAt: data.approved_at,
    updatedAt: data.updated_at,
  };
}

type SettingsRow = Record<AffiliateSettingKey, boolean> & { updated_at: string };

// The seven switches (AFFILIATE_SETTINGS) and the version; updated_by is not
// granted to clients and never selected.
export const AFFILIATE_SETTINGS_COLUMNS =
  "affiliate_enabled, affiliate_rakuten_ios_enabled, affiliate_rakuten_android_enabled, affiliate_amazon_ios_enabled, affiliate_amazon_android_enabled, affiliate_qoo10_ios_enabled, affiliate_qoo10_android_enabled, updated_at";

// The switches and their version. Missing or malformed is a failure, never
// a default.
export async function getAffiliateSettings(supabase: AdminSupabaseClient): Promise<AffiliateSettings> {
  const { data, error } = await supabase
    .from("app_public_settings")
    .select(AFFILIATE_SETTINGS_COLUMNS)
    .eq("id", 1)
    .abortSignal(adminReadSignal())
    .maybeSingle()
    .overrideTypes<SettingsRow | null, { merge: false }>();
  if (error) fail("getAffiliateSettings", error.code);
  if (data === null || typeof data.updated_at !== "string") fail("getAffiliateSettings", "missing_row");
  const values = {} as Record<AffiliateSettingKey, boolean>;
  for (const key of AFFILIATE_SETTINGS) {
    if (typeof data[key] !== "boolean") fail("getAffiliateSettings", "unexpected_row");
    values[key] = data[key];
  }
  return { values, updatedAt: data.updated_at };
}

export type AffiliateAuditEntry = {
  createdAt: string;
  action: string;
  saleEventId: string | null;
  provider: AffiliateProvider | null;
  settingName: string | null;
  oldValue: boolean | null;
  newValue: boolean | null;
  urlHost: string | null;
  actorUserIdPrefix: string | null;
};

export type AffiliateOverview = {
  providerRetailers: { provider: AffiliateProvider; retailerId: string; retailerSlug: string; retailerName: string }[];
  allowedHosts: { provider: AffiliateProvider; host: string }[];
  recentAudit: AffiliateAuditEntry[];
};

const AUDIT_ACTIONS = new Set([
  "link_create",
  "link_url_change",
  "link_approve",
  "link_revoke",
  "link_enable",
  "link_disable",
  "setting_change",
]);

type JsonObject = { [key: string]: Json | undefined };

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableString(value: Json | undefined): value is string | null {
  return value === null || typeof value === "string";
}

function nullableBoolean(value: Json | undefined): value is boolean | null {
  return value === null || typeof value === "boolean";
}

// Parsed strictly: anything unexpected is a failure, never a default.
export function parseAffiliateOverview(value: Json): AffiliateOverview | null {
  if (!isObject(value)) return null;
  const { provider_retailers: mapping, allowed_hosts: hosts, recent_audit: audit } = value;
  if (!Array.isArray(mapping) || !Array.isArray(hosts) || !Array.isArray(audit) || audit.length > 20) return null;

  const providerRetailers: AffiliateOverview["providerRetailers"] = [];
  for (const row of mapping) {
    if (
      !isObject(row) ||
      !isAffiliateProvider(row.provider) ||
      !isSaleEventId(row.retailer_id) ||
      typeof row.retailer_slug !== "string" ||
      typeof row.retailer_name !== "string"
    ) {
      return null;
    }
    providerRetailers.push({
      provider: row.provider,
      retailerId: row.retailer_id,
      retailerSlug: row.retailer_slug,
      retailerName: row.retailer_name,
    });
  }

  const allowedHosts: AffiliateOverview["allowedHosts"] = [];
  for (const row of hosts) {
    if (!isObject(row) || !isAffiliateProvider(row.provider) || typeof row.host !== "string") return null;
    allowedHosts.push({ provider: row.provider, host: row.host });
  }

  const recentAudit: AffiliateAuditEntry[] = [];
  for (const row of audit) {
    if (
      !isObject(row) ||
      typeof row.created_at !== "string" ||
      typeof row.action !== "string" ||
      !AUDIT_ACTIONS.has(row.action) ||
      !nullableString(row.sale_event_id) ||
      !(row.provider === null || isAffiliateProvider(row.provider)) ||
      !nullableString(row.setting_name) ||
      !nullableBoolean(row.old_value) ||
      !nullableBoolean(row.new_value) ||
      !nullableString(row.url_host) ||
      !(row.actor_user_id_prefix === null ||
        (typeof row.actor_user_id_prefix === "string" && /^[0-9a-f]{8}$/.test(row.actor_user_id_prefix)))
    ) {
      return null;
    }
    recentAudit.push({
      createdAt: row.created_at,
      action: row.action,
      saleEventId: row.sale_event_id,
      provider: row.provider,
      settingName: row.setting_name,
      oldValue: row.old_value,
      newValue: row.new_value,
      urlHost: row.url_host,
      actorUserIdPrefix: row.actor_user_id_prefix,
    });
  }
  return { providerRetailers, allowedHosts, recentAudit };
}

// No abort signal: RPC calls never carry one (admin-security.test.ts), the
// same as admin_get_p6_status.
export async function getAffiliateOverview(supabase: AdminSupabaseClient): Promise<AffiliateOverview> {
  const { data, error } = await supabase.rpc("admin_get_affiliate_overview");
  if (error) fail("getAffiliateOverview", error.code);
  const overview = parseAffiliateOverview(data);
  if (overview === null) fail("getAffiliateOverview", "unexpected_result");
  return overview;
}

// ------------------------------------------------------------------
// Writes (RPC only)
// ------------------------------------------------------------------

export type AffiliateResult = { ok: true } | { ok: false; reason: AffiliateError };

// The RPCs raise fixed messages (see the migration); they are only compared
// here, never logged, rendered or put in a URL.
const INPUT_ERRORS: Record<string, AffiliateError> = {
  "invalid affiliate url": "url_invalid",
  "affiliate url host is not allowed": "host_not_allowed",
  "provider does not match the retailer": "provider_mismatch",
  "retailer has no affiliate provider": "no_provider",
  "enabling requires confirmation": "confirm_required",
  "unknown setting": "unknown_setting",
  "missing field": "invalid_request",
};

export function affiliateFailure(error: { code?: string; message?: string }): AffiliateError {
  switch (error.code) {
    case "40001":
      return "stale";
    case "P0002":
      return "not_found";
    case "55000":
      return error.message === "affiliate link is not approved" ? "not_approved" : "archived";
    case "22023":
      if (error.message !== undefined && Object.hasOwn(INPUT_ERRORS, error.message)) return INPUT_ERRORS[error.message];
      return "failed";
    default:
      return "failed";
  }
}

type RpcResult = { error: { code?: string; message?: string } | null };

async function run(context: string, call: () => PromiseLike<RpcResult>): Promise<AffiliateResult> {
  try {
    const { error } = await call();
    if (!error) return { ok: true };
    console.error(`[admin-action] ${context} failed: ${error.code ?? "unknown"}`);
    return { ok: false, reason: affiliateFailure(error) };
  } catch (error) {
    console.error(`[admin-action] ${context} failed: ${error instanceof Error ? error.name : "UnknownError"}`);
    return { ok: false, reason: "failed" };
  }
}

// expectedUpdatedAt: null only when the sale has no link yet.
export function saveSaleAffiliateLink(
  supabase: AdminSupabaseClient,
  saleId: string,
  url: string,
  expectedUpdatedAt: string | null,
) {
  return run("affiliate save", () =>
    supabase.rpc("upsert_sale_affiliate_link", {
      p_sale_event_id: saleId,
      p_url: url,
      p_expected_updated_at: expectedUpdatedAt,
    }),
  );
}

export function approveSaleAffiliateLink(supabase: AdminSupabaseClient, linkId: string, expectedUpdatedAt: string) {
  return run("affiliate approve", () =>
    supabase.rpc("approve_sale_affiliate_link", { p_id: linkId, p_expected_updated_at: expectedUpdatedAt }),
  );
}

// Only after the admin ticked the confirmation (checked by the action).
export function enableSaleAffiliateLink(supabase: AdminSupabaseClient, linkId: string, expectedUpdatedAt: string) {
  return run("affiliate enable", () =>
    supabase.rpc("set_sale_affiliate_link_enabled", {
      p_id: linkId,
      p_expected_updated_at: expectedUpdatedAt,
      p_enabled: true,
      p_confirmed: true,
    }),
  );
}

// Stopping needs no loaded version: the RPC always allows it.
export function disableSaleAffiliateLink(supabase: AdminSupabaseClient, linkId: string) {
  return run("affiliate disable", () =>
    supabase.rpc("set_sale_affiliate_link_enabled", {
      p_id: linkId,
      p_expected_updated_at: null,
      p_enabled: false,
    }),
  );
}

export function revokeSaleAffiliateLink(supabase: AdminSupabaseClient, linkId: string) {
  return run("affiliate revoke", () => supabase.rpc("revoke_sale_affiliate_link", { p_id: linkId }));
}

// Only after the admin ticked the confirmation (checked by the action).
export function switchAffiliateSettingOn(
  supabase: AdminSupabaseClient,
  setting: AffiliateSettingKey,
  expectedUpdatedAt: string,
) {
  return run("affiliate switch on", () =>
    supabase.rpc("update_app_public_settings", {
      p_expected_updated_at: expectedUpdatedAt,
      p_setting: setting,
      p_enabled: true,
      p_confirmed: true,
    }),
  );
}

export function switchAffiliateSettingOff(supabase: AdminSupabaseClient, setting: AffiliateSettingKey) {
  return run("affiliate switch off", () =>
    supabase.rpc("update_app_public_settings", {
      p_expected_updated_at: null,
      p_setting: setting,
      p_enabled: false,
    }),
  );
}
