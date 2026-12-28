import "server-only";

import { DataAccessError } from "./errors";
import type { AdminSupabaseClient } from "@/server/supabase/admin-client";
import type { Json } from "@/server/supabase/database.types";
import {
  AD_SETTINGS,
  isAdSettingKey,
  type AdAuditEntry,
  type AdError,
  type AdSettingKey,
  type AdSettingsOverview,
} from "@/lib/ad-admin";

// Ad settings admin data (20261228090000_ad_settings.sql). The ads switches
// have no client column grant, so the screen reads them, with their version
// and history, only through admin_get_ad_settings() (admin checked inside).
// Writes go only through update_app_ad_settings, which checks the admin,
// locks the row, refuses a stale version for switching on and accepts only
// the three ads switch names. Nothing here writes a table directly or
// touches the affiliate switches. Only error codes are logged.

function fail(context: string, code: string | undefined): never {
  console.error(`[admin-data] ${context} failed: ${code ?? "unknown"}`);
  throw new DataAccessError("Failed to load ad settings");
}

function isObject(value: Json | undefined): value is { [key: string]: Json | undefined } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The version is sent back unchanged; it must look like a timestamp with a
// zone, e.g. 2026-12-28T03:04:05.123456+00:00.
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

// Parsed strictly: anything unexpected (including no settings row) is a
// failure, never a default.
export function parseAdSettingsOverview(value: Json): AdSettingsOverview | null {
  if (!isObject(value)) return null;
  const { settings, recent_audit: audit } = value;
  if (!isObject(settings) || !Array.isArray(audit) || audit.length > 20) return null;
  if (typeof settings.updated_at !== "string" || !TIMESTAMP_PATTERN.test(settings.updated_at)) return null;

  const values = {} as Record<AdSettingKey, boolean>;
  for (const key of AD_SETTINGS) {
    const current = settings[key];
    if (typeof current !== "boolean") return null;
    values[key] = current;
  }

  const recentAudit: AdAuditEntry[] = [];
  for (const row of audit) {
    if (
      !isObject(row) ||
      typeof row.created_at !== "string" ||
      !isAdSettingKey(row.setting_name) ||
      typeof row.old_value !== "boolean" ||
      typeof row.new_value !== "boolean" ||
      !(row.actor_user_id_prefix === null ||
        (typeof row.actor_user_id_prefix === "string" && /^[0-9a-f]{8}$/.test(row.actor_user_id_prefix)))
    ) {
      return null;
    }
    recentAudit.push({
      createdAt: row.created_at,
      settingName: row.setting_name,
      oldValue: row.old_value,
      newValue: row.new_value,
      actorUserIdPrefix: row.actor_user_id_prefix,
    });
  }
  return { settings: { values, updatedAt: settings.updated_at }, recentAudit };
}

// No abort signal: RPC calls never carry one (admin-security.test.ts), the
// same as the other admin overview reads.
export async function getAdSettingsOverview(supabase: AdminSupabaseClient): Promise<AdSettingsOverview> {
  const { data, error } = await supabase.rpc("admin_get_ad_settings");
  if (error) fail("getAdSettingsOverview", error.code);
  const overview = parseAdSettingsOverview(data);
  if (overview === null) fail("getAdSettingsOverview", "unexpected_result");
  return overview;
}

export type AdResult = { ok: true } | { ok: false; reason: AdError };

// The RPC raises fixed messages (see the migration); they are only compared
// here, never logged, rendered or put in a URL.
const INPUT_ERRORS: Record<string, AdError> = {
  "enabling requires confirmation": "confirm_required",
  "unknown setting": "unknown_setting",
  "missing field": "invalid_request",
};

export function adFailure(error: { code?: string; message?: string }): AdError {
  switch (error.code) {
    case "40001":
      return "stale";
    case "P0002":
      return "not_found";
    case "22023":
      if (error.message !== undefined && Object.hasOwn(INPUT_ERRORS, error.message)) return INPUT_ERRORS[error.message];
      return "failed";
    default:
      return "failed";
  }
}

type RpcResult = { error: { code?: string; message?: string } | null };

async function run(context: string, call: () => PromiseLike<RpcResult>): Promise<AdResult> {
  try {
    const { error } = await call();
    if (!error) return { ok: true };
    console.error(`[admin-action] ${context} failed: ${error.code ?? "unknown"}`);
    return { ok: false, reason: adFailure(error) };
  } catch (error) {
    console.error(`[admin-action] ${context} failed: ${error instanceof Error ? error.name : "UnknownError"}`);
    return { ok: false, reason: "failed" };
  }
}

// Only after the admin ticked the confirmation (checked by the action).
export function switchAdSettingOn(supabase: AdminSupabaseClient, setting: AdSettingKey, expectedUpdatedAt: string) {
  return run("ads switch on", () =>
    supabase.rpc("update_app_ad_settings", {
      p_expected_updated_at: expectedUpdatedAt,
      p_setting: setting,
      p_enabled: true,
      p_confirmed: true,
    }),
  );
}

// Stopping needs no loaded version and no confirmation: the RPC always
// allows it.
export function switchAdSettingOff(supabase: AdminSupabaseClient, setting: AdSettingKey) {
  return run("ads switch off", () =>
    supabase.rpc("update_app_ad_settings", {
      p_expected_updated_at: null,
      p_setting: setting,
      p_enabled: false,
    }),
  );
}
