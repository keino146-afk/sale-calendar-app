import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  requireAdmin: vi.fn(),
  getAdSettingsOverview: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-ads", () => ({ getAdSettingsOverview: mocks.getAdSettingsOverview }));
vi.mock("./actions", () => {
  const formAction = (name: string) =>
    Object.assign(vi.fn(), { $$FORM_ACTION: () => ({ action: `/__action/${name}`, name: null }) });
  return { switchAdOnAction: formAction("on"), switchAdOffAction: formAction("off") };
});

const { default: AdminAdsPage } = await import("./page");

const UPDATED_AT = "2026-12-28T03:04:05.123456+00:00";
const KEYS = ["ads_enabled", "ads_ios_enabled", "ads_android_enabled"];

function overview(on: string[] = [], recentAudit: unknown[] = []) {
  return {
    settings: { values: Object.fromEntries(KEYS.map((key) => [key, on.includes(key)])), updatedAt: UPDATED_AT },
    recentAudit,
  };
}

const HISTORY = [
  { createdAt: "2026-12-28T02:00:00+00:00", settingName: "ads_enabled", oldValue: true, newValue: false, actorUserIdPrefix: "0000000c" },
  { createdAt: "2026-12-28T01:00:00+00:00", settingName: "ads_ios_enabled", oldValue: false, newValue: true, actorUserIdPrefix: null },
];

async function render(query: Record<string, string | undefined> = {}) {
  return renderToStaticMarkup(await AdminAdsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) }));
}

function count(html: string, pattern: RegExp): number {
  return html.match(pattern)?.length ?? 0;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.connection.mockResolvedValue(undefined);
  mocks.requireAdmin.mockResolvedValue({ fake: "admin client" });
  mocks.getAdSettingsOverview.mockResolvedValue(overview());
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const mock of [mocks.connection, mocks.requireAdmin, mocks.getAdSettingsOverview]) mock.mockReset();
});

describe("AdminAdsPage", () => {
  it("checks the admin session before reading", async () => {
    await render();
    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.getAdSettingsOverview).toHaveBeenCalledWith({ fake: "admin client" });
  });

  it("stops when the admin check redirects (no read, nothing rendered)", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("NEXT_REDIRECT /admin/login"));
    await expect(render()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.getAdSettingsOverview).not.toHaveBeenCalled();
  });

  it("is clearly the ads screen, separate from the affiliate settings", async () => {
    const html = await render();
    expect(html).toContain("広告設定（アプリのバナー広告）");
    expect(html).toContain("アフィリエイト設定とは別の設定");
    expect(html).not.toMatch(/name="setting" value="affiliate_/);
    expect(html).not.toContain("許可ホスト");
  });

  it("all off: three confirmed ON forms, no OFF form, no stop, the master-off notice", async () => {
    const html = await render();
    expect(count(html, /action="\/__action\/on"/g)).toBe(3);
    expect(count(html, /action="\/__action\/off"/g)).toBe(0);
    expect(count(html, /<input type="checkbox" required=""[^>]*name="confirmed"/g)).toBe(3);
    expect(count(html, new RegExp(`name="expectedUpdatedAt" value="${UPDATED_AT.replace(/[.+]/g, "\\$&")}"`, "g"))).toBe(3);
    for (const key of KEYS) expect(html).toContain(`data-ad-setting="${key}" data-on="false"`);
    expect(html).toContain("data-ads-master-off");
    expect(html).not.toContain("data-ads-stop");
    expect(html).toContain("広告全体：OFF");
    expect(html).toContain("iOS：OFF");
    expect(html).toContain("Android：OFF");
  });

  it("master off with both platforms on: says clearly that nothing is delivered", async () => {
    mocks.getAdSettingsOverview.mockResolvedValue(overview(["ads_ios_enabled", "ads_android_enabled"]));
    const html = await render();
    expect(html).toContain("広告全体がOFFのため、iOS・Androidのスイッチに関係なく広告は配信されません");
    expect(html).toContain('data-ad-delivery="ios" data-allowed="false"');
    expect(html).toContain('data-ad-delivery="android" data-allowed="false"');
    expect(html).not.toContain("設定上は配信可能");
    expect(count(html, /広告全体がOFFです/g)).toBe(2);
  });

  // [switches on, iOS allowed, Android allowed]: all eight combinations.
  it.each([
    [[], false, false],
    [["ads_ios_enabled"], false, false],
    [["ads_android_enabled"], false, false],
    [["ads_ios_enabled", "ads_android_enabled"], false, false],
    [["ads_enabled"], false, false],
    [["ads_enabled", "ads_ios_enabled"], true, false],
    [["ads_enabled", "ads_android_enabled"], false, true],
    [["ads_enabled", "ads_ios_enabled", "ads_android_enabled"], true, true],
  ] as [string[], boolean, boolean][])("delivery shown for %j: iOS %s, Android %s", async (on, ios, android) => {
    mocks.getAdSettingsOverview.mockResolvedValue(overview(on));
    const html = await render();
    expect(html).toContain(`data-ad-delivery="ios" data-allowed="${ios}"`);
    expect(html).toContain(`data-ad-delivery="android" data-allowed="${android}"`);
    // One OFF form per switch that is on, plus the stop of all ads when the master is on.
    expect(count(html, /action="\/__action\/off"/g)).toBe(on.length + (on.includes("ads_enabled") ? 1 : 0));
    expect(count(html, /action="\/__action\/on"/g)).toBe(3 - on.length);
  });

  it("never claims an ad was shown: the settings judgement is labelled as such", async () => {
    mocks.getAdSettingsOverview.mockResolvedValue(overview(KEYS));
    const html = await render();
    expect(count(html, /設定上は配信可能/g)).toBe(2);
    expect(html).toContain("この表示は設定からの判定です");
    expect(html).toContain("実機での表示確認）は確認していません");
    expect(html).toContain("開発・Preview版のアプリはテスト広告のみを表示します");
    expect(html).not.toMatch(/表示されています|表示確認済み/);
  });

  it("master on: OFF forms without confirmation and the stop of all ads", async () => {
    mocks.getAdSettingsOverview.mockResolvedValue(overview(["ads_enabled", "ads_ios_enabled"]));
    const html = await render();
    expect(html).not.toContain("data-ads-master-off");
    expect(html).toContain("data-ads-stop");
    expect(html).toContain("広告全体を停止する");
    // Master and iOS OFF forms, plus the stop; one ON form (Android) with its confirmation.
    expect(count(html, /action="\/__action\/off"/g)).toBe(3);
    expect(count(html, /action="\/__action\/on"/g)).toBe(1);
    expect(count(html, /name="confirmed"/g)).toBe(1);
    expect(html).toContain('data-ad-setting="ads_ios_enabled" data-on="true"');
    expect(html).toContain('data-ad-setting="ads_android_enabled" data-on="false"');
  });

  it("settings unreadable: no ON form and no delivery judgement, but the stop of all ads is offered", async () => {
    mocks.getAdSettingsOverview.mockRejectedValue(new Error("Could not find the function SECRET_DETAIL"));
    const html = await render();
    expect(html).toContain("data-ad-settings-load-failed");
    expect(html).toContain("広告設定を読み込めませんでした。ONにする操作はできません");
    expect(count(html, /action="\/__action\/on"/g)).toBe(0);
    expect(html).not.toContain("data-ad-delivery");
    expect(html).toContain("data-ads-stop");
    expect(html).toContain('name="setting" value="ads_enabled"');
    expect(html).toContain("読み込めませんでした");
    expect(html).not.toContain("SECRET_DETAIL");
  });

  it("shows the ads history with only the actor prefix", async () => {
    mocks.getAdSettingsOverview.mockResolvedValue(overview([], HISTORY));
    const html = await render();
    expect(html).toContain("広告設定の操作履歴（最新20件）");
    expect(count(html, /data-ad-audit=/g)).toBe(2);
    expect(html).toContain('data-ad-audit="ads_enabled"');
    expect(html).toMatch(/広告全体<\/span>：ON → OFF/);
    expect(html).toMatch(/iOS<\/span>：OFF → ON/);
    expect(html).toContain("実行者 0000000c");
    expect(html).toContain("実行者 （記録なし）");
  });

  it("says when there is no history", async () => {
    expect(await render()).toContain("操作履歴はありません");
  });

  it("shows only fixed messages and never echoes the query", async () => {
    expect(await render({ done: "on" })).toContain("広告のスイッチをONにしました");
    expect(await render({ done: "off" })).toContain("広告のスイッチをOFFにしました");
    expect(await render({ error: "confirm_required" })).toContain("確認のチェックを入れてから操作してください");
    expect(await render({ error: "stale" })).toContain("別の画面ですでに更新されています");
    const html = await render({ error: "<img src=x>", done: "<b>x</b>" });
    expect(html).toContain("操作を完了できませんでした");
    expect(html).not.toContain("<img src=x>");
    expect(html).not.toContain("<b>x</b>");
  });
});
