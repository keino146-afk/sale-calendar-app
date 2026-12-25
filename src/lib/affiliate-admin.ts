// Pure helpers for the affiliate admin screens (no I/O). The database stays
// the final judge of every rule here; these only decide what the screens
// show and refuse obviously invalid input before a request is made.

export const AFFILIATE_PROVIDERS = ["rakuten", "amazon", "qoo10"] as const;
export type AffiliateProvider = (typeof AFFILIATE_PROVIDERS)[number];

export const PROVIDER_LABELS: Record<AffiliateProvider, string> = {
  rakuten: "楽天",
  amazon: "Amazon",
  qoo10: "Qoo10",
};

export function isAffiliateProvider(value: unknown): value is AffiliateProvider {
  return typeof value === "string" && (AFFILIATE_PROVIDERS as readonly string[]).includes(value);
}

export const AFFILIATE_PLATFORMS = ["ios", "android"] as const;
export type AffiliatePlatform = (typeof AFFILIATE_PLATFORMS)[number];

export const PLATFORM_LABELS: Record<AffiliatePlatform, string> = { ios: "iOS", android: "Android" };

// The switches of public.app_public_settings, exactly as the database names
// them. update_app_public_settings changes one of these per call.
export const MASTER_SETTING = "affiliate_enabled";
export const PAIR_SETTINGS = [
  "affiliate_rakuten_ios_enabled",
  "affiliate_rakuten_android_enabled",
  "affiliate_amazon_ios_enabled",
  "affiliate_amazon_android_enabled",
  "affiliate_qoo10_ios_enabled",
  "affiliate_qoo10_android_enabled",
] as const;
export const AFFILIATE_SETTINGS = [MASTER_SETTING, ...PAIR_SETTINGS] as const;
export type AffiliateSettingKey = (typeof AFFILIATE_SETTINGS)[number];

export function isAffiliateSettingKey(value: unknown): value is AffiliateSettingKey {
  return typeof value === "string" && (AFFILIATE_SETTINGS as readonly string[]).includes(value);
}

export function pairSetting(provider: AffiliateProvider, platform: AffiliatePlatform): AffiliateSettingKey {
  return `affiliate_${provider}_${platform}_enabled`;
}

export function settingLabel(key: AffiliateSettingKey): string {
  if (key === MASTER_SETTING) return "アフィリエイト全体";
  for (const provider of AFFILIATE_PROVIDERS) {
    for (const platform of AFFILIATE_PLATFORMS) {
      if (pairSetting(provider, platform) === key) return `${PROVIDER_LABELS[provider]} × ${PLATFORM_LABELS[platform]}`;
    }
  }
  return key;
}

export type AffiliateSettings = {
  values: Record<AffiliateSettingKey, boolean>;
  // Raw PostgREST timestamp, sent back unchanged as the expected version.
  updatedAt: string;
};

export type AffiliateLink = {
  id: string;
  provider: AffiliateProvider;
  url: string;
  approvalStatus: "pending" | "approved";
  isEnabled: boolean;
  approvedAt: string | null;
  updatedAt: string;
};

export type LinkState = "unregistered" | "pending" | "approved_disabled" | "approved_enabled";

export const LINK_STATE_LABELS: Record<LinkState, string> = {
  unregistered: "未登録",
  pending: "承認待ち",
  approved_disabled: "承認済み・停止中",
  approved_enabled: "承認済み・有効",
};

export function linkState(link: AffiliateLink | null): LinkState {
  if (link === null) return "unregistered";
  if (link.approvalStatus !== "approved") return "pending";
  return link.isEnabled ? "approved_enabled" : "approved_disabled";
}

// The host the database accepts for an affiliate URL, or null: the same rules
// as private.affiliate_url_host. The URL itself is never changed.
const HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
export const AFFILIATE_URL_MAX_LENGTH = 2048;

export function affiliateUrlHost(url: string): string | null {
  if (url.length > AFFILIATE_URL_MAX_LENGTH) return null;
  // Printable ASCII only: no whitespace, control or non-ASCII character.
  if (/[^\x21-\x7e]/.test(url) || url.includes("\\")) return null;
  if (!url.startsWith("https://")) return null;
  const host = /^https:\/\/([^/?#]*)/.exec(url)?.[1] ?? "";
  if (host.length > 253 || !HOST_PATTERN.test(host) || /\.[0-9]+$/.test(host)) return null;
  return host;
}

export type AffiliateUrlInputError = "url_missing" | "url_whitespace" | "url_too_long" | "url_invalid";

// Checks the submitted value as is. Surrounding whitespace is an error, never
// trimmed away: the stored URL must be exactly the issued one.
export function checkAffiliateUrlInput(
  value: unknown,
): { ok: true; url: string } | { ok: false; error: AffiliateUrlInputError } {
  if (typeof value !== "string" || value === "") return { ok: false, error: "url_missing" };
  if (value.trim() !== value) return { ok: false, error: "url_whitespace" };
  if (value.length > AFFILIATE_URL_MAX_LENGTH) return { ok: false, error: "url_too_long" };
  if (affiliateUrlHost(value) === null) return { ok: false, error: "url_invalid" };
  return { ok: true, url: value };
}

export type DeliveryBlock =
  | "no_provider"
  | "no_link"
  | "not_approved"
  | "link_disabled"
  | "host_not_allowed"
  | "sale_not_published"
  | "retailer_inactive"
  | "master_off"
  | "pair_off";

export const DELIVERY_BLOCK_LABELS: Record<DeliveryBlock, string> = {
  no_provider: "この店舗はアフィリエイト対象外です",
  no_link: "アフィリエイトURLが未登録です",
  not_approved: "URLが未承認です",
  link_disabled: "リンクが停止中です",
  host_not_allowed: "URLのホストが許可されていません",
  sale_not_published: "セールが公開されていません",
  retailer_inactive: "店舗が無効です",
  master_off: "アフィリエイト全体がOFFです",
  pair_off: "この提供元・OSのスイッチがOFFです",
};

// Why the public RPC would not deliver this sale's link on this platform,
// judged from the loaded settings only (an estimate for the screen; the
// public RPC decides). An empty list means every condition is met.
export function deliveryBlocks(input: {
  platform: AffiliatePlatform;
  provider: AffiliateProvider | null;
  link: AffiliateLink | null;
  allowedHosts: readonly { provider: AffiliateProvider; host: string }[];
  saleStatus: string;
  retailerActive: boolean;
  settings: AffiliateSettings;
}): DeliveryBlock[] {
  const blocks: DeliveryBlock[] = [];
  if (input.provider === null) return ["no_provider"];
  if (input.link === null) blocks.push("no_link");
  else {
    if (input.link.approvalStatus !== "approved") blocks.push("not_approved");
    if (!input.link.isEnabled) blocks.push("link_disabled");
    const host = affiliateUrlHost(input.link.url);
    const provider = input.provider;
    if (input.link.provider !== provider || host === null || !input.allowedHosts.some((h) => h.provider === provider && h.host === host)) {
      blocks.push("host_not_allowed");
    }
  }
  if (input.saleStatus !== "published") blocks.push("sale_not_published");
  if (!input.retailerActive) blocks.push("retailer_inactive");
  if (!input.settings.values[MASTER_SETTING]) blocks.push("master_off");
  if (!input.settings.values[pairSetting(input.provider, input.platform)]) blocks.push("pair_off");
  return blocks;
}

// Results of the affiliate admin actions. Only these fixed codes go into a
// URL; the page turns them into fixed messages.
export const AFFILIATE_DONE_MESSAGES = {
  saved: "アフィリエイトURLを保存しました（承認待ち・停止中）",
  unchanged: "変更はありません",
  approved: "URLを承認しました（配信は停止中のままです）",
  enabled: "リンクを有効にしました",
  disabled: "リンクを停止しました",
  revoked: "承認を取り消しました",
  on: "スイッチをONにしました",
  off: "スイッチをOFFにしました",
} as const;
export type AffiliateDone = keyof typeof AFFILIATE_DONE_MESSAGES;

export const AFFILIATE_ERROR_MESSAGES = {
  stale: "別の画面ですでに更新されています。最新の内容を確認してからもう一度操作してください",
  stop_check_failed:
    "現在のリンクを確認できなかったため、停止していません。急ぐ場合は「アフィリエイト設定」から全体を停止してください",
  confirm_required: "確認のチェックを入れてから操作してください",
  url_missing: "アフィリエイトURLを入力してください",
  url_whitespace: "URLの前後に空白があります。発行されたURLをそのまま貼り付けてください",
  url_too_long: "URLが長すぎます（2048文字まで）",
  url_invalid: "URLの形式が正しくありません（https:// で始まる、発行されたURLのみ）",
  host_not_allowed: "このURLのホストは許可されていません",
  provider_mismatch: "提供元と店舗が一致しません",
  no_provider: "この店舗はアフィリエイト対象外です",
  not_approved: "承認されていないリンクは有効にできません",
  archived: "終了したセールのリンクは変更できません",
  not_found: "対象が見つかりませんでした",
  unknown_setting: "不明な設定です",
  invalid_request: "操作を完了できませんでした",
  failed: "操作を完了できませんでした",
} as const;
export type AffiliateError = keyof typeof AFFILIATE_ERROR_MESSAGES;

export function pickMessage<T extends Record<string, string>>(messages: T, value: unknown): string | null {
  return typeof value === "string" && Object.hasOwn(messages, value) ? messages[value] : null;
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  link_create: "URL登録",
  link_url_change: "URL変更",
  link_approve: "承認",
  link_revoke: "承認取消し",
  link_enable: "有効化",
  link_disable: "停止",
  setting_change: "スイッチ変更",
};
