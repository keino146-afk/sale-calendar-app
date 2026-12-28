import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = await import("./admin-ads");

const UPDATED_AT = "2026-12-28T03:04:05.123456+00:00";

const OVERVIEW = {
  settings: { ads_enabled: false, ads_ios_enabled: true, ads_android_enabled: false, updated_at: UPDATED_AT },
  recent_audit: [
    { created_at: "2026-12-28T02:00:00+00:00", setting_name: "ads_enabled", old_value: true, new_value: false, actor_user_id_prefix: "0000000c" },
    { created_at: "2026-12-28T01:00:00+00:00", setting_name: "ads_ios_enabled", old_value: false, new_value: true, actor_user_id_prefix: null },
  ],
};

function rpcClient(result: { data?: unknown; error: { code?: string; message?: string } | null } | Error) {
  const rpc = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return { data: null, ...result };
  });
  return { rpc, from: vi.fn(), client: { rpc, from: vi.fn() } as never };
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

describe("admin_get_ad_settings", () => {
  it("calls the RPC without arguments or abort signal and parses it", async () => {
    const c = rpcClient({ data: OVERVIEW, error: null });
    expect(await data.getAdSettingsOverview(c.client)).toEqual({
      settings: { values: { ads_enabled: false, ads_ios_enabled: true, ads_android_enabled: false }, updatedAt: UPDATED_AT },
      recentAudit: [
        { createdAt: "2026-12-28T02:00:00+00:00", settingName: "ads_enabled", oldValue: true, newValue: false, actorUserIdPrefix: "0000000c" },
        { createdAt: "2026-12-28T01:00:00+00:00", settingName: "ads_ios_enabled", oldValue: false, newValue: true, actorUserIdPrefix: null },
      ],
    });
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith("admin_get_ad_settings");
  });

  it("accepts an empty history", () => {
    expect(data.parseAdSettingsOverview({ ...OVERVIEW, recent_audit: [] })?.recentAudit).toEqual([]);
  });

  it.each([
    ["not an object", []],
    ["no settings row (null)", { ...OVERVIEW, settings: null }],
    ["a missing switch", { ...OVERVIEW, settings: { ads_enabled: false, ads_ios_enabled: true, updated_at: UPDATED_AT } }],
    ["a null switch", { ...OVERVIEW, settings: { ...OVERVIEW.settings, ads_android_enabled: null } }],
    ["a string switch", { ...OVERVIEW, settings: { ...OVERVIEW.settings, ads_enabled: "true" } }],
    ["no version", { ...OVERVIEW, settings: { ...OVERVIEW.settings, updated_at: null } }],
    ["a version without a zone", { ...OVERVIEW, settings: { ...OVERVIEW.settings, updated_at: "2026-12-28 03:04:05" } }],
    ["no history list", { settings: OVERVIEW.settings }],
    ["more than 20 history rows", { ...OVERVIEW, recent_audit: Array(21).fill(OVERVIEW.recent_audit[0]) }],
    ["an affiliate setting in the history", { ...OVERVIEW, recent_audit: [{ ...OVERVIEW.recent_audit[0], setting_name: "affiliate_enabled" }] }],
    ["a null old value", { ...OVERVIEW, recent_audit: [{ ...OVERVIEW.recent_audit[0], old_value: null }] }],
    ["a full actor id", { ...OVERVIEW, recent_audit: [{ ...OVERVIEW.recent_audit[0], actor_user_id_prefix: "00000000-0000-4000-8000-0000000c1a01" }] }],
  ])("treats %s as a failure, never as defaults", async (_label, value) => {
    expect(data.parseAdSettingsOverview(value as never)).toBeNull();
    await expect(data.getAdSettingsOverview(rpcClient({ data: value, error: null }).client)).rejects.toThrow("Failed to load ad settings");
  });

  it("fails on an RPC error (including the RPC not existing yet), logging the code only", async () => {
    await expect(
      data.getAdSettingsOverview(rpcClient({ error: { code: "PGRST202", message: "Could not find the function SECRET_DETAIL" } }).client),
    ).rejects.toThrow("Failed to load ad settings");
    await expect(data.getAdSettingsOverview(rpcClient({ error: { code: "42501", message: "insufficient privilege" } }).client)).rejects.toThrow();
    expect(logged()).toContain("PGRST202");
    expect(logged()).not.toContain("SECRET_DETAIL");
  });
});

describe("update_app_ad_settings", () => {
  it("switches one setting on (confirmed, with the version) or off (no version, no confirmation)", async () => {
    const c = rpcClient({ error: null });
    expect(await data.switchAdSettingOn(c.client, "ads_ios_enabled", UPDATED_AT)).toEqual({ ok: true });
    expect(c.rpc).toHaveBeenLastCalledWith("update_app_ad_settings", {
      p_expected_updated_at: UPDATED_AT,
      p_setting: "ads_ios_enabled",
      p_enabled: true,
      p_confirmed: true,
    });
    expect(await data.switchAdSettingOff(c.client, "ads_enabled")).toEqual({ ok: true });
    expect(c.rpc).toHaveBeenLastCalledWith("update_app_ad_settings", {
      p_expected_updated_at: null,
      p_setting: "ads_enabled",
      p_enabled: false,
    });
  });

  it.each([
    [{ code: "40001", message: "settings changed since they were loaded" }, "stale"],
    [{ code: "P0002", message: "settings not found" }, "not_found"],
    [{ code: "22023", message: "enabling requires confirmation" }, "confirm_required"],
    [{ code: "22023", message: "unknown setting" }, "unknown_setting"],
    [{ code: "22023", message: "missing field" }, "invalid_request"],
    [{ code: "22023", message: "something else" }, "failed"],
    [{ code: "42501", message: "insufficient privilege" }, "failed"],
    [{ code: "PGRST202", message: "Could not find the function" }, "failed"],
  ])("maps %j to %s, never success", async (error, reason) => {
    const c = rpcClient({ error });
    expect(await data.switchAdSettingOn(c.client, "ads_enabled", UPDATED_AT)).toEqual({ ok: false, reason });
    expect(await data.switchAdSettingOff(c.client, "ads_enabled")).toEqual({ ok: false, reason });
    expect(logged()).not.toContain(error.message);
  });

  it("treats a thrown error as a failure without logging its message", async () => {
    const c = rpcClient(new Error("network down SECRET_DETAIL"));
    expect(await data.switchAdSettingOff(c.client, "ads_enabled")).toEqual({ ok: false, reason: "failed" });
    expect(logged()).not.toContain("SECRET_DETAIL");
  });
});

describe("module boundaries", () => {
  it("reads and writes only through the two ads RPCs, never a table or the affiliate switches", async () => {
    const code = await readFile("src/server/data/admin-ads.ts", "utf8");
    expect(code).not.toMatch(/\.(from|insert|update|upsert|delete)\(/);
    expect([...code.matchAll(/\.rpc\(\s*"(\w+)"/g)].map(([, name]) => name).sort()).toEqual([
      "admin_get_ad_settings",
      "update_app_ad_settings",
      "update_app_ad_settings",
    ]);
    expect(code).not.toMatch(/affiliate_|update_app_public_settings|service_role|SECRET_KEY|process\.env/);
  });
});
