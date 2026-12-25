import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  requireAdmin: vi.fn(),
  getAffiliateSettings: vi.fn(),
  getAffiliateOverview: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-affiliate", () => ({
  getAffiliateSettings: mocks.getAffiliateSettings,
  getAffiliateOverview: mocks.getAffiliateOverview,
}));
vi.mock("./actions", () => {
  const formAction = (name: string) =>
    Object.assign(vi.fn(), { $$FORM_ACTION: () => ({ action: `/__action/${name}`, name: null }) });
  return { switchOnAction: formAction("on"), switchOffAction: formAction("off") };
});

const { default: AdminAffiliatePage } = await import("./page");

const UPDATED_AT = "2026-12-25T03:04:05.123456+00:00";
const SALE_ID = "22222222-2222-4222-8222-222222222222";
const SWITCH_KEYS = [
  "affiliate_enabled",
  "affiliate_rakuten_ios_enabled",
  "affiliate_rakuten_android_enabled",
  "affiliate_amazon_ios_enabled",
  "affiliate_amazon_android_enabled",
  "affiliate_qoo10_ios_enabled",
  "affiliate_qoo10_android_enabled",
];

function settings(on: string[] = []) {
  return { values: Object.fromEntries(SWITCH_KEYS.map((key) => [key, on.includes(key)])), updatedAt: UPDATED_AT };
}

const OVERVIEW = {
  providerRetailers: [
    { provider: "amazon", retailerId: "44444444-4444-4444-8444-444444444441", retailerSlug: "amazon", retailerName: "Amazon" },
    { provider: "rakuten", retailerId: "44444444-4444-4444-8444-444444444442", retailerSlug: "rakuten", retailerName: "楽天市場" },
  ],
  allowedHosts: [{ provider: "rakuten", host: "aff.example.test" }],
  recentAudit: [
    {
      createdAt: "2026-12-25T02:00:00+00:00",
      action: "setting_change",
      saleEventId: null,
      provider: null,
      settingName: "affiliate_rakuten_ios_enabled",
      oldValue: false,
      newValue: true,
      urlHost: null,
      actorUserIdPrefix: "0000000a",
    },
    {
      createdAt: "2026-12-25T01:00:00+00:00",
      action: "link_approve",
      saleEventId: SALE_ID,
      provider: "rakuten",
      settingName: null,
      oldValue: null,
      newValue: null,
      urlHost: "aff.example.test",
      actorUserIdPrefix: null,
    },
  ],
};

async function render(query: Record<string, string | undefined> = {}) {
  return renderToStaticMarkup(await AdminAffiliatePage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) }));
}

function count(html: string, pattern: RegExp): number {
  return html.match(pattern)?.length ?? 0;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.connection.mockResolvedValue(undefined);
  mocks.requireAdmin.mockResolvedValue({ fake: "admin client" });
  mocks.getAffiliateSettings.mockResolvedValue(settings());
  mocks.getAffiliateOverview.mockResolvedValue(OVERVIEW);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const mock of [mocks.connection, mocks.requireAdmin, mocks.getAffiliateSettings, mocks.getAffiliateOverview]) mock.mockReset();
});

describe("AdminAffiliatePage", () => {
  it("all off: master stopped notice, one confirmed ON form per switch, no OFF form", async () => {
    const html = await render();
    expect(mocks.requireAdmin).toHaveBeenCalled();
    expect(html).toContain("data-master-off");
    expect(html).toContain("全体がOFFのため、すべてのアフィリエイトリンクは配信されません");
    expect(count(html, /action="\/__action\/on"/g)).toBe(7);
    expect(count(html, /action="\/__action\/off"/g)).toBe(0);
    expect(count(html, /<input type="checkbox" required=""[^>]*name="confirmed"/g)).toBe(7);
    expect(count(html, new RegExp(`name="expectedUpdatedAt" value="${UPDATED_AT.replace(/[.+]/g, "\\$&")}"`, "g"))).toBe(7);
    for (const key of SWITCH_KEYS) expect(html).toContain(`data-setting="${key}" data-on="false"`);
    expect(html).not.toContain("data-master-stop");
  });

  it("switches on: OFF forms without confirmation plus the master stop", async () => {
    mocks.getAffiliateSettings.mockResolvedValue(settings(["affiliate_enabled", "affiliate_rakuten_ios_enabled"]));
    const html = await render();
    expect(html).not.toContain("data-master-off");
    expect(count(html, /action="\/__action\/off"/g)).toBe(3);
    expect(count(html, /action="\/__action\/on"/g)).toBe(5);
    expect(html).toContain("data-master-stop");
    expect(html).toContain('data-setting="affiliate_rakuten_ios_enabled" data-on="true"');
    expect(html).toContain('data-setting="affiliate_rakuten_android_enabled" data-on="false"');
  });

  it("settings unreadable: no ON form at all, but the master stop is offered", async () => {
    mocks.getAffiliateSettings.mockRejectedValue(new Error("relation does not exist SECRET_DETAIL"));
    const html = await render();
    expect(html).toContain("data-settings-load-failed");
    expect(count(html, /action="\/__action\/on"/g)).toBe(0);
    expect(html).toContain("data-master-stop");
    expect(html).toContain('name="setting" value="affiliate_enabled"');
    expect(html).not.toContain("SECRET_DETAIL");
  });

  it("shows the allowed hosts and the provider mapping read-only", async () => {
    const html = await render();
    expect(html).toContain("許可ホスト（閲覧のみ）");
    expect(html).toContain('data-host="aff.example.test"');
    expect(html).toContain('data-mapping="rakuten"');
    expect(html).toContain("楽天市場");
    expect(html).not.toMatch(/name="host"|action="\/__action\/(add|delete)/);
  });

  it("says when no host is allowed", async () => {
    mocks.getAffiliateOverview.mockResolvedValue({ ...OVERVIEW, allowedHosts: [], recentAudit: [] });
    const html = await render();
    expect(html).toContain("data-no-hosts");
    expect(html).toContain("操作履歴はありません");
  });

  it("shows the history with only the actor prefix", async () => {
    const html = await render();
    expect(html).toContain('data-audit="setting_change"');
    expect(html).toContain("楽天 × iOS");
    expect(html).toContain("実行者 0000000a");
    expect(html).toContain("実行者 （記録なし）");
    expect(html).toContain(`/admin/sales/${SALE_ID}/affiliate`);
  });

  it("overview unreadable: lists say so; switches still work from the settings", async () => {
    mocks.getAffiliateOverview.mockRejectedValue(new Error("down"));
    const html = await render();
    expect(count(html, /読み込めませんでした/g)).toBe(3);
    expect(count(html, /action="\/__action\/on"/g)).toBe(7);
  });

  it("shows only fixed messages and never echoes the query", async () => {
    expect(await render({ done: "on" })).toContain("スイッチをONにしました");
    expect(await render({ error: "confirm_required" })).toContain("確認のチェックを入れてから操作してください");
    const html = await render({ error: "<img src=x>" });
    expect(html).toContain("操作を完了できませんでした");
    expect(html).not.toContain("<img src=x>");
  });
});
