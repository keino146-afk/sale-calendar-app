import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { CONTACT_EMAIL, SITE_OPERATOR_NAME } from "@/lib/contact";
import { publicPageMetadata } from "@/lib/site";

// The privacy policy for the website and the iOS app (linked from the app and
// from App Store Connect). Fixed text only: no data access, no client code.
// The enactment date is shown only once the first publication date is fixed
// (it is not set before that).

export const metadata: Metadata = publicPageMetadata({
  path: "/privacy",
  title: "プライバシーポリシー",
  description: "セールカレンダー（Webサイト・iOSアプリ）における利用者情報の取り扱いについて。",
});

type PolicySection = { heading: string; paragraphs: readonly string[] };

const PRIVACY_POLICY_INTRO = `${SITE_OPERATOR_NAME}（以下「運営者」）は、Webサイト「セールカレンダー」およびiOSアプリ「セールカレンダー」（以下「本サービス」）における利用者の情報の取り扱いについて、以下のとおり定めます。`;

const PRIVACY_POLICY_SECTIONS: readonly PolicySection[] = [
  {
    heading: "1. 本サービスについて",
    paragraphs: [
      "本サービスは、楽天市場、Amazon、Qoo10などのセール開催情報を確認するためのサービスです。",
      "一般利用者向けの会員登録やログインは必要ありません。アプリの利用にあたり、氏名、メールアドレス、電話番号、正確な位置情報等の入力や取得を求める機能はありません。",
      "ただし、利用者がメールでお問い合わせを行う場合には、お問い合わせに必要な情報を受け取ります。",
    ],
  },
  {
    heading: "2. 端末内に保存する情報",
    paragraphs: [
      "アプリは、お気に入りに登録した店舗やセール、通知設定、通知履歴、バッジ表示等に必要な情報を利用者の端末内に保存します。",
      "利用者ごとのお気に入りや設定を管理するための一般利用者向けのアカウントやサーバー保存機能は設けていません。",
      "ただし、次項のとおり、セール情報の取得時には店舗やセールの識別子が通信内容に含まれる場合があります。",
    ],
  },
  {
    heading: "3. 通信に伴い取り扱われる情報",
    paragraphs: [
      "本サービスは、セール情報の提供のためにSupabaseを、Webサイトの提供のためにVercelを利用しています。",
      "セール情報の取得時には、表示対象やお気に入りに登録したセールの識別番号、店舗の識別名等を問い合わせ条件として送信する場合があります。",
      "新着通知等の機能により、アプリがバックグラウンドで公開セール情報を取得する場合もあります。",
      "通信に伴い、IPアドレス、利用環境、リクエスト内容、通信時刻等がサービス提供者のシステムで処理・記録される場合があります。",
      "運営者は、これらの通信記録を、不具合の調査、セキュリティの確保、サービスの維持に必要な範囲で利用します。",
      "広告目的や利用者個人の行動分析には利用せず、運営者が独自に長期間保存することはありません。",
      "サービス提供者によるログの保存期間は、各サービスの契約プラン、設定および方針に従います。",
    ],
  },
  {
    heading: "4. 通知",
    paragraphs: [
      "アプリは、端末内で表示するローカル通知を使用します。",
      "リモートプッシュ通知のためのプッシュ通知トークンを取得・送信する機能はありません。",
      "通知はアプリ内の設定や端末の設定から変更できます。新着情報の取得時期はOSの動作にも依存します。",
    ],
  },
  {
    heading: "5. 広告、アクセス解析、トラッキング",
    paragraphs: [
      "本サービスの現在の機能には、広告表示、広告目的のトラッキング、利用者の行動を分析するためのアクセス解析ツールは導入していません。",
    ],
  },
  {
    heading: "6. Cookie",
    paragraphs: [
      "Webサイトの一般向けページには、利用者の識別や行動分析を目的としたCookieの利用機能を設けていません。",
      "運営者用の管理画面では、ログイン状態の維持等のためにCookieを使用します。",
    ],
  },
  {
    heading: "7. 外部サイト",
    paragraphs: [
      "本サービスには、各セールの公式サイト等へのリンクが含まれます。",
      "リンク先における情報の取り扱いについては、各サイトのプライバシーポリシー等をご確認ください。",
    ],
  },
  {
    heading: "8. お問い合わせ",
    paragraphs: [
      "メールでお問い合わせいただいた場合、運営者はメールアドレスおよびお問い合わせ内容を受け取ります。",
      "これらの情報は、お問い合わせへの回答、不具合の調査、セール情報の訂正、サービスの改善に必要な範囲で利用します。",
      "お問い合わせメールは対応完了後3か月を目安に削除します。ただし、継続対応や法令等に基づき保管が必要な場合を除きます。",
    ],
  },
  {
    heading: "9. 外部サービスの利用と第三者への提供",
    paragraphs: [
      "本サービスの提供および運営に必要な範囲で、Supabase、Vercel、メールサービス等の外部サービスを利用します。",
      "運営者は、サービス提供に必要な外部サービスの利用や、法令に基づく場合等を除き、利用者の情報を第三者へ提供しません。",
      "利用者の情報を販売することはありません。",
    ],
  },
  {
    heading: "10. 情報の管理と削除",
    paragraphs: [
      "お気に入りや通知設定は、アプリ内の該当する操作から変更または削除できます。",
      "端末内のアプリデータはアプリを削除することで削除できます。ただし、端末のバックアップや復元等の機能による取り扱いは、利用するOSの仕様に従います。",
      "お問い合わせいただいた情報の取り扱いや削除に関するご相談は、下記のお問い合わせ窓口までご連絡ください。",
    ],
  },
  {
    heading: "11. 改定",
    paragraphs: ["本ポリシーは、サービスの変更や法令等に応じて改定することがあります。", "改定内容は本ページに掲載します。"],
  },
];

export default function PrivacyPolicyPage() {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
        <h1 className="text-xl font-bold">プライバシーポリシー</h1>
        <p className="text-sm leading-relaxed">{PRIVACY_POLICY_INTRO}</p>
        {PRIVACY_POLICY_SECTIONS.map((section) => (
          <section key={section.heading} className="flex flex-col gap-2 rounded-2xl bg-white px-4 py-4 shadow-sm">
            <h2 className="text-[15px] font-semibold">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} className="text-sm leading-relaxed text-foreground/80">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <section className="flex flex-col gap-2 rounded-2xl bg-white px-4 py-4 shadow-sm">
          <h2 className="text-[15px] font-semibold">12. お問い合わせ窓口</h2>
          <p className="text-sm leading-relaxed text-foreground/80">
            <span className="block">{SITE_OPERATOR_NAME}</span>
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-blue-600 underline">
              {CONTACT_EMAIL}
            </a>
          </p>
        </section>
        <p className="text-sm text-foreground/80">制定日：2026年12月21日</p>
        <nav aria-label="関連ページ" className="flex flex-col gap-2">
          <Link
            href="/support"
            className="rounded-xl border border-blue-500 bg-white px-4 py-2.5 text-center text-[15px] font-semibold text-blue-500"
          >
            サポート・お問い合わせ
          </Link>
          <Link href="/" className="rounded-xl bg-blue-500 px-4 py-2.5 text-center text-[15px] font-semibold text-white">
            ホームへ戻る
          </Link>
        </nav>
      </main>
      <SiteFooter />
    </>
  );
}
