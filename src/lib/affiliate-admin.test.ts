import { describe, expect, it } from "vitest";
import {
  AFFILIATE_SETTINGS,
  affiliateUrlHost,
  checkAffiliateUrlInput,
  deliveryBlocks,
  isAffiliateSettingKey,
  linkState,
  pairSetting,
  pickMessage,
  settingLabel,
  type AffiliateLink,
  type AffiliateSettings,
} from "./affiliate-admin";

// Synthetic values only; hosts are under the reserved .test domain.
const URL_ISSUED = "https://aff.example.test/hgc/0a1b.2c3d/?pc=https%3A%2F%2Fwww.example.test%2Fsale%2F&m=Ab_9-z~";

function link(overrides: Partial<AffiliateLink> = {}): AffiliateLink {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    provider: "rakuten",
    url: URL_ISSUED,
    approvalStatus: "approved",
    isEnabled: true,
    approvedAt: "2026-12-25T00:00:00+00:00",
    updatedAt: "2026-12-25T00:00:01.123456+00:00",
    ...overrides,
  };
}

function settings(on: Partial<Record<(typeof AFFILIATE_SETTINGS)[number], boolean>> = {}): AffiliateSettings {
  const values = Object.fromEntries(AFFILIATE_SETTINGS.map((key) => [key, false])) as AffiliateSettings["values"];
  return { values: { ...values, ...on }, updatedAt: "2026-12-25T00:00:02.000001+00:00" };
}

const ALL_ON = settings(Object.fromEntries(AFFILIATE_SETTINGS.map((key) => [key, true])));
const HOSTS = [{ provider: "rakuten" as const, host: "aff.example.test" }];

describe("checkAffiliateUrlInput", () => {
  it("returns the issued URL unchanged (no trimming, decoding or rebuilding)", () => {
    expect(checkAffiliateUrlInput(URL_ISSUED)).toEqual({ ok: true, url: URL_ISSUED });
    const withFragment = "https://aff.example.test/a?x=%E3%81%82#frag";
    expect(checkAffiliateUrlInput(withFragment)).toEqual({ ok: true, url: withFragment });
  });

  it("treats surrounding whitespace as an error instead of trimming it", () => {
    for (const value of [` ${URL_ISSUED}`, `${URL_ISSUED} `, `${URL_ISSUED}\n`, `\t${URL_ISSUED}`, `${URL_ISSUED}　`]) {
      expect(checkAffiliateUrlInput(value)).toEqual({ ok: false, error: "url_whitespace" });
    }
  });

  it("refuses missing, too long and malformed values", () => {
    expect(checkAffiliateUrlInput(null)).toEqual({ ok: false, error: "url_missing" });
    expect(checkAffiliateUrlInput("")).toEqual({ ok: false, error: "url_missing" });
    expect(checkAffiliateUrlInput(`https://aff.example.test/${"a".repeat(2049 - 25)}`)).toEqual({ ok: false, error: "url_too_long" });
    expect(checkAffiliateUrlInput(`https://aff.example.test/${"a".repeat(2048 - 25)}`)).toEqual({
      ok: true,
      url: `https://aff.example.test/${"a".repeat(2048 - 25)}`,
    });
    for (const value of [
      "http://aff.example.test/x",
      "HTTPS://aff.example.test/x",
      "aff.example.test/x",
      "https:///x",
      "https://user:pw@aff.example.test/x",
      "https://aff.example.test@evil.example.test/x",
      "https://aff.example.test:443/x",
      "https://aff.example.test/a b",
      "https://aff.example.test/\u0001",
      "https://evil.example.test\\@aff.example.test/x",
      "https://aff%2Dx.example.test/x",
      "https://192.0.2.1/x",
      "https://[2001:db8::1]/x",
      "https://räkuten.example.test/x",
      "https://AFF.example.test/x",
      "https://aff.example.test./x",
    ]) {
      expect(checkAffiliateUrlInput(value), value).toEqual({ ok: false, error: "url_invalid" });
    }
  });
});

describe("affiliateUrlHost", () => {
  it("extracts the exact host without changing it", () => {
    expect(affiliateUrlHost(URL_ISSUED)).toBe("aff.example.test");
    expect(affiliateUrlHost("https://xn--rkuten-aff-q5a.example.test/x")).toBe("xn--rkuten-aff-q5a.example.test");
    expect(affiliateUrlHost("https://aff.example.test")).toBe("aff.example.test");
  });
});

describe("settings and states", () => {
  it("knows exactly the seven database switches", () => {
    expect(AFFILIATE_SETTINGS).toEqual([
      "affiliate_enabled",
      "affiliate_rakuten_ios_enabled",
      "affiliate_rakuten_android_enabled",
      "affiliate_amazon_ios_enabled",
      "affiliate_amazon_android_enabled",
      "affiliate_qoo10_ios_enabled",
      "affiliate_qoo10_android_enabled",
    ]);
    expect(isAffiliateSettingKey("affiliate_rakuten_ios_enabled")).toBe(true);
    for (const value of ["updated_by", "affiliate_rakuten_web_enabled", "AFFILIATE_ENABLED", "", null, 1]) {
      expect(isAffiliateSettingKey(value)).toBe(false);
    }
    expect(pairSetting("qoo10", "android")).toBe("affiliate_qoo10_android_enabled");
    expect(settingLabel("affiliate_amazon_ios_enabled")).toBe("Amazon × iOS");
    expect(settingLabel("affiliate_enabled")).toBe("アフィリエイト全体");
  });

  it("derives the link state", () => {
    expect(linkState(null)).toBe("unregistered");
    expect(linkState(link({ approvalStatus: "pending", isEnabled: false, approvedAt: null }))).toBe("pending");
    expect(linkState(link({ isEnabled: false }))).toBe("approved_disabled");
    expect(linkState(link())).toBe("approved_enabled");
  });

  it("picks only known messages", () => {
    const messages = { a: "A" };
    expect(pickMessage(messages, "a")).toBe("A");
    expect(pickMessage(messages, "<script>")).toBeNull();
    expect(pickMessage(messages, ["a"])).toBeNull();
    expect(pickMessage(messages, "toString")).toBeNull();
  });
});

describe("deliveryBlocks", () => {
  const base = {
    platform: "ios" as const,
    provider: "rakuten" as const,
    link: link(),
    allowedHosts: HOSTS,
    saleStatus: "published",
    retailerActive: true,
    settings: ALL_ON,
  };

  it("is empty only when every condition is met", () => {
    expect(deliveryBlocks(base)).toEqual([]);
  });

  it("names each unmet condition", () => {
    expect(deliveryBlocks({ ...base, provider: null })).toEqual(["no_provider"]);
    expect(deliveryBlocks({ ...base, link: null })).toEqual(["no_link"]);
    expect(deliveryBlocks({ ...base, link: link({ approvalStatus: "pending", isEnabled: false, approvedAt: null }) })).toEqual([
      "not_approved",
      "link_disabled",
    ]);
    expect(deliveryBlocks({ ...base, link: link({ isEnabled: false }) })).toEqual(["link_disabled"]);
    expect(deliveryBlocks({ ...base, allowedHosts: [] })).toEqual(["host_not_allowed"]);
    expect(deliveryBlocks({ ...base, allowedHosts: [{ provider: "amazon", host: "aff.example.test" }] })).toEqual(["host_not_allowed"]);
    expect(deliveryBlocks({ ...base, link: link({ provider: "amazon" }) })).toEqual(["host_not_allowed"]);
    expect(deliveryBlocks({ ...base, saleStatus: "pending_review" })).toEqual(["sale_not_published"]);
    expect(deliveryBlocks({ ...base, retailerActive: false })).toEqual(["retailer_inactive"]);
    expect(deliveryBlocks({ ...base, settings: settings({ affiliate_rakuten_ios_enabled: true }) })).toEqual(["master_off"]);
  });

  it("uses only the switch of this provider and platform", () => {
    const rakutenAndroidOnly = settings({ affiliate_enabled: true, affiliate_rakuten_android_enabled: true, affiliate_amazon_ios_enabled: true });
    expect(deliveryBlocks({ ...base, settings: rakutenAndroidOnly })).toEqual(["pair_off"]);
    expect(deliveryBlocks({ ...base, platform: "android", settings: rakutenAndroidOnly })).toEqual([]);
  });
});
