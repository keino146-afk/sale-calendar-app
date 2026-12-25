"use server";

import { redirect } from "next/navigation";
import { isSameOriginRequest } from "@/server/auth/admin-auth";
import { requireAdmin } from "@/server/auth/admin-session";
import { switchAffiliateSettingOff, switchAffiliateSettingOn } from "@/server/data/admin-affiliate";
import { isAffiliateSettingKey } from "@/lib/affiliate-admin";

// Order: same origin -> admin session -> setting name -> (on only) page
// version and confirmation -> RPC, which checks the admin and the version
// again under a row lock and changes exactly one switch. redirect() throws,
// so it is never called inside try/catch. Only fixed codes go into the URL.

const PAGE = "/admin/affiliate";
// A PostgREST timestamptz string, e.g. 2026-10-14T03:04:05.123456+00:00.
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export async function switchOnAction(formData: FormData): Promise<void> {
  if (!(await isSameOriginRequest())) redirect(PAGE);
  const supabase = await requireAdmin();
  const setting = formData.get("setting");
  if (!isAffiliateSettingKey(setting)) redirect(`${PAGE}?error=unknown_setting`);
  const expected = formData.get("expectedUpdatedAt");
  if (typeof expected !== "string" || !TIMESTAMP_PATTERN.test(expected)) redirect(`${PAGE}?error=invalid_request`);
  if (formData.get("confirmed") !== "on") redirect(`${PAGE}?error=confirm_required`);

  const result = await switchAffiliateSettingOn(supabase, setting, expected);
  redirect(result.ok ? `${PAGE}?done=on` : `${PAGE}?error=${result.reason}`);
}

// Switching off (including the master stop) needs neither a confirmation
// nor the loaded version, so it works even when the page could not read
// the current state.
export async function switchOffAction(formData: FormData): Promise<void> {
  if (!(await isSameOriginRequest())) redirect(PAGE);
  const supabase = await requireAdmin();
  const setting = formData.get("setting");
  if (!isAffiliateSettingKey(setting)) redirect(`${PAGE}?error=unknown_setting`);

  const result = await switchAffiliateSettingOff(supabase, setting);
  redirect(result.ok ? `${PAGE}?done=off` : `${PAGE}?error=${result.reason}`);
}
