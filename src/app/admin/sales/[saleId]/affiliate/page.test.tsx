import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const NOT_FOUND = new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  return {
    connection: vi.fn(),
    requireAdmin: vi.fn(),
    getAffiliateSale: vi.fn(),
    getSaleAffiliateLink: vi.fn(),
    getAffiliateSettings: vi.fn(),
    getAffiliateOverview: vi.fn(),
    notFound: vi.fn(() => {
      throw NOT_FOUND;
    }),
    NOT_FOUND,
  };
});

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound, redirect: vi.fn() }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-affiliate", () => ({
  getAffiliateSale: mocks.getAffiliateSale,
  getSaleAffiliateLink: mocks.getSaleAffiliateLink,
  getAffiliateSettings: mocks.getAffiliateSettings,
  getAffiliateOverview: mocks.getAffiliateOverview,
}));
// Each mocked Server Action renders as a distinct form URL, so a test can
// tell which forms are offered.
vi.mock("./actions", () => {
  const formAction = (name: string) =>
    Object.assign(vi.fn(), { $$FORM_ACTION: () => ({ action: `/__action/${name}`, name: null }) });
  return {
    saveAffiliateLinkAction: formAction("save"),
    approveAffiliateLinkAction: formAction("approve"),
    enableAffiliateLinkAction: formAction("enable"),
    disableAffiliateLinkAction: formAction("disable"),
    revokeAffiliateLinkAction: formAction("revoke"),
  };
});

const { default: AdminSaleAffiliatePage } = await import("./page");

const SALE_ID = "22222222-2222-4222-8222-222222222222";
const LINK_ID = "33333333-3333-4333-8333-333333333333";
const RETAILER_ID = "44444444-4444-4444-8444-444444444444";
const UPDATED_AT = "2026-12-25T03:04:05.123456+00:00";
// Synthetic; hosts under the reserved .test domain.
const URL_ISSUED = "https://aff.example.test/hgc/0a1b/?pc=x&m=SECRET_QUERY_1";
const OFFICIAL_URL = "https://www.rakuten.co.jp/event/official-x/";

const SALE = {
  id: SALE_ID,
  title: "スーパーSALE",
  status: "published",
  sourceUrl: OFFICIAL_URL,
  retailer: { id: RETAILER_ID, slug: "rakuten", name: "楽天市場", isActive: true },
};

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

function overview(hosts = [{ provider: "rakuten", host: "aff.example.test" }]) {
  return {
    providerRetailers: [{ provider: "rakuten", retailerId: RETAILER_ID, retailerSlug: "rakuten", retailerName: "楽天市場" }],
    allowedHosts: hosts,
    recentAudit: [],
  };
}

function link(overrides: Record<string, unknown> = {}) {
  return {
    id: LINK_ID,
    provider: "rakuten",
    url: URL_ISSUED,
    approvalStatus: "pending",
    isEnabled: false,
    approvedAt: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

type Query = Record<string, string | string[] | undefined>;

async function render(query: Query = {}) {
  return renderToStaticMarkup(
    await AdminSaleAffiliatePage({ params: Promise.resolve({ saleId: SALE_ID }), searchParams: Promise.resolve(query) }),
  );
}

function forms(html: string): string[] {
  return [...html.matchAll(/action="\/__action\/(\w+)"/g)].map(([, name]) => name);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.connection.mockResolvedValue(undefined);
  mocks.requireAdmin.mockResolvedValue({ fake: "admin client" });
  mocks.getAffiliateSale.mockResolvedValue(SALE);
  mocks.getSaleAffiliateLink.mockResolvedValue(null);
  mocks.getAffiliateSettings.mockResolvedValue(settings());
  mocks.getAffiliateOverview.mockResolvedValue(overview());
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const mock of [
    mocks.connection,
    mocks.requireAdmin,
    mocks.getAffiliateSale,
    mocks.getSaleAffiliateLink,
    mocks.getAffiliateSettings,
    mocks.getAffiliateOverview,
  ]) {
    mock.mockReset();
  }
});

describe("AdminSaleAffiliatePage", () => {
  it("guards the page and shows the official URL separately and read-only", async () => {
    const html = await render();
    expect(mocks.connection).toHaveBeenCalled();
    expect(mocks.requireAdmin).toHaveBeenCalled();
    expect(html).toContain("data-official-url");
    expect(html).toContain("公式ページURL（変更はセール編集から）");
    expect(html).toContain(OFFICIAL_URL);
    expect(html).not.toMatch(/name="sourceUrl"/);
  });

  it("unregistered: shows the provider and only the URL form, as plain text input", async () => {
    const html = await render();
    expect(html).toContain('data-provider="rakuten"');
    expect(html).toContain("楽天（ショップから自動で決まります）");
    expect(html).toContain('data-link-state="unregistered"');
    expect(forms(html)).toEqual(["save"]);
    expect(html).toMatch(/<input type="text" inputMode="url" required=""[^>]*maxLength="2048"[^>]*name="affiliateUrl"/);
    expect(html).not.toMatch(/type="url"/);
    expect(html).toContain('name="expectedUpdatedAt" value=""');
    expect(html).not.toMatch(/name="confirmed"/);
    expect(html).toContain("アフィリエイトURLが未登録です");
  });

  it("pending: shows the exact URL and offers approval with a required confirmation", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link());
    const html = await render();
    expect(html).toContain('data-link-state="pending"');
    expect(html).toContain("承認待ち");
    expect(html).toContain(URL_ISSUED.replace("&", "&amp;"));
    expect(forms(html)).toEqual(["save", "approve"]);
    expect(html.match(/<input type="checkbox" required=""[^>]*name="confirmed"/g)).toHaveLength(1);
    expect(html).toContain(`name="linkId" value="${LINK_ID}"`);
    expect(html).toContain(`name="expectedUpdatedAt" value="${UPDATED_AT}"`);
    expect(html).toContain("URLが未承認です");
  });

  it("approved and stopped: offers enabling (confirmed) and revoking; changing the URL needs a confirmation", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", approvedAt: "2026-12-25T01:00:00+00:00" }));
    const html = await render();
    expect(html).toContain('data-link-state="approved_disabled"');
    expect(forms(html)).toEqual(["save", "enable", "revoke"]);
    expect(html.match(/<input type="checkbox" required=""[^>]*name="confirmed"/g)).toHaveLength(2);
    expect(html).toContain("保存すると承認が解除され、配信が止まることを確認しました");
  });

  it("approved and enabled: offers stopping and revoking without confirmation", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: "2026-12-25T01:00:00+00:00" }));
    const html = await render();
    expect(html).toContain('data-link-state="approved_enabled"');
    expect(forms(html)).toEqual(["save", "disable", "revoke"]);
  });

  it("separates an enabled link from meeting every delivery condition, per platform", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: "2026-12-25T01:00:00+00:00" }));
    mocks.getAffiliateSettings.mockResolvedValue(settings(["affiliate_enabled", "affiliate_rakuten_ios_enabled"]));
    const html = await render();
    expect(html).toMatch(/data-delivery="ios"[^>]*><p[^>]*>iOS：配信条件を満たしています/);
    expect(html).toMatch(/data-delivery="android"[^>]*><p[^>]*>Android：配信されません/);
    expect(html).toContain("この提供元・OSのスイッチがOFFです");
    expect(html).toContain("アプリで実際に表示されるかは確認していません");

    mocks.getAffiliateSettings.mockResolvedValue(settings(["affiliate_rakuten_ios_enabled", "affiliate_rakuten_android_enabled"]));
    expect(await render()).toContain("アフィリエイト全体がOFFです");
    mocks.getAffiliateOverview.mockResolvedValue(overview([]));
    expect(await render()).toContain("URLのホストが許可されていません");
  });

  it("a retailer without a provider is shown as not covered, with no form", async () => {
    mocks.getAffiliateOverview.mockResolvedValue({ ...overview(), providerRetailers: [] });
    const html = await render();
    expect(html).toContain('data-provider="none"');
    expect(html).toContain("この店舗はアフィリエイト対象外です");
    expect(forms(html)).toEqual([]);
  });

  it("archived: no URL, approval or enabling form; stopping stays available", async () => {
    mocks.getAffiliateSale.mockResolvedValue({ ...SALE, status: "archived" });
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: "2026-12-25T01:00:00+00:00" }));
    expect(forms(await render())).toEqual(["disable", "revoke"]);
  });

  it.each([
    ["the link", "getSaleAffiliateLink"],
    ["the settings", "getAffiliateSettings"],
    ["the overview (e.g. migration not applied)", "getAffiliateOverview"],
  ] as const)("when %s cannot be read: shows the sale and official URL, but no approval or enabling", async (_label, fn) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link());
    mocks[fn].mockRejectedValue(new Error("relation does not exist SECRET_DETAIL"));
    const html = await render();
    expect(html).toContain("data-affiliate-load-failed");
    expect(html).toContain(OFFICIAL_URL);
    expect(forms(html)).toEqual([]);
    expect(html).not.toContain("SECRET_DETAIL");
    expect(html).not.toContain("SECRET_QUERY_1");
  });

  it("shows a load error when the sale cannot be read, and 404 for a missing sale", async () => {
    mocks.getAffiliateSale.mockRejectedValue(new Error("down"));
    expect(await render()).toContain("セール情報を読み込めませんでした");
    mocks.getAffiliateSale.mockResolvedValue(null);
    await expect(render()).rejects.toBe(mocks.NOT_FOUND);
  });

  it("shows only fixed messages and never echoes the query", async () => {
    expect(await render({ done: "saved" })).toContain("アフィリエイトURLを保存しました（承認待ち・停止中）");
    expect(await render({ error: "stale" })).toContain("別の画面ですでに更新されています");
    const unchanged = await render({ done: "unchanged" });
    expect(unchanged).toContain("変更はありません");
    expect(unchanged).not.toContain("承認待ち・停止中");
    expect(await render({ error: "stop_check_failed" })).toContain("停止していません。急ぐ場合は「アフィリエイト設定」から全体を停止してください");
    const html = await render({ error: "<script>alert(1)</script>", done: "<b>x</b>" });
    expect(html).toContain("操作を完了できませんでした");
    expect(html).not.toContain("alert(1)");
    expect(html).not.toContain("<b>x</b>");
  });
});
