"use server";

import { redirect } from "next/navigation";
import { isSameOriginRequest } from "@/server/auth/admin-auth";
import { requireAdmin } from "@/server/auth/admin-session";
import { isSaleEventId } from "@/server/data/admin-sale-events";
import {
  approveSaleAffiliateLink,
  disableSaleAffiliateLink,
  enableSaleAffiliateLink,
  getSaleAffiliateLink,
  isAffiliateLinkId,
  revokeSaleAffiliateLink,
  saveSaleAffiliateLink,
  type AffiliateResult,
} from "@/server/data/admin-affiliate";
import { checkAffiliateUrlInput, type AffiliateDone, type AffiliateError } from "@/lib/affiliate-admin";
import type { AffiliateLink } from "@/lib/affiliate-admin";

// Each action re-checks everything itself (Server Actions are reachable by
// direct POST): same origin -> admin session -> ids and page version ->
// confirmation -> current link (as the admin) -> RPC, which checks the admin
// and every rule again under a row lock. redirect() throws, so it is never
// called inside try/catch. Only fixed codes go into the URL: never the
// affiliate URL, other input or database detail.

// A PostgREST timestamptz string, e.g. 2026-10-14T03:04:05.123456+00:00.
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

type Admin = Awaited<ReturnType<typeof requireAdmin>>;

function page(saleId: string, query: string): string {
  return `/admin/sales/${saleId}/affiliate?${query}`;
}

async function guard(formData: FormData): Promise<{ saleId: string; supabase: Admin }> {
  if (!(await isSameOriginRequest())) redirect("/admin");
  const supabase = await requireAdmin();
  const saleId = formData.get("saleId");
  if (!isSaleEventId(saleId)) redirect("/admin");
  return { saleId, supabase };
}

function confirmed(formData: FormData): boolean {
  return formData.get("confirmed") === "on";
}

function expectedVersion(formData: FormData): string | null {
  const value = formData.get("expectedUpdatedAt");
  return typeof value === "string" && TIMESTAMP_PATTERN.test(value) ? value : null;
}

// The sale's link as the database has it now; undefined when it cannot be
// read (the action then refuses rather than guess).
async function currentLink(supabase: Admin, saleId: string): Promise<AffiliateLink | null | undefined> {
  try {
    return await getSaleAffiliateLink(supabase, saleId);
  } catch {
    return undefined;
  }
}

function finish(saleId: string, result: AffiliateResult, done: AffiliateDone): never {
  if (result.ok) redirect(page(saleId, `done=${done}`));
  redirect(page(saleId, `error=${result.reason}`));
}

function refuse(saleId: string, error: AffiliateError): never {
  redirect(page(saleId, `error=${error}`));
}

// Registers the first link (expectedUpdatedAt empty) or changes the URL of
// the existing one (expectedUpdatedAt = the version shown). Changing an
// approved link needs the confirmation: the database then withdraws the
// approval and stops the link.
export async function saveAffiliateLinkAction(formData: FormData): Promise<void> {
  const { saleId, supabase } = await guard(formData);
  const rawExpected = formData.get("expectedUpdatedAt");
  const isNew = rawExpected === "";
  const expected = expectedVersion(formData);
  if (!isNew && expected === null) refuse(saleId, "invalid_request");

  // Checked as submitted: never trimmed or rebuilt.
  const input = checkAffiliateUrlInput(formData.get("affiliateUrl"));
  if (!input.ok) refuse(saleId, input.error);

  const link = await currentLink(supabase, saleId);
  if (link === undefined) refuse(saleId, "failed");
  if (isNew ? link !== null : link === null || link.updatedAt !== expected) refuse(saleId, "stale");
  // The same URL as stored (exact comparison, nothing normalised): nothing to
  // save, so the approval and delivery state stay exactly as they are.
  if (link !== null && link.url === input.url) redirect(page(saleId, "done=unchanged"));
  if (link !== null && link.approvalStatus === "approved" && !confirmed(formData)) {
    refuse(saleId, "confirm_required");
  }

  finish(saleId, await saveSaleAffiliateLink(supabase, saleId, input.url, isNew ? null : expected), "saved");
}

// Approve and enable act on exactly the link and version the page showed,
// and only on this sale's link.
async function shownLink(formData: FormData, supabase: Admin, saleId: string): Promise<{ id: string; expected: string }> {
  const linkId = formData.get("linkId");
  const expected = expectedVersion(formData);
  if (!isAffiliateLinkId(linkId) || expected === null) refuse(saleId, "invalid_request");
  if (!confirmed(formData)) refuse(saleId, "confirm_required");
  const link = await currentLink(supabase, saleId);
  if (link === undefined) refuse(saleId, "failed");
  if (link === null || link.id !== linkId) refuse(saleId, "not_found");
  if (link.updatedAt !== expected) refuse(saleId, "stale");
  return { id: linkId, expected };
}

export async function approveAffiliateLinkAction(formData: FormData): Promise<void> {
  const { saleId, supabase } = await guard(formData);
  const { id, expected } = await shownLink(formData, supabase, saleId);
  finish(saleId, await approveSaleAffiliateLink(supabase, id, expected), "approved");
}

export async function enableAffiliateLinkAction(formData: FormData): Promise<void> {
  const { saleId, supabase } = await guard(formData);
  const { id, expected } = await shownLink(formData, supabase, saleId);
  finish(saleId, await enableSaleAffiliateLink(supabase, id, expected), "enabled");
}

// Stopping and revoking need no confirmation and no loaded version (the RPCs
// always allow them, with p_expected_updated_at null). They act only on this
// sale's current link: the id must match the link read now, so another
// sale's link, a missing link or an unreadable state is refused without
// calling the RPC. The pairing cannot change meanwhile: a link's sale is
// fixed by the database (guard trigger, one link per sale, no delete path).
// When the state cannot be read, the master stop on the settings page
// remains available.
async function stopTarget(formData: FormData, supabase: Admin, saleId: string): Promise<string> {
  const linkId = formData.get("linkId");
  if (!isAffiliateLinkId(linkId)) refuse(saleId, "invalid_request");
  const link = await currentLink(supabase, saleId);
  if (link === undefined) refuse(saleId, "stop_check_failed");
  if (link === null || link.id !== linkId) refuse(saleId, "not_found");
  return linkId;
}

export async function disableAffiliateLinkAction(formData: FormData): Promise<void> {
  const { saleId, supabase } = await guard(formData);
  const linkId = await stopTarget(formData, supabase, saleId);
  finish(saleId, await disableSaleAffiliateLink(supabase, linkId), "disabled");
}

export async function revokeAffiliateLinkAction(formData: FormData): Promise<void> {
  const { saleId, supabase } = await guard(formData);
  const linkId = await stopTarget(formData, supabase, saleId);
  finish(saleId, await revokeSaleAffiliateLink(supabase, linkId), "revoked");
}
