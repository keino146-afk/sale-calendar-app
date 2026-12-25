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
    switchAffiliateSettingOn: vi.fn(),
    switchAffiliateSettingOff: vi.fn(),
    redirect: vi.fn((url: string) => {
      throw new RedirectSentinel(url);
    }),
    REDIRECT: RedirectSentinel,
  };
});

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/auth/admin-auth", () => ({ isSameOriginRequest: mocks.isSameOriginRequest }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-affiliate", () => ({
  switchAffiliateSettingOn: mocks.switchAffiliateSettingOn,
  switchAffiliateSettingOff: mocks.switchAffiliateSettingOff,
}));

const { switchOnAction, switchOffAction } = await import("./actions");

const CLIENT = { fake: "admin client" };
const UPDATED_AT = "2026-12-25T03:04:05.123456+00:00";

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
  mocks.switchAffiliateSettingOn.mockResolvedValue({ ok: true });
  mocks.switchAffiliateSettingOff.mockResolvedValue({ ok: true });
});

afterEach(() => {
  for (const mock of [mocks.isSameOriginRequest, mocks.requireAdmin, mocks.switchAffiliateSettingOn, mocks.switchAffiliateSettingOff]) {
    mock.mockReset();
  }
  mocks.redirect.mockClear();
});

function noRpc() {
  expect(mocks.switchAffiliateSettingOn).not.toHaveBeenCalled();
  expect(mocks.switchAffiliateSettingOff).not.toHaveBeenCalled();
}

describe("switch actions", () => {
  it.each([
    ["on", () => switchOnAction(form({ setting: "affiliate_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))],
    ["off", () => switchOffAction(form({ setting: "affiliate_enabled" }))],
  ] as const)("%s: refuses a cross-site request before the admin check", async (_label, run) => {
    mocks.isSameOriginRequest.mockResolvedValue(false);
    expect(await redirectUrl(run())).toBe("/admin/affiliate");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    noRpc();
  });

  it("stops when the admin check redirects (not an admin)", async () => {
    mocks.requireAdmin.mockImplementation(() => {
      throw new mocks.REDIRECT("/admin/login?error=1");
    });
    expect(await redirectUrl(switchOnAction(form({ setting: "affiliate_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      "/admin/login?error=1",
    );
    noRpc();
  });

  it.each(["updated_by", "affiliate_rakuten_web_enabled", "", "affiliate_enabled; drop"])("refuses the unknown setting %j", async (setting) => {
    expect(await redirectUrl(switchOnAction(form({ setting, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      "/admin/affiliate?error=unknown_setting",
    );
    expect(await redirectUrl(switchOffAction(form({ setting })))).toBe("/admin/affiliate?error=unknown_setting");
    noRpc();
  });

  it("switches one setting on only with the confirmation and the loaded version", async () => {
    expect(await redirectUrl(switchOnAction(form({ setting: "affiliate_rakuten_ios_enabled", expectedUpdatedAt: UPDATED_AT })))).toBe(
      "/admin/affiliate?error=confirm_required",
    );
    expect(await redirectUrl(switchOnAction(form({ setting: "affiliate_rakuten_ios_enabled", confirmed: "on" })))).toBe(
      "/admin/affiliate?error=invalid_request",
    );
    noRpc();
    expect(
      await redirectUrl(switchOnAction(form({ setting: "affiliate_rakuten_ios_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))),
    ).toBe("/admin/affiliate?done=on");
    expect(mocks.switchAffiliateSettingOn).toHaveBeenCalledWith(CLIENT, "affiliate_rakuten_ios_enabled", UPDATED_AT);
  });

  it("switches off without confirmation or version (the safe stop)", async () => {
    expect(await redirectUrl(switchOffAction(form({ setting: "affiliate_enabled" })))).toBe("/admin/affiliate?done=off");
    expect(mocks.switchAffiliateSettingOff).toHaveBeenCalledWith(CLIENT, "affiliate_enabled");
    expect(mocks.switchAffiliateSettingOn).not.toHaveBeenCalled();
  });

  it.each(["stale", "failed", "unknown_setting"])("reports the RPC failure %s, never success", async (reason) => {
    mocks.switchAffiliateSettingOn.mockResolvedValue({ ok: false, reason });
    mocks.switchAffiliateSettingOff.mockResolvedValue({ ok: false, reason });
    expect(
      await redirectUrl(switchOnAction(form({ setting: "affiliate_qoo10_android_enabled", expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))),
    ).toBe(`/admin/affiliate?error=${reason}`);
    expect(await redirectUrl(switchOffAction(form({ setting: "affiliate_qoo10_android_enabled" })))).toBe(`/admin/affiliate?error=${reason}`);
  });
});
