import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { SubmitButton } from "../_components/SubmitButton";
import { switchAdOffAction, switchAdOnAction } from "./actions";
import { requireAdmin } from "@/server/auth/admin-session";
import { getAdSettingsOverview } from "@/server/data/admin-ads";
import {
  AD_DELIVERY_BLOCK_LABELS,
  AD_DONE_MESSAGES,
  AD_ERROR_MESSAGES,
  AD_MASTER_SETTING,
  AD_PLATFORMS,
  AD_PLATFORM_LABELS,
  AD_PLATFORM_SETTINGS,
  AD_SETTING_LABELS,
  adDeliveryBlocks,
  type AdSettingKey,
  type AdSettings,
  type AdSettingsOverview,
} from "@/lib/ad-admin";
import { pickMessage } from "@/lib/affiliate-admin";
import { formatJstDateTime } from "@/lib/jst";

// Ad delivery switches for the mobile app's banner ads (Home and Search):
// ads as a whole, iOS and Android. Separate from the affiliate settings.
// Switching on needs a confirmation and the loaded version; switching off
// never does, and the stop of all ads is offered even when nothing could be
// read. This page shows what the settings allow, never whether an ad was
// actually shown in the app. The web site itself shows no ads.

export default async function AdminAdsPage({ searchParams }: PageProps<"/admin/ads">) {
  await connection();
  const supabase = await requireAdmin();
  const { done, error } = await searchParams;
  const doneMessage = pickMessage(AD_DONE_MESSAGES, done);
  const errorMessage = error === undefined ? null : (pickMessage(AD_ERROR_MESSAGES, error) ?? AD_ERROR_MESSAGES.failed);

  let overview: AdSettingsOverview | null;
  try {
    overview = await getAdSettingsOverview(supabase);
  } catch (loadError) {
    console.error(`[admin] ad settings failed: ${loadError instanceof Error ? loadError.name : "UnknownError"}`);
    overview = null;
  }
  const settings = overview?.settings ?? null;

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
      <Link href="/admin" className="w-fit text-sm text-blue-600">
        ‹ 一覧へ戻る
      </Link>
      <h2 className="text-xl font-bold">広告設定（アプリのバナー広告）</h2>
      <p className="text-xs text-foreground/60">
        アプリのホーム画面と検索画面のバナー広告を配信するかどうかの設定です。アフィリエイト設定とは別の設定で、ここでの操作はアフィリエイトリンクに影響しません。
      </p>
      {doneMessage !== null ? (
        <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-center text-sm text-emerald-800">
          {doneMessage}
        </p>
      ) : null}
      {errorMessage !== null ? (
        <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-center text-sm text-red-700">
          {errorMessage}
        </p>
      ) : null}

      {settings === null ? (
        <p role="alert" data-ad-settings-load-failed className="rounded-2xl bg-red-50 px-4 py-3 text-center text-sm text-red-700">
          広告設定を読み込めませんでした。ONにする操作はできません
        </p>
      ) : (
        <>
          <Switches settings={settings} />
          <Delivery settings={settings} />
        </>
      )}
      {settings === null || settings.values[AD_MASTER_SETTING] ? <AdsStop /> : null}

      <Card title="広告設定の操作履歴（最新20件）">
        {overview === null ? (
          <p className="text-sm text-red-700">読み込めませんでした</p>
        ) : overview.recentAudit.length === 0 ? (
          <p className="text-sm">操作履歴はありません</p>
        ) : (
          <ul className="flex flex-col gap-2 text-xs">
            {overview.recentAudit.map((entry, index) => (
              <li key={index} data-ad-audit={entry.settingName} className="rounded-xl bg-slate-50 p-2">
                <span>{formatJstDateTime(new Date(entry.createdAt))}</span>{" "}
                <span className="font-semibold">{AD_SETTING_LABELS[entry.settingName]}</span>：
                {entry.oldValue ? "ON" : "OFF"} → {entry.newValue ? "ON" : "OFF"}{" "}
                <span className="text-foreground/60">実行者 {entry.actorUserIdPrefix ?? "（記録なし）"}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  );
}

function Switches({ settings }: { settings: AdSettings }) {
  const masterOn = settings.values[AD_MASTER_SETTING];
  return (
    <Card title="広告のスイッチ">
      <SwitchRow setting={AD_MASTER_SETTING} settings={settings} strong />
      {!masterOn ? (
        <p data-ads-master-off className="rounded-xl bg-orange-50 px-3 py-2 text-sm text-orange-900">
          広告全体がOFFのため、iOS・Androidのスイッチに関係なく広告は配信されません
        </p>
      ) : null}
      {AD_PLATFORMS.map((platform) => (
        <SwitchRow key={platform} setting={AD_PLATFORM_SETTINGS[platform]} settings={settings} />
      ))}
    </Card>
  );
}

function SwitchRow({ setting, settings, strong = false }: { setting: AdSettingKey; settings: AdSettings; strong?: boolean }) {
  const on = settings.values[setting];
  return (
    <div className="flex items-center justify-between gap-2" data-ad-setting={setting} data-on={String(on)}>
      <span className={strong ? "text-sm font-semibold" : "text-sm"}>
        {AD_SETTING_LABELS[setting]}：{on ? "ON" : "OFF"}
      </span>
      <SwitchForm setting={setting} on={on} updatedAt={settings.updatedAt} />
    </div>
  );
}

function Delivery({ settings }: { settings: AdSettings }) {
  return (
    <Card title="配信条件（設定からの判定）">
      {AD_PLATFORMS.map((platform) => {
        const blocks = adDeliveryBlocks(settings, platform);
        return (
          <div key={platform} data-ad-delivery={platform} data-allowed={String(blocks.length === 0)} className="text-sm">
            <p className="font-medium">
              {AD_PLATFORM_LABELS[platform]}：{blocks.length === 0 ? "設定上は配信可能" : "配信されません"}
            </p>
            {blocks.length > 0 ? (
              <ul className="list-disc pl-5 text-xs text-foreground/70">
                {blocks.map((block) => (
                  <li key={block}>{AD_DELIVERY_BLOCK_LABELS[block]}</li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
      <p className="text-xs text-foreground/50">
        この表示は設定からの判定です。アプリで実際に広告が表示されるか（実機での表示確認）は確認していません。広告の読み込みに失敗した場合や、同意が得られない場合は表示されません。開発・Preview版のアプリはテスト広告のみを表示します。
      </p>
    </Card>
  );
}

function SwitchForm({ setting, on, updatedAt }: { setting: AdSettingKey; on: boolean; updatedAt: string }) {
  if (on) {
    return (
      <form action={switchAdOffAction}>
        <input type="hidden" name="setting" value={setting} />
        <SubmitButton className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-600">
          OFFにする
        </SubmitButton>
      </form>
    );
  }
  return (
    <form action={switchAdOnAction} className="flex max-w-[60%] flex-col gap-1">
      <input type="hidden" name="setting" value={setting} />
      <input type="hidden" name="expectedUpdatedAt" value={updatedAt} />
      <label className="flex items-start gap-1 text-xs">
        <input type="checkbox" name="confirmed" required className="mt-0.5" />
        <span>AdMobの設定、広告IDの区別（テスト広告・実広告）、同意管理など、広告配信に必要な条件を確認しました</span>
      </label>
      <SubmitButton className="rounded-xl bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white">ONにする</SubmitButton>
    </form>
  );
}

// The stop of all ads: also shown when the settings could not be read.
function AdsStop() {
  return (
    <form action={switchAdOffAction} data-ads-stop>
      <input type="hidden" name="setting" value={AD_MASTER_SETTING} />
      <SubmitButton className="w-full rounded-xl border border-red-300 bg-white px-4 py-2.5 text-[15px] font-semibold text-red-600">
        広告全体を停止する
      </SubmitButton>
    </form>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}
