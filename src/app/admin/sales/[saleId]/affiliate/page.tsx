import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { SubmitButton } from "../../../_components/SubmitButton";
import {
  approveAffiliateLinkAction,
  disableAffiliateLinkAction,
  enableAffiliateLinkAction,
  revokeAffiliateLinkAction,
  saveAffiliateLinkAction,
} from "./actions";
import { requireAdmin } from "@/server/auth/admin-session";
import {
  getAffiliateOverview,
  getAffiliateSale,
  getAffiliateSettings,
  getSaleAffiliateLink,
  type AffiliateOverview,
  type AffiliateSaleDto,
} from "@/server/data/admin-affiliate";
import {
  AFFILIATE_DONE_MESSAGES,
  AFFILIATE_ERROR_MESSAGES,
  AFFILIATE_PLATFORMS,
  AFFILIATE_URL_MAX_LENGTH,
  DELIVERY_BLOCK_LABELS,
  LINK_STATE_LABELS,
  PLATFORM_LABELS,
  PROVIDER_LABELS,
  affiliateUrlHost,
  deliveryBlocks,
  linkState,
  pickMessage,
  type AffiliateLink,
  type AffiliateSettings,
  type LinkState,
} from "@/lib/affiliate-admin";
import { formatJstDateTime } from "@/lib/jst";

// One sale's affiliate link: register or change the URL, approve it, enable,
// stop or withdraw the approval. The official source URL is shown read-only
// and is never changed here (that stays in the normal edit form). Only the
// actions the current state allows are offered; each is checked again by its
// Server Action and by the database.

type AffiliateData = { link: AffiliateLink | null; settings: AffiliateSettings; overview: AffiliateOverview };

const STATE_TONES: Record<LinkState, string> = {
  unregistered: "bg-slate-100 text-slate-700",
  pending: "bg-amber-100 text-amber-900",
  approved_disabled: "bg-blue-100 text-blue-800",
  approved_enabled: "bg-emerald-100 text-emerald-900",
};

export default async function AdminSaleAffiliatePage({
  params,
  searchParams,
}: PageProps<"/admin/sales/[saleId]/affiliate">) {
  // connection(), requireAdmin() and notFound() work by throwing; keep them
  // outside try/catch.
  await connection();
  const supabase = await requireAdmin();
  const { saleId } = await params;
  const { done, error } = await searchParams;
  const doneMessage = pickMessage(AFFILIATE_DONE_MESSAGES, done);
  const errorMessage = error === undefined ? null : (pickMessage(AFFILIATE_ERROR_MESSAGES, error) ?? AFFILIATE_ERROR_MESSAGES.failed);

  let sale: AffiliateSaleDto | null;
  try {
    sale = await getAffiliateSale(supabase, saleId);
  } catch (loadError) {
    console.error(`[admin] affiliate sale failed: ${loadError instanceof Error ? loadError.name : "UnknownError"}`);
    return (
      <Shell saleId={null}>
        <p className="rounded-2xl bg-white px-4 py-6 text-center text-sm shadow-sm">セール情報を読み込めませんでした</p>
      </Shell>
    );
  }
  if (sale === null) notFound();

  // Read separately: if any of these fails, the page still shows the sale
  // and its official URL, but offers no approval or enabling.
  let data: AffiliateData | null;
  try {
    const [link, settings, overview] = await Promise.all([
      getSaleAffiliateLink(supabase, sale.id),
      getAffiliateSettings(supabase),
      getAffiliateOverview(supabase),
    ]);
    data = { link, settings, overview };
  } catch (loadError) {
    console.error(`[admin] affiliate data failed: ${loadError instanceof Error ? loadError.name : "UnknownError"}`);
    data = null;
  }

  return (
    <Shell saleId={sale.id}>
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
      <article className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
        <h2 className="text-xl font-bold">アフィリエイト設定</h2>
        <p className="text-sm">{sale.title}</p>
        <section data-official-url className="flex flex-col gap-1 rounded-xl bg-slate-50 p-3">
          <h3 className="text-sm text-foreground/60">公式ページURL（変更はセール編集から）</h3>
          <p className="break-all text-xs text-foreground/70">{sale.sourceUrl}</p>
        </section>
      </article>
      {data === null ? (
        <p role="alert" data-affiliate-load-failed className="rounded-2xl bg-red-50 px-4 py-3 text-center text-sm text-red-700">
          アフィリエイト設定を読み込めませんでした。承認や有効化はできません
        </p>
      ) : (
        <AffiliateSection sale={sale} data={data} />
      )}
    </Shell>
  );
}

function AffiliateSection({ sale, data }: { sale: AffiliateSaleDto; data: AffiliateData }) {
  const mapping = data.overview.providerRetailers.find((row) => row.retailerId === sale.retailer.id);
  const provider = mapping?.provider ?? null;
  const { link } = data;
  const state = linkState(link);
  const archived = sale.status === "archived";

  return (
    <article className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-foreground/60">ショップ</dt>
        <dd>{sale.retailer.name}</dd>
        <dt className="text-foreground/60">提供元</dt>
        <dd data-provider={provider ?? "none"}>
          {provider === null ? "この店舗はアフィリエイト対象外です" : `${PROVIDER_LABELS[provider]}（ショップから自動で決まります）`}
        </dd>
        <dt className="text-foreground/60">状態</dt>
        <dd>
          <span data-link-state={state} className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE_TONES[state]}`}>
            {LINK_STATE_LABELS[state]}
          </span>
        </dd>
        {link !== null ? (
          <>
            <dt className="text-foreground/60">ホスト</dt>
            <dd>{affiliateUrlHost(link.url) ?? "（形式不明）"}</dd>
            <dt className="text-foreground/60">承認日時</dt>
            <dd>{link.approvedAt !== null ? formatJstDateTime(new Date(link.approvedAt)) : "未承認"}</dd>
          </>
        ) : null}
      </dl>
      {link !== null ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-sm text-foreground/60">登録済みのアフィリエイトURL</h3>
          <p data-affiliate-url className="break-all rounded-xl bg-slate-50 p-3 text-xs">
            {link.url}
          </p>
        </section>
      ) : null}

      <section aria-label="配信条件" className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">配信条件（設定からの判定）</h3>
        {AFFILIATE_PLATFORMS.map((platform) => {
          const blocks = deliveryBlocks({
            platform,
            provider,
            link,
            allowedHosts: data.overview.allowedHosts,
            saleStatus: sale.status,
            retailerActive: sale.retailer.isActive,
            settings: data.settings,
          });
          return (
            <div key={platform} data-delivery={platform} className="rounded-xl bg-slate-50 p-3 text-sm">
              <p className="font-medium">
                {PLATFORM_LABELS[platform]}：{blocks.length === 0 ? "配信条件を満たしています" : "配信されません"}
              </p>
              {blocks.length > 0 ? (
                <ul className="list-disc pl-5 text-xs text-foreground/70">
                  {blocks.map((block) => (
                    <li key={block}>{DELIVERY_BLOCK_LABELS[block]}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
        <p className="text-xs text-foreground/50">
          この表示は設定からの判定です。アプリで実際に表示されるかは確認していません（最終判定は公開用のRPC）。
        </p>
      </section>

      {provider !== null && !archived ? <UrlForm saleId={sale.id} link={link} /> : null}
      {link !== null && !archived ? <LinkActions saleId={sale.id} link={link} /> : null}
      {link !== null && archived ? <StopActions saleId={sale.id} link={link} /> : null}
    </article>
  );
}

function Hidden({ saleId, link }: { saleId: string; link: AffiliateLink | null }) {
  return (
    <>
      <input type="hidden" name="saleId" value={saleId} />
      {link !== null ? <input type="hidden" name="linkId" value={link.id} /> : null}
      {/* The version this page shows; empty for a sale's first link. */}
      <input type="hidden" name="expectedUpdatedAt" value={link?.updatedAt ?? ""} />
    </>
  );
}

function Confirm({ children }: { children: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name="confirmed" required className="mt-1" />
      <span>{children}</span>
    </label>
  );
}

function UrlForm({ saleId, link }: { saleId: string; link: AffiliateLink | null }) {
  return (
    <form action={saveAffiliateLinkAction} className="flex flex-col gap-2">
      <Hidden saleId={saleId} link={link} />
      <label className="flex flex-col gap-1 text-sm">
        <span>アフィリエイトURL（発行されたURLをそのまま貼り付けてください）</span>
        {/* type="text": the browser must not rewrite the URL. */}
        <input
          type="text"
          inputMode="url"
          name="affiliateUrl"
          required
          maxLength={AFFILIATE_URL_MAX_LENGTH}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={link?.url}
          className="rounded-xl border border-black/10 px-3 py-2 font-mono text-xs"
        />
      </label>
      {link?.approvalStatus === "approved" ? (
        <Confirm>保存すると承認が解除され、配信が止まることを確認しました</Confirm>
      ) : null}
      <SubmitButton className="w-full rounded-xl bg-blue-500 px-4 py-2.5 text-[15px] font-semibold text-white">
        URLを保存
      </SubmitButton>
    </form>
  );
}

function LinkActions({ saleId, link }: { saleId: string; link: AffiliateLink }) {
  const state = linkState(link);
  return (
    <section aria-label="操作" className="flex flex-col gap-3">
      {state === "pending" ? (
        <form action={approveAffiliateLinkAction} className="flex flex-col gap-2">
          <Hidden saleId={saleId} link={link} />
          <Confirm>表示中のURLが、提供元の公式ツールで発行されたものと完全に一致することを確認しました</Confirm>
          <SubmitButton className="w-full rounded-xl bg-blue-500 px-4 py-2.5 text-[15px] font-semibold text-white">
            このURLを承認する
          </SubmitButton>
        </form>
      ) : null}
      {state === "approved_disabled" ? (
        <form action={enableAffiliateLinkAction} className="flex flex-col gap-2">
          <Hidden saleId={saleId} link={link} />
          <Confirm>有効にすると、全体と提供元・OSのスイッチがONのときにアプリで配信されることを確認しました</Confirm>
          <SubmitButton className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-[15px] font-semibold text-white">
            配信を有効にする
          </SubmitButton>
        </form>
      ) : null}
      <StopActions saleId={saleId} link={link} />
    </section>
  );
}

// Always offered when they apply: no confirmation, no loaded version needed.
function StopActions({ saleId, link }: { saleId: string; link: AffiliateLink }) {
  return (
    <>
      {link.isEnabled ? (
        <form action={disableAffiliateLinkAction}>
          <input type="hidden" name="saleId" value={saleId} />
          <input type="hidden" name="linkId" value={link.id} />
          <SubmitButton className="w-full rounded-xl border border-red-300 bg-white px-4 py-2.5 text-[15px] font-semibold text-red-600">
            配信を停止する
          </SubmitButton>
        </form>
      ) : null}
      {link.approvalStatus === "approved" ? (
        <form action={revokeAffiliateLinkAction}>
          <input type="hidden" name="saleId" value={saleId} />
          <input type="hidden" name="linkId" value={link.id} />
          <SubmitButton className="w-full rounded-xl border border-red-300 bg-white px-4 py-2.5 text-[15px] font-semibold text-red-600">
            承認を取り消す
          </SubmitButton>
        </form>
      ) : null}
    </>
  );
}

function Shell({ saleId, children }: { saleId: string | null; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
      <Link href={saleId === null ? "/admin" : `/admin/sales/${saleId}`} className="w-fit text-sm text-blue-600">
        ‹ {saleId === null ? "一覧へ戻る" : "セール詳細へ戻る"}
      </Link>
      {children}
    </main>
  );
}
