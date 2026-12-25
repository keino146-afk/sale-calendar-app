import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/test/fake-postgrest";

const data = await import("./admin-affiliate");

// Synthetic values only; hosts are under the reserved .test domain.
const SALE_ID = "22222222-2222-4222-8222-222222222222";
const LINK_ID = "33333333-3333-4333-8333-333333333333";
const RETAILER_ID = "44444444-4444-4444-8444-444444444444";
// Microsecond precision, exactly as PostgREST returns it.
const UPDATED_AT = "2026-12-25T03:04:05.123456+00:00";
const URL_ISSUED = "https://aff.example.test/hgc/0a1b/?pc=https%3A%2F%2Fwww.example.test%2F&m=SECRET_QUERY_1";

function client(value: unknown) {
  return value as never;
}

function rpcClient(result: { data?: unknown; error: { code?: string; message?: string } | null } | Error) {
  return {
    rpc: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return { data: null, ...result };
    }),
    from: vi.fn(),
  };
}

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

function logged(): string {
  return JSON.stringify(consoleError.mock.calls);
}

describe("reads", () => {
  it("reads the sale with its retailer id and active flag through RLS, bounded", async () => {
    const f = createFakeSupabase({
      data: {
        id: SALE_ID,
        title: "セール",
        status: "published",
        source_url: "https://www.rakuten.co.jp/event/x/",
        retailers: { id: RETAILER_ID, slug: "rakuten", name: "楽天市場", is_active: true },
      },
      error: null,
    });
    expect(await data.getAffiliateSale(client(f.client), SALE_ID)).toEqual({
      id: SALE_ID,
      title: "セール",
      status: "published",
      sourceUrl: "https://www.rakuten.co.jp/event/x/",
      retailer: { id: RETAILER_ID, slug: "rakuten", name: "楽天市場", isActive: true },
    });
    expect(f.tables).toEqual(["sale_events"]);
    expect(f.calls).toEqual([
      { method: "select", args: ["id, title, status, source_url, retailers!inner(id, slug, name, is_active)"] },
      { method: "eq", args: ["id", SALE_ID] },
      { method: "abortSignal", args: [expect.any(AbortSignal)] },
      { method: "maybeSingle", args: [] },
      { method: "overrideTypes", args: [] },
    ]);
  });

  it("does not query for a malformed sale id", async () => {
    const f = createFakeSupabase({ data: null, error: null });
    expect(await data.getAffiliateSale(client(f.client), "not-a-uuid")).toBeNull();
    expect(await data.getSaleAffiliateLink(client(f.client), "not-a-uuid")).toBeNull();
    expect(f.tables).toEqual([]);
  });

  it("reads the sale's link with the exact URL and version (no approver id)", async () => {
    const f = createFakeSupabase({
      data: {
        id: LINK_ID,
        provider: "rakuten",
        url: URL_ISSUED,
        approval_status: "approved",
        is_enabled: false,
        approved_at: "2026-12-25T01:00:00+00:00",
        updated_at: UPDATED_AT,
      },
      error: null,
    });
    expect(await data.getSaleAffiliateLink(client(f.client), SALE_ID)).toEqual({
      id: LINK_ID,
      provider: "rakuten",
      url: URL_ISSUED,
      approvalStatus: "approved",
      isEnabled: false,
      approvedAt: "2026-12-25T01:00:00+00:00",
      updatedAt: UPDATED_AT,
    });
    expect(f.tables).toEqual(["sale_affiliate_links"]);
    expect(f.calls[0]).toEqual({
      method: "select",
      args: ["id, provider, url, approval_status, is_enabled, approved_at, updated_at"],
    });
    expect(f.calls[1]).toEqual({ method: "eq", args: ["sale_event_id", SALE_ID] });
  });

  it("returns null when no link exists and fails on an unexpected row", async () => {
    expect(await data.getSaleAffiliateLink(client(createFakeSupabase({ data: null, error: null }).client), SALE_ID)).toBeNull();
    const bad = createFakeSupabase({
      data: { id: LINK_ID, provider: "other", url: URL_ISSUED, approval_status: "approved", is_enabled: true, approved_at: null, updated_at: UPDATED_AT },
      error: null,
    });
    await expect(data.getSaleAffiliateLink(client(bad.client), SALE_ID)).rejects.toThrow("Failed to load affiliate data");
    expect(logged()).not.toContain("SECRET_QUERY_1");
  });

  it("reads exactly the seven switches and the version, never updated_by", async () => {
    const row = {
      affiliate_enabled: true,
      affiliate_rakuten_ios_enabled: true,
      affiliate_rakuten_android_enabled: false,
      affiliate_amazon_ios_enabled: false,
      affiliate_amazon_android_enabled: false,
      affiliate_qoo10_ios_enabled: false,
      affiliate_qoo10_android_enabled: false,
      updated_at: UPDATED_AT,
    };
    const f = createFakeSupabase({ data: row, error: null });
    const settings = await data.getAffiliateSettings(client(f.client));
    expect(settings.updatedAt).toBe(UPDATED_AT);
    expect(settings.values.affiliate_enabled).toBe(true);
    expect(settings.values.affiliate_rakuten_ios_enabled).toBe(true);
    expect(settings.values.affiliate_qoo10_android_enabled).toBe(false);
    expect(f.tables).toEqual(["app_public_settings"]);
    expect(f.calls[0].args[0]).toBe(data.AFFILIATE_SETTINGS_COLUMNS);
    expect(String(f.calls[0].args[0])).not.toContain("updated_by");
    expect(f.calls[1]).toEqual({ method: "eq", args: ["id", 1] });
  });

  it("treats a missing or malformed settings row as a failure, never as defaults", async () => {
    await expect(data.getAffiliateSettings(client(createFakeSupabase({ data: null, error: null }).client))).rejects.toThrow();
    await expect(
      data.getAffiliateSettings(client(createFakeSupabase({ data: { affiliate_enabled: "true", updated_at: UPDATED_AT }, error: null }).client)),
    ).rejects.toThrow();
    await expect(
      data.getAffiliateSettings(client(createFakeSupabase({ data: null, error: { code: "42P01", message: "relation does not exist" } }).client)),
    ).rejects.toThrow("Failed to load affiliate data");
    expect(logged()).toContain("42P01");
    expect(logged()).not.toContain("relation does not exist");
  });
});

describe("admin_get_affiliate_overview", () => {
  const OVERVIEW = {
    provider_retailers: [{ provider: "rakuten", retailer_id: RETAILER_ID, retailer_slug: "rakuten", retailer_name: "楽天市場" }],
    allowed_hosts: [{ provider: "rakuten", host: "aff.example.test" }],
    recent_audit: [
      {
        created_at: "2026-12-25T02:00:00+00:00",
        action: "setting_change",
        sale_event_id: null,
        provider: null,
        setting_name: "affiliate_enabled",
        old_value: false,
        new_value: true,
        url_host: null,
        actor_user_id_prefix: "0000000a",
      },
      {
        created_at: "2026-12-25T01:00:00+00:00",
        action: "link_approve",
        sale_event_id: SALE_ID,
        provider: "rakuten",
        setting_name: null,
        old_value: null,
        new_value: null,
        url_host: "aff.example.test",
        actor_user_id_prefix: null,
      },
    ],
  };

  it("calls the RPC without arguments or abort signal and parses it", async () => {
    const c = rpcClient({ data: OVERVIEW, error: null });
    const overview = await data.getAffiliateOverview(client(c));
    expect(c.rpc).toHaveBeenCalledWith("admin_get_affiliate_overview");
    expect(c.from).not.toHaveBeenCalled();
    expect(overview.providerRetailers).toEqual([{ provider: "rakuten", retailerId: RETAILER_ID, retailerSlug: "rakuten", retailerName: "楽天市場" }]);
    expect(overview.allowedHosts).toEqual([{ provider: "rakuten", host: "aff.example.test" }]);
    expect(overview.recentAudit.map((entry) => entry.actorUserIdPrefix)).toEqual(["0000000a", null]);
    expect(overview.recentAudit[1]).toMatchObject({ action: "link_approve", saleEventId: SALE_ID, urlHost: "aff.example.test" });
  });

  it("accepts empty lists", () => {
    expect(data.parseAffiliateOverview({ provider_retailers: [], allowed_hosts: [], recent_audit: [] })).toEqual({
      providerRetailers: [],
      allowedHosts: [],
      recentAudit: [],
    });
  });

  it.each([
    ["not an object", []],
    ["a missing list", { provider_retailers: [], allowed_hosts: [] }],
    ["an unknown provider", { ...OVERVIEW, allowed_hosts: [{ provider: "other", host: "x.example.test" }] }],
    ["a bad retailer id", { ...OVERVIEW, provider_retailers: [{ ...OVERVIEW.provider_retailers[0], retailer_id: "x" }] }],
    ["an unknown audit action", { ...OVERVIEW, recent_audit: [{ ...OVERVIEW.recent_audit[0], action: "delete_everything" }] }],
    ["a full actor id instead of the prefix", { ...OVERVIEW, recent_audit: [{ ...OVERVIEW.recent_audit[0], actor_user_id_prefix: "00000000-0000-4000-8000-00000000000a" }] }],
    ["more than 20 audit rows", { ...OVERVIEW, recent_audit: Array.from({ length: 21 }, () => OVERVIEW.recent_audit[0]) }],
  ])("rejects %s", (_label, value) => {
    expect(data.parseAffiliateOverview(value as never)).toBeNull();
  });

  it("fails on an RPC error or an unexpected result, logging the code only", async () => {
    await expect(data.getAffiliateOverview(client(rpcClient({ error: { code: "42501", message: "insufficient privilege" } })))).rejects.toThrow();
    await expect(data.getAffiliateOverview(client(rpcClient({ data: { nope: true }, error: null })))).rejects.toThrow();
    expect(logged()).toContain("42501");
    expect(logged()).not.toContain("insufficient privilege");
  });
});

describe("write RPCs", () => {
  it("saves a first link with a null expected version and the URL exactly as given", async () => {
    const c = rpcClient({ error: null });
    expect(await data.saveSaleAffiliateLink(client(c), SALE_ID, URL_ISSUED, null)).toEqual({ ok: true });
    expect(c.rpc).toHaveBeenCalledWith("upsert_sale_affiliate_link", {
      p_sale_event_id: SALE_ID,
      p_url: URL_ISSUED,
      p_expected_updated_at: null,
    });
    expect(c.from).not.toHaveBeenCalled();
  });

  it("changes a link with the loaded version", async () => {
    const c = rpcClient({ error: null });
    await data.saveSaleAffiliateLink(client(c), SALE_ID, URL_ISSUED, UPDATED_AT);
    expect(c.rpc).toHaveBeenCalledWith("upsert_sale_affiliate_link", {
      p_sale_event_id: SALE_ID,
      p_url: URL_ISSUED,
      p_expected_updated_at: UPDATED_AT,
    });
  });

  it("sends the exact arguments of approve, enable, disable and revoke", async () => {
    const c = rpcClient({ error: null });
    await data.approveSaleAffiliateLink(client(c), LINK_ID, UPDATED_AT);
    await data.enableSaleAffiliateLink(client(c), LINK_ID, UPDATED_AT);
    await data.disableSaleAffiliateLink(client(c), LINK_ID);
    await data.revokeSaleAffiliateLink(client(c), LINK_ID);
    expect(c.rpc.mock.calls).toEqual([
      ["approve_sale_affiliate_link", { p_id: LINK_ID, p_expected_updated_at: UPDATED_AT }],
      ["set_sale_affiliate_link_enabled", { p_id: LINK_ID, p_expected_updated_at: UPDATED_AT, p_enabled: true, p_confirmed: true }],
      ["set_sale_affiliate_link_enabled", { p_id: LINK_ID, p_expected_updated_at: null, p_enabled: false }],
      ["revoke_sale_affiliate_link", { p_id: LINK_ID }],
    ]);
    expect(c.from).not.toHaveBeenCalled();
  });

  it("switches one setting on (confirmed, with the version) or off (no version, no confirmation)", async () => {
    const c = rpcClient({ error: null });
    await data.switchAffiliateSettingOn(client(c), "affiliate_amazon_android_enabled", UPDATED_AT);
    await data.switchAffiliateSettingOff(client(c), "affiliate_enabled");
    expect(c.rpc.mock.calls).toEqual([
      ["update_app_public_settings", { p_expected_updated_at: UPDATED_AT, p_setting: "affiliate_amazon_android_enabled", p_enabled: true, p_confirmed: true }],
      ["update_app_public_settings", { p_expected_updated_at: null, p_setting: "affiliate_enabled", p_enabled: false }],
    ]);
  });

  it.each([
    ["40001", "affiliate link changed since it was loaded", "stale"],
    ["P0002", "affiliate link not found", "not_found"],
    ["55000", "affiliate link is not approved", "not_approved"],
    ["55000", "sale event is archived", "archived"],
    ["22023", "invalid affiliate url", "url_invalid"],
    ["22023", "affiliate url host is not allowed", "host_not_allowed"],
    ["22023", "provider does not match the retailer", "provider_mismatch"],
    ["22023", "retailer has no affiliate provider", "no_provider"],
    ["22023", "enabling requires confirmation", "confirm_required"],
    ["22023", "unknown setting", "unknown_setting"],
    ["22023", "something new", "failed"],
    ["42501", "insufficient privilege", "failed"],
    [undefined, undefined, "failed"],
  ])("maps %s %s to %s and never reports success", async (code, message, reason) => {
    const c = rpcClient({ error: { code, message } });
    expect(await data.saveSaleAffiliateLink(client(c), SALE_ID, URL_ISSUED, null)).toEqual({ ok: false, reason });
    if (message !== undefined) expect(logged()).not.toContain(message);
    expect(logged()).not.toContain("SECRET_QUERY_1");
  });

  it("treats a thrown error as a failure without logging its message", async () => {
    const c = rpcClient(new Error(`network down ${URL_ISSUED}`));
    expect(await data.enableSaleAffiliateLink(client(c), LINK_ID, UPDATED_AT)).toEqual({ ok: false, reason: "failed" });
    expect(logged()).not.toContain("network down");
    expect(logged()).not.toContain("SECRET_QUERY_1");
  });
});

describe("module boundaries", () => {
  it("writes only through the affiliate RPCs, from this one module", async () => {
    const code = await readFile("src/server/data/admin-affiliate.ts", "utf8");
    expect(code).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect([...code.matchAll(/\.rpc\(\s*"(\w+)"/g)].map(([, name]) => name).sort()).toEqual([
      "admin_get_affiliate_overview",
      "approve_sale_affiliate_link",
      "revoke_sale_affiliate_link",
      "set_sale_affiliate_link_enabled",
      "set_sale_affiliate_link_enabled",
      "update_app_public_settings",
      "update_app_public_settings",
      "upsert_sale_affiliate_link",
    ]);
    expect(code).not.toMatch(/service_role|SECRET_KEY|process\.env/);
  });
});
