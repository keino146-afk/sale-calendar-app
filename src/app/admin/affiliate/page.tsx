import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { SubmitButton } from "../_components/SubmitButton";
import { switchOffAction, switchOnAction } from "./actions";
import { requireAdmin } from "@/server/auth/admin-session";
import { getAffiliateOverview, getAffiliateSettings, type AffiliateOverview } from "@/server/data/admin-affiliate";
import {
  AFFILIATE_DONE_MESSAGES,
  AFFILIATE_ERROR_MESSAGES,
  AFFILIATE_PLATFORMS,
  AFFILIATE_PROVIDERS,
  AUDIT_ACTION_LABELS,
  MASTER_SETTING,
  PLATFORM_LABELS,
  PROVIDER_LABELS,
  isAffiliateSettingKey,
  pairSetting,
  pickMessage,
  settingLabel,
  type AffiliateSettingKey,
  type AffiliateSettings,
} from "@/lib/affiliate-admin";
import { formatJstDateTime } from "@/lib/jst";

// Affiliate switches (master and provider x platform), the allowed hosts and
// provider mapping (read-only: they change only through approved
// migrations) and the recent operation history. Switching on needs a
// confirmation and the loaded version; switching off never does, and the
// master stop is offered even when nothing could be read.

export default async function AdminAffiliatePage({ searchParams }: PageProps<"/admin/affiliate">) {
  await connection();
  const supabase = await requireAdmin();
  const { done, error } = await searchParams;
  const doneMessage = pickMessage(AFFILIATE_DONE_MESSAGES, done);
  const errorMessage = error === undefined ? null : (pickMessage(AFFILIATE_ERROR_MESSAGES, error) ?? AFFILIATE_ERROR_MESSAGES.failed);

  let settings: AffiliateSettings | null;
  try {
    settings = await getAffiliateSettings(supabase);
  } catch (loadError) {
    console.error(`[admin] affiliate settings failed: ${loadError instanceof Error ? loadError.name : "UnknownError"}`);
    settings = null;
  }
  let overview: AffiliateOverview | null;
  try {
    overview = await getAffiliateOverview(supabase);
  } catch (loadError) {
    console.error(`[admin] affiliate overview failed: ${loadError instanceof Error ? loadError.name : "UnknownError"}`);
    overview = null;
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
      <Link href="/admin" className="w-fit text-sm text-blue-600">
        ‹ 一覧へ戻る
      </Link>
      <h2 className="text-xl font-bold">アフィリエイト設定</h2>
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
        <p role="alert" data-settings-load-failed className="rounded-2xl bg-red-50 px-4 py-3 text-center text-sm text-red-700">
          設定を読み込めませんでした。ONにする操作はできません
        </p>
      ) : (
        <Switches settings={settings} />
      )}
      {settings === null || settings.values[MASTER_SETTING] ? <MasterStop /> : null}

      <Card title="許可ホスト（閲覧のみ）">
        <p className="text-xs text-foreground/60">追加・変更・削除は、公式資料で確認したあと承認済みのMigrationで行います。</p>
        {overview === null ? (
          <LoadFailed />
        ) : overview.allowedHosts.length === 0 ? (
          <p data-no-hosts className="text-sm">許可ホストは未登録です（URLを保存できません）</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {overview.allowedHosts.map((row) => (
              <li key={`${row.provider}/${row.host}`} data-host={row.host}>
                {PROVIDER_LABELS[row.provider]}：<span className="font-mono">{row.host}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="提供元と店舗（閲覧のみ）">
        {overview === null ? (
          <LoadFailed />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {overview.providerRetailers.map((row) => (
              <li key={row.provider} data-mapping={row.provider}>
                {PROVIDER_LABELS[row.provider]} → {row.retailerName}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="最近の操作（最新20件）">
        {overview === null ? (
          <LoadFailed />
        ) : overview.recentAudit.length === 0 ? (
          <p className="text-sm">操作履歴はありません</p>
        ) : (
          <ul className="flex flex-col gap-2 text-xs">
            {overview.recentAudit.map((entry, index) => (
              <li key={index} data-audit={entry.action} className="rounded-xl bg-slate-50 p-2">
                <span>{formatJstDateTime(new Date(entry.createdAt))}</span>{" "}
                <span className="font-semibold">{AUDIT_ACTION_LABELS[entry.action] ?? entry.action}</span>{" "}
                {entry.settingName !== null ? (
                  <span>
                    {isAffiliateSettingKey(entry.settingName) ? settingLabel(entry.settingName) : entry.settingName}：
                    {entry.oldValue ? "ON" : "OFF"} → {entry.newValue ? "ON" : "OFF"}
                  </span>
                ) : null}
                {entry.saleEventId !== null ? (
                  <Link href={`/admin/sales/${entry.saleEventId}/affiliate`} className="text-blue-600">
                    セール
                  </Link>
                ) : null}
                {entry.urlHost !== null ? <span className="font-mono"> {entry.urlHost}</span> : null}{" "}
                <span className="text-foreground/60">実行者 {entry.actorUserIdPrefix ?? "（記録なし）"}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </main>
  );
}

function Switches({ settings }: { settings: AffiliateSettings }) {
  const masterOn = settings.values[MASTER_SETTING];
  return (
    <Card title="スイッチ">
      <div className="flex items-center justify-between gap-2" data-setting={MASTER_SETTING} data-on={String(masterOn)}>
        <span className="text-sm font-semibold">
          {settingLabel(MASTER_SETTING)}：{masterOn ? "ON" : "OFF"}
        </span>
        <SwitchForm setting={MASTER_SETTING} on={masterOn} updatedAt={settings.updatedAt} />
      </div>
      {!masterOn ? (
        <p data-master-off className="rounded-xl bg-orange-50 px-3 py-2 text-sm text-orange-900">
          全体がOFFのため、すべてのアフィリエイトリンクは配信されません
        </p>
      ) : null}
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="text-left font-normal text-foreground/60">提供元</th>
            {AFFILIATE_PLATFORMS.map((platform) => (
              <th key={platform} className="text-left font-normal text-foreground/60">
                {PLATFORM_LABELS[platform]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {AFFILIATE_PROVIDERS.map((provider) => (
            <tr key={provider}>
              <td className="py-1">{PROVIDER_LABELS[provider]}</td>
              {AFFILIATE_PLATFORMS.map((platform) => {
                const key = pairSetting(provider, platform);
                const on = settings.values[key];
                return (
                  <td key={platform} className="py-1 align-top" data-setting={key} data-on={String(on)}>
                    <span className="block">{on ? "ON" : "OFF"}</span>
                    <SwitchForm setting={key} on={on} updatedAt={settings.updatedAt} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function SwitchForm({ setting, on, updatedAt }: { setting: AffiliateSettingKey; on: boolean; updatedAt: string }) {
  if (on) {
    return (
      <form action={switchOffAction}>
        <input type="hidden" name="setting" value={setting} />
        <SubmitButton className="rounded-xl border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-600">
          OFFにする
        </SubmitButton>
      </form>
    );
  }
  return (
    <form action={switchOnAction} className="flex flex-col gap-1">
      <input type="hidden" name="setting" value={setting} />
      <input type="hidden" name="expectedUpdatedAt" value={updatedAt} />
      <label className="flex items-start gap-1 text-xs">
        <input type="checkbox" name="confirmed" required className="mt-0.5" />
        <span>媒体登録など必要な条件を満たしていることを確認しました</span>
      </label>
      <SubmitButton className="rounded-xl bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white">ONにする</SubmitButton>
    </form>
  );
}

// The master stop: also shown when the settings could not be read.
function MasterStop() {
  return (
    <form action={switchOffAction} data-master-stop>
      <input type="hidden" name="setting" value={MASTER_SETTING} />
      <SubmitButton className="w-full rounded-xl border border-red-300 bg-white px-4 py-2.5 text-[15px] font-semibold text-red-600">
        アフィリエイト全体を停止する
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

function LoadFailed() {
  return <p className="text-sm text-red-700">読み込めませんでした</p>;
}
