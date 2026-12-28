// Pure helpers for the ad settings admin screen (no I/O). The database stays
// the final judge (public.get_public_ad_settings and
// public.update_app_ad_settings, 20261228090000_ad_settings.sql); these only
// decide what the screen shows and refuse obviously invalid input before a
// request is made. They are separate from the affiliate helpers so neither
// screen can name the other's switches.

export const AD_MASTER_SETTING = "ads_enabled";
export const AD_PLATFORMS = ["ios", "android"] as const;
export type AdPlatform = (typeof AD_PLATFORMS)[number];

export const AD_PLATFORM_SETTINGS = {
  ios: "ads_ios_enabled",
  android: "ads_android_enabled",
} as const satisfies Record<AdPlatform, string>;

// Exactly the switches update_app_ad_settings accepts.
export const AD_SETTINGS = [AD_MASTER_SETTING, AD_PLATFORM_SETTINGS.ios, AD_PLATFORM_SETTINGS.android] as const;
export type AdSettingKey = (typeof AD_SETTINGS)[number];

export function isAdSettingKey(value: unknown): value is AdSettingKey {
  return typeof value === "string" && (AD_SETTINGS as readonly string[]).includes(value);
}

export const AD_PLATFORM_LABELS: Record<AdPlatform, string> = { ios: "iOS", android: "Android" };

export const AD_SETTING_LABELS: Record<AdSettingKey, string> = {
  ads_enabled: "広告全体",
  ads_ios_enabled: "iOS",
  ads_android_enabled: "Android",
};

export type AdSettings = {
  values: Record<AdSettingKey, boolean>;
  // Raw timestamp from the database, sent back unchanged as the expected version.
  updatedAt: string;
};

export type AdAuditEntry = {
  createdAt: string;
  settingName: AdSettingKey;
  oldValue: boolean;
  newValue: boolean;
  actorUserIdPrefix: string | null;
};

export type AdSettingsOverview = {
  settings: AdSettings;
  recentAudit: AdAuditEntry[];
};

export type AdDeliveryBlock = "master_off" | "platform_off";

export const AD_DELIVERY_BLOCK_LABELS: Record<AdDeliveryBlock, string> = {
  master_off: "広告全体がOFFです",
  platform_off: "このOSのスイッチがOFFです",
};

// Why the public RPC would not allow ads on this platform, judged from the
// loaded settings only (the same rule as get_public_ad_settings: the master
// switch and the platform's switch). An empty list means the settings allow
// ads; it says nothing about whether an ad was actually shown in the app.
export function adDeliveryBlocks(settings: AdSettings, platform: AdPlatform): AdDeliveryBlock[] {
  const blocks: AdDeliveryBlock[] = [];
  if (settings.values[AD_MASTER_SETTING] !== true) blocks.push("master_off");
  if (settings.values[AD_PLATFORM_SETTINGS[platform]] !== true) blocks.push("platform_off");
  return blocks;
}

// Results of the ad switch actions. Only these fixed codes go into a URL;
// the page turns them into fixed messages.
export const AD_DONE_MESSAGES = {
  on: "広告のスイッチをONにしました",
  off: "広告のスイッチをOFFにしました",
} as const;
export type AdDone = keyof typeof AD_DONE_MESSAGES;

export const AD_ERROR_MESSAGES = {
  stale: "別の画面ですでに更新されています。最新の内容を確認してからもう一度操作してください",
  confirm_required: "確認のチェックを入れてから操作してください",
  unknown_setting: "不明な設定です",
  not_found: "設定が見つかりませんでした",
  invalid_request: "操作を完了できませんでした",
  failed: "操作を完了できませんでした",
} as const;
export type AdError = keyof typeof AD_ERROR_MESSAGES;
