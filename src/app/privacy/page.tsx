import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { CONTACT_EMAIL, SITE_OPERATOR_NAME } from "@/lib/contact";
import { publicPageMetadata } from "@/lib/site";

// The privacy policy for the website and the iOS app (linked from the app and
// from App Store Connect). Fixed text only: no data access, no client code.
// The enactment date is shown only once the first publication date is fixed
// (it is not set before that). The same rule holds for the revision date:
// REVISION_DATE stays null until the publication date of this revision is
// fixed, and the page shows no revision date while it is null.

// The publication date of the current revision, e.g. "2027年1月10日"; null
// until it is fixed.
export const REVISION_DATE: string | null = null;

export const metadata: Metadata = publicPageMetadata({
  path: "/privacy",
  title: "プライバシーポリシー",
  description: "セールカレンダー（Webサイト・iOSアプリ）における利用者情報の取り扱いについて。",
});

// `items` is a bulleted list shown after the first `itemsAfter` paragraphs
// (all of them by default); `links` are external pages shown at the end.
type PolicySection = {
  heading: string;
  paragraphs: readonly string[];
  items?: readonly string[];
  itemsAfter?: number;
  links?: readonly { href: string; label: string }[];
};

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
      "iOSアプリでは、第5項の広告に関する同意や選択の内容が、同意管理ツールにより端末内に保存される場合があります。",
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
      "運営者は、これらの通信記録を広告目的や利用者個人の行動分析には利用せず、独自に長期間保存することはありません。",
      "iOSアプリの広告に伴う情報の取り扱いは、第5項のとおりです。",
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
      "Webサイトには、広告表示、広告目的のトラッキング、利用者の行動を分析するためのアクセス解析ツールは導入していません。",
      "iOSアプリには、Google LLCが提供する広告配信サービス「Google AdMob」（Google Mobile Ads SDK）を組み込んでおり、アプリ内に広告を表示する場合があります。広告の表示は運営者の設定により開始・停止し、広告が表示されない期間もあります。",
      "広告の表示やその準備に伴い、Google Mobile Ads SDKおよびGoogleは、次の情報を取得・利用する場合があります。",
      "これらの情報は、Googleにより、広告の表示、広告効果の測定や集計、不正行為の防止、SDKの不具合の診断や改善等のために利用される場合があります。",
      "運営者は、利用者の興味・関心に基づく広告（パーソナライズド広告）を使用しない方針で設定しています。パーソナライズされない広告であっても、広告の表示回数の制限、広告の集計レポート、不正行為の防止、おおよその地域やアプリの内容等に基づく広告の表示のために、上記の情報が利用される場合があります。",
      "iOSアプリは、端末の位置情報の利用許可を求めません。また、Google Mobile Ads SDKによるおおよその位置情報の自動収集を無効にする設定としています。ただし、通信に伴うIPアドレスに基づいて、おおよその地域が推定される場合があります。",
      "iOSアプリは、App Tracking Transparency（ATT）による許可を求めていません。ただし、上記のとおり、SDKが端末識別子等の情報を取り扱う場合があります。",
      "欧州経済領域、英国、スイス、米国の一部の州など、法令等に基づき同意の取得や選択肢の提供が求められる地域では、Googleの同意管理ツール（User Messaging Platform）により、広告に関する同意や選択肢の画面を表示する場合があります。",
      "対象地域であるなど表示の条件を満たす場合は、アプリのマイページから広告に関するプライバシー設定を開き、選択内容を確認・変更できます。",
      "Googleによる情報の取り扱いについては、次のページをご確認ください。",
    ],
    items: [
      "IPアドレス、およびIPアドレスから推定されるおおよその位置情報",
      "広告識別子その他のアプリ単位または開発者単位の端末識別子",
      "表示された広告等の広告データ",
      "広告やアプリに対するタップ等の操作情報",
      "クラッシュ情報、診断情報、アプリの起動時間等のパフォーマンス情報",
    ],
    itemsAfter: 3,
    links: [
      {
        href: "https://policies.google.com/technologies/partner-sites",
        label: "Googleのサービスを使用するサイトやアプリから収集した情報のGoogleによる使用",
      },
      { href: "https://policies.google.com/privacy", label: "Googleプライバシーポリシー" },
    ],
  },
  {
    heading: "6. Cookie",
    paragraphs: [
      "Webサイトの一般向けページには、利用者の識別や行動分析を目的としたCookieの利用機能を設けていません。",
      "運営者用の管理画面では、ログイン状態の維持等のためにCookieを使用します。",
      "iOSアプリでは、第5項のとおり、広告の表示のために端末識別子等が利用される場合があります。",
    ],
  },
  {
    heading: "7. 外部サイト",
    paragraphs: [
      "本サービスには、各セールの公式サイト等へのリンクが含まれます。",
      "リンク先における情報の取り扱いについては、各サイトのプライバシーポリシー等をご確認ください。",
      "本サービスで表示するリンクの一部は、楽天グループ株式会社が提供する「楽天アフィリエイト」を利用したリンクである場合があります。これらのリンクを経由して商品の購入等が行われた場合、運営者が報酬を受け取ることがあります。",
      "楽天アフィリエイトのリンクは、第5項のGoogle AdMobによる広告とは別の仕組みです。リンク先での情報の取り扱いは、楽天グループ株式会社のプライバシーポリシー等に従います。",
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
      "本サービスの提供および運営に必要な範囲で、Supabase、Vercel、Google AdMob（iOSアプリの広告配信）、メールサービス等の外部サービスを利用します。",
      "運営者は、サービス提供に必要な外部サービスの利用や、法令に基づく場合等を除き、利用者の情報を第三者へ提供しません。",
      "第5項の広告配信に伴い、Google Mobile Ads SDKを通じてGoogleが情報を取得・利用する場合があります。",
      "運営者は、利用者の情報を対価を得て販売することはありません。ただし、第5項の広告配信に伴う情報の取り扱いは、地域の法令によっては情報の「販売」や「共有」等に当たるとされる場合があります。そのような地域では、第5項の同意管理ツールにより選択肢を表示する場合があります。",
      "外部サービスにおける情報の取り扱いは、各事業者のプライバシーポリシー等に従います。",
    ],
  },
  {
    heading: "10. 情報の管理と削除",
    paragraphs: [
      "お気に入りや通知設定は、アプリ内の該当する操作から変更または削除できます。",
      "広告に関する同意や選択の内容は、第5項の表示の条件を満たす場合に、アプリのマイページから変更できます。",
      "端末内のアプリデータはアプリを削除することで削除できます。ただし、端末のバックアップや復元等の機能による取り扱いは、利用するOSの仕様に従います。",
      "お問い合わせいただいた情報の取り扱いや削除に関するご相談は、下記のお問い合わせ窓口までご連絡ください。",
    ],
  },
  {
    heading: "11. 改定",
    paragraphs: ["本ポリシーは、サービスの変更や法令等に応じて改定することがあります。", "改定内容は本ページに掲載します。"],
  },
];

function PolicyParagraph({ text }: { text: string }) {
  return <p className="text-sm leading-relaxed text-foreground/80">{text}</p>;
}

export default function PrivacyPolicyPage() {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
        <h1 className="text-xl font-bold">プライバシーポリシー</h1>
        <p className="text-sm leading-relaxed">{PRIVACY_POLICY_INTRO}</p>
        {PRIVACY_POLICY_SECTIONS.map((section) => (
          <section key={section.heading} className="flex flex-col gap-2 rounded-2xl bg-white px-4 py-4 shadow-sm">
            <h2 className="text-[15px] font-semibold">{section.heading}</h2>
            {section.paragraphs.slice(0, section.itemsAfter).map((paragraph) => (
              <PolicyParagraph key={paragraph} text={paragraph} />
            ))}
            {section.items !== undefined && (
              <ul className="list-disc pl-5 text-sm leading-relaxed text-foreground/80">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {section.itemsAfter !== undefined &&
              section.paragraphs
                .slice(section.itemsAfter)
                .map((paragraph) => <PolicyParagraph key={paragraph} text={paragraph} />)}
            {section.links !== undefined && (
              <ul className="flex flex-col gap-1 text-sm leading-relaxed">
                {section.links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href} className="break-all text-blue-600 underline" rel="noopener noreferrer">
                      {link.label}
                      <span className="block text-xs text-foreground/60">{link.href}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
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
        {REVISION_DATE !== null && <p className="text-sm text-foreground/80">改定日：{REVISION_DATE}</p>}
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
