import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class RedirectSentinel extends Error {
    constructor(public readonly url: string) {
      super(`NEXT_REDIRECT ${url}`);
    }
  }
  return {
    isSameOriginRequest: vi.fn(),
    requireAdmin: vi.fn(),
    switchAdSettingOn: vi.fn(),
    switchAdSettingOff: vi.fn(),
    redirect: vi.fn((url: string) => {
      throw new RedirectSentinel(url);
    }),
    REDIRECT: RedirectSentinel,
  };
});

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/auth/admin-auth", () => ({ isSameOriginRequest: mocks.isSameOriginRequest }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-ads", () => ({
  switchAdSettingOn: mocks.switchAdSettingOn,
  switchAdSettingOff: mocks.switchAdSettingOff,
}));

const { switchAdOnAction, switchAdOffAction } = await import("./actions");

const CLIENT = { fake: "admin client" };
const UPDATED_AT = "2026-12-28T03:04:05.123456+00:00";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function redirectUrl(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof mocks.REDIRECT) return error.url;
    throw error;
  }
  throw new Error("expected a redirect");
}

beforeEach(() => {
  mocks.isSameOriginRequest.mockResolvedValue(true);
  mocks.requireAdmin.mockResolvedValue(CLIENT);
  mocks.switchAdSettingOn.mockResolvedValue({ ok: true });
  mocks.switchAdSettingOff.mockResolvedValue({ ok: true });
});

afterEach(() => {
  for (const mock of [mocks.isSameOriginRequest, mocks.requireAdmin, mocks.switchAdSettingOn, mocks.switchAdSettingOff]) {
    mock.mockReset();
  }
  mocks.redirect.mockClear();
});

function noRpc() {
  expect(mocks.switchAdSettingOn).not.toHaveBeenCalled();
  expect(mocks.switchAdSettingOff).not.toHaveBeenCalled();
}

describe("ad switch actions", () => {
  it.each([
    ["on", () => switchAdOnAction(form({ setting: "ads_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))],
    ["off", () => switchAdOffAction(form({ setting: "ads_enabled" }))],
  ] as const)("%s: refuses a cross-site request before the admin check", async (_label, run) => {
    mocks.isSameOriginRequest.mockResolvedValue(false);
    expect(await redirectUrl(run())).toBe("/admin/ads");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    noRpc();
  });

  it.each([
    ["on", () => switchAdOnAction(form({ setting: "ads_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))],
    ["off", () => switchAdOffAction(form({ setting: "ads_enabled" }))],
  ] as const)("%s: stops when the admin check redirects (signed out or not an admin)", async (_label, run) => {
    mocks.requireAdmin.mockImplementation(() => {
      throw new mocks.REDIRECT("/admin/login?error=1");
    });
    expect(await redirectUrl(run())).toBe("/admin/login?error=1");
    noRpc();
  });

  it.each(["affiliate_enabled", "affiliate_rakuten_ios_enabled", "updated_by", "ads_web_enabled", "", "ads_enabled; drop"])(
    "refuses the setting %j (ads switches only)",
    async (setting) => {
      expect(await redirectUrl(switchAdOnAction(form({ setting, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
        "/admin/ads?error=unknown_setting",
      );
      expect(await redirectUrl(switchAdOffAction(form({ setting })))).toBe("/admin/ads?error=unknown_setting");
      noRpc();
    },
  );

  it("refuses switching on without the confirmation or the loaded version", async () => {
    expect(await redirectUrl(switchAdOnAction(form({ setting: "ads_ios_enabled", expectedUpdatedAt: UPDATED_AT })))).toBe(
      "/admin/ads?error=confirm_required",
    );
    expect(await redirectUrl(switchAdOnAction(form({ setting: "ads_ios_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "yes" })))).toBe(
      "/admin/ads?error=confirm_required",
    );
    expect(await redirectUrl(switchAdOnAction(form({ setting: "ads_ios_enabled", confirmed: "on" })))).toBe("/admin/ads?error=invalid_request");
    expect(
      await redirectUrl(switchAdOnAction(form({ setting: "ads_ios_enabled", expectedUpdatedAt: "2026-12-28", confirmed: "on" }))),
    ).toBe("/admin/ads?error=invalid_request");
    noRpc();
  });

  it("switches one setting on with the confirmation and the loaded version", async () => {
    expect(
      await redirectUrl(switchAdOnAction(form({ setting: "ads_android_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))),
    ).toBe("/admin/ads?done=on");
    expect(mocks.switchAdSettingOn).toHaveBeenCalledTimes(1);
    expect(mocks.switchAdSettingOn).toHaveBeenCalledWith(CLIENT, "ads_android_enabled", UPDATED_AT);
    expect(mocks.switchAdSettingOff).not.toHaveBeenCalled();
  });

  it("switches off without confirmation or version (the safe stop)", async () => {
    expect(await redirectUrl(switchAdOffAction(form({ setting: "ads_enabled" })))).toBe("/admin/ads?done=off");
    expect(mocks.switchAdSettingOff).toHaveBeenCalledWith(CLIENT, "ads_enabled");
    expect(mocks.switchAdSettingOn).not.toHaveBeenCalled();
  });

  it.each(["stale", "failed", "unknown_setting", "not_found"])("reports the RPC failure %s, never success", async (reason) => {
    mocks.switchAdSettingOn.mockResolvedValue({ ok: false, reason });
    mocks.switchAdSettingOff.mockResolvedValue({ ok: false, reason });
    expect(
      await redirectUrl(switchAdOnAction(form({ setting: "ads_ios_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))),
    ).toBe(`/admin/ads?error=${reason}`);
    expect(await redirectUrl(switchAdOffAction(form({ setting: "ads_ios_enabled" })))).toBe(`/admin/ads?error=${reason}`);
  });
});
