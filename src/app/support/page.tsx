import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { CONTACT_EMAIL } from "@/lib/contact";
import { publicPageMetadata } from "@/lib/site";

// The support page for the website and the iOS app (linked from the app and
// from App Store Connect). Fixed text and a mailto link only: no form, no
// data access, no client code.

export const metadata: Metadata = publicPageMetadata({
  path: "/support",
  title: "サポート・お問い合わせ",
  description: "セールカレンダー（Webサイト・iOSアプリ）の不具合、セール情報の誤り、ご意見・ご要望の受付窓口です。",
});

const SUPPORT_TOPICS = ["アプリやWebサイトの不具合", "セール情報やリンク先の誤り", "ご意見、ご要望"] as const;

const SUPPORT_FAQ: readonly { question: string; answer: readonly string[] }[] = [
  {
    question: "お気に入りや通知設定はどこに保存されますか？",
    answer: ["ご利用の端末内に保存されます。", "専用の機種変更時の引き継ぎ機能はありません。"],
  },
  {
    question: "通知が届きません。",
    answer: [
      "アプリ内の通知設定と端末の通知許可設定をご確認ください。",
      "バックグラウンドでの新着情報取得や通知のタイミングは、端末やOSの動作状況により異なる場合があります。",
    ],
  },
  {
    question: "セール情報が実際と異なっています。",
    answer: [
      "最新のセール情報は各公式サイトをご確認ください。",
      "情報に誤りがある場合は、該当するセール名と公式情報の出典を添えてお問い合わせください。",
    ],
  },
];

const CARD = "flex flex-col gap-2 rounded-2xl bg-white px-4 py-4 shadow-sm";

export default function SupportPage() {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pb-12 pt-6">
        <h1 className="text-xl font-bold">サポート・お問い合わせ</h1>
        <p className="text-sm leading-relaxed">セールカレンダーをご利用いただきありがとうございます。</p>
        <section className={CARD}>
          <h2 className="text-[15px] font-semibold">以下のお問い合わせを受け付けています。</h2>
          <ul className="list-disc pl-5 text-sm leading-relaxed text-foreground/80">
            {SUPPORT_TOPICS.map((topic) => (
              <li key={topic}>{topic}</li>
            ))}
          </ul>
        </section>
        <section className={CARD}>
          <h2 className="text-[15px] font-semibold">お問い合わせ先</h2>
          <p className="text-sm">
            <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-blue-600 underline">
              {CONTACT_EMAIL}
            </a>
          </p>
          <p className="text-sm leading-relaxed text-foreground/80">
            不具合についてお問い合わせいただく際は、可能な範囲で、端末の機種、OSのバージョン、問題が発生した画面、操作内容等をお知らせください。
          </p>
          <p className="text-sm leading-relaxed text-foreground/80">
            パスワードや決済情報などの機密情報は送信しないでください。
          </p>
        </section>
        <section className={CARD}>
          <h2 className="text-[15px] font-semibold">よくある質問</h2>
          <dl className="flex flex-col gap-3 text-sm leading-relaxed">
            {SUPPORT_FAQ.map((item) => (
              <div key={item.question}>
                <dt className="font-semibold">Q. {item.question}</dt>
                <dd className="text-foreground/80">
                  A.{" "}
                  {item.answer.map((sentence) => (
                    <span key={sentence} className="block">
                      {sentence}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <nav aria-label="関連ページ" className="flex flex-col gap-2">
          <Link
            href="/privacy"
            className="rounded-xl border border-blue-500 bg-white px-4 py-2.5 text-center text-[15px] font-semibold text-blue-500"
          >
            プライバシーポリシー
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
