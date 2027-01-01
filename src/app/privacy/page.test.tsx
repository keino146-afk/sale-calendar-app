import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPolicyPage, { metadata } from "./page";
import { REVISION_DATE } from "./revision-date";

// Fixed text only: rendered without any mock, because the page reads nothing.

const html = renderToStaticMarkup(<PrivacyPolicyPage />);
const text = html.replace(/<[^>]+>/g, "");

describe("privacy policy page", () => {
  it("shows the title, the operator and all twelve sections in order", () => {
    expect(html).toContain("<h1");
    expect(text).toContain("プライバシーポリシー");
    expect(text).toContain("セールカレンダー運営（以下「運営者」）は、Webサイト「セールカレンダー」およびiOSアプリ「セールカレンダー」");
    const headings = [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map(([, heading]) => heading);
    expect(headings).toEqual([
      "1. 本サービスについて",
      "2. 端末内に保存する情報",
      "3. 通信に伴い取り扱われる情報",
      "4. 通知",
      "5. 広告、アクセス解析、トラッキング",
      "6. Cookie",
      "7. 外部サイト",
      "8. お問い合わせ",
      "9. 外部サービスの利用と第三者への提供",
      "10. 情報の管理と削除",
      "11. 改定",
      "12. お問い合わせ窓口",
    ]);
  });

  it("states the approved handling: identifiers in requests, logs, local notifications, contact mail", () => {
    // What is sent and recorded is stated, not denied.
    expect(text).toContain("お気に入りに登録したセールの識別番号、店舗の識別名等を問い合わせ条件として送信する場合があります。");
    expect(text).toContain("IPアドレス、利用環境、リクエスト内容、通信時刻等がサービス提供者のシステムで処理・記録される場合があります。");
    expect(text).toContain("運営者は、これらの通信記録を広告目的や利用者個人の行動分析には利用せず、独自に長期間保存することはありません。");
    expect(text).toContain("サービス提供者によるログの保存期間は、各サービスの契約プラン、設定および方針に従います。");
    expect(text).toContain("リモートプッシュ通知のためのプッシュ通知トークンを取得・送信する機能はありません。");
    expect(text).toContain("お問い合わせメールは対応完了後3か月を目安に削除します。");
    expect(text).toContain("運営者は、利用者の情報を対価を得て販売することはありません。");
    // The Web statement is scoped to the website (the iOS app has AdMob).
    expect(text).toContain(
      "Webサイトには、広告表示、広告目的のトラッキング、利用者の行動を分析するためのアクセス解析ツールは導入していません。",
    );
    expect(text).not.toContain("本サービスの現在の機能には、広告表示");
    // No fixed retention days and no blanket "no data collected" claim.
    expect(text).not.toMatch(/\d+日間|一切収集しません|収集しません/);
  });

  it("describes AdMob in the iOS app as it is implemented, without over-claiming", () => {
    // AdMob in the iOS app, ads may or may not be shown (delivery is switched by the operator).
    expect(text).toContain(
      "iOSアプリには、Google LLCが提供する広告配信サービス「Google AdMob」（Google Mobile Ads SDK）を組み込んでおり、アプリ内に広告を表示する場合があります。",
    );
    expect(text).toContain("広告が表示されない期間もあります。");
    // The data the SDK may handle (Google's iOS data disclosure).
    for (const item of [
      "IPアドレス、およびIPアドレスから推定されるおおよその位置情報",
      "広告識別子その他のアプリ単位または開発者単位の端末識別子",
      "表示された広告等の広告データ",
      "広告やアプリに対するタップ等の操作情報",
      "クラッシュ情報、診断情報、アプリの起動時間等のパフォーマンス情報",
    ]) {
      expect(html).toContain(`<li>${item}</li>`);
    }
    // Non-personalized ads still use data.
    expect(text).toContain("パーソナライズされない広告であっても、");
    // No location permission and SDK location collection off, but IP-based region remains possible.
    expect(text).toContain("iOSアプリは、端末の位置情報の利用許可を求めません。");
    expect(text).toContain("ただし、通信に伴うIPアドレスに基づいて、おおよその地域が推定される場合があります。");
    // No ATT prompt, without denying the identifiers the SDK handles.
    expect(text).toContain(
      "iOSアプリは、App Tracking Transparency（ATT）による許可を求めていません。ただし、上記のとおり、SDKが端末識別子等の情報を取り扱う場合があります。",
    );
    // UMP: only where the display conditions are met, from My Page.
    expect(text).toContain("欧州経済領域、英国、スイス、米国の一部の州など");
    expect(text).toContain("表示する場合があります。");
    expect(text).toContain("対象地域であるなど表示の条件を満たす場合は、アプリのマイページから広告に関するプライバシー設定を開き");
    // Google's pages, as plain full URLs.
    expect(html).toContain('href="https://policies.google.com/technologies/partner-sites"');
    expect(html).toContain('href="https://policies.google.com/privacy"');
    expect(text).toContain("https://policies.google.com/technologies/partner-sites");
    // Sale/share: not an absolute denial of regional-law categories.
    expect(text).toContain("地域の法令によっては情報の「販売」や「共有」等に当たるとされる場合があります。");
    // Rakuten affiliate links, separate from AdMob ads.
    expect(text).toContain("「楽天アフィリエイト」を利用したリンクである場合があります。");
    expect(text).toContain("運営者が報酬を受け取ることがあります。");
    expect(text).toContain("楽天アフィリエイトのリンクは、第5項のGoogle AdMobによる広告とは別の仕組みです。");
  });

  it("makes none of the unverified claims about ads, location, tracking or consent", () => {
    expect(text).not.toMatch(
      /一切|トラッキング(は|を)行い?ません|トラッキングしません|位置情報(は|を)(取得|収集|利用)しません|個人情報を収集しません|広告配信を開始しました|広告を表示しています|Androidアプリ.*広告|同意(画面)?を確認済み|完全に(準拠|適合)|法令に(完全に)?適合/,
    );
    // Web and iOS are kept apart: AdMob is named only for the iOS app.
    for (const paragraph of text.split("。").filter((sentence) => sentence.includes("AdMob"))) {
      expect(paragraph).not.toMatch(/Webサイトでは.*表示/);
    }
  });

  it("links to the contact address and the support page", () => {
    expect(html).toContain('href="mailto:keldin.tol@gmail.com"');
    expect(html).toContain('href="/support"');
    expect(html).toContain('href="/privacy"'); // the footer
  });

  it("shows the approved enactment date once, after the last section", () => {
    expect(html).toContain("<p class=\"text-sm text-foreground/80\">制定日：2026年12月21日</p>");
    expect(text.match(/制定日/g)).toHaveLength(1);
    expect(text.match(/\d{4}年\d{1,2}月\d{1,2}日/g)).toEqual(["2026年12月21日"]);
    expect(text).not.toContain("施行日");
    // No revision date until the publication date of this revision is fixed.
    expect(REVISION_DATE).toBeNull();
    expect(text).not.toContain("改定日");
    expect(text.indexOf("制定日：2026年12月21日")).toBeGreaterThan(text.indexOf("12. お問い合わせ窓口"));
  });

  it("has the public page metadata with its canonical path", () => {
    expect(metadata.title).toBe("プライバシーポリシー");
    expect(metadata.alternates).toEqual({ canonical: "/privacy" });
    expect(metadata.openGraph).toMatchObject({ url: "/privacy", title: "プライバシーポリシー | セールカレンダー" });
    expect(metadata.robots).toBeUndefined();
  });

  it("is static: no data access, no request APIs, no client code", async () => {
    const code = await readFile("src/app/privacy/page.tsx", "utf8");
    expect(code).not.toMatch(/["']use client["']|@\/server\/|supabase|connection\(|cookies\(|headers\(|fetch\(/);
  });
});
