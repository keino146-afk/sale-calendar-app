import { describe, expect, it } from "vitest";
import {
  AD_SETTINGS,
  adDeliveryBlocks,
  isAdSettingKey,
  type AdSettingKey,
  type AdSettings,
} from "./ad-admin";
import { AFFILIATE_SETTINGS, isAffiliateSettingKey } from "./affiliate-admin";

function settings(on: AdSettingKey[]): AdSettings {
  return {
    values: { ads_enabled: on.includes("ads_enabled"), ads_ios_enabled: on.includes("ads_ios_enabled"), ads_android_enabled: on.includes("ads_android_enabled") },
    updatedAt: "2026-12-28T03:04:05.123456+00:00",
  };
}

describe("ad setting names", () => {
  it("are exactly the three ads switches of the database", () => {
    expect([...AD_SETTINGS]).toEqual(["ads_enabled", "ads_ios_enabled", "ads_android_enabled"]);
  });

  it.each(["affiliate_enabled", "affiliate_rakuten_ios_enabled", "updated_by", "ads_web_enabled", "ADS_ENABLED", "", " ads_enabled", null, 1])(
    "refuses %j",
    (value) => {
      expect(isAdSettingKey(value)).toBe(false);
    },
  );

  it("never overlaps the affiliate switches (neither screen can name the other's)", () => {
    for (const key of AD_SETTINGS) expect(isAffiliateSettingKey(key)).toBe(false);
    for (const key of AFFILIATE_SETTINGS) expect(isAdSettingKey(key)).toBe(false);
  });
});

describe("adDeliveryBlocks (same rule as get_public_ad_settings)", () => {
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
  ] as [AdSettingKey[], boolean, boolean][])("%j -> iOS %s, Android %s", (on, ios, android) => {
    expect(adDeliveryBlocks(settings(on), "ios").length === 0).toBe(ios);
    expect(adDeliveryBlocks(settings(on), "android").length === 0).toBe(android);
  });

  it("names every reason, master first", () => {
    expect(adDeliveryBlocks(settings([]), "ios")).toEqual(["master_off", "platform_off"]);
    expect(adDeliveryBlocks(settings(["ads_ios_enabled"]), "ios")).toEqual(["master_off"]);
    expect(adDeliveryBlocks(settings(["ads_enabled"]), "android")).toEqual(["platform_off"]);
  });

  it("treats anything but true as off", () => {
    const odd = { values: { ads_enabled: "true", ads_ios_enabled: 1, ads_android_enabled: null }, updatedAt: "x" } as unknown as AdSettings;
    expect(adDeliveryBlocks(odd, "ios")).toEqual(["master_off", "platform_off"]);
    expect(adDeliveryBlocks(odd, "android")).toEqual(["master_off", "platform_off"]);
  });
});
