import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PrivacyPolicyPage, { metadata } from "./page";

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
    expect(text).toContain("広告目的や利用者個人の行動分析には利用せず、運営者が独自に長期間保存することはありません。");
    expect(text).toContain("サービス提供者によるログの保存期間は、各サービスの契約プラン、設定および方針に従います。");
    expect(text).toContain("リモートプッシュ通知のためのプッシュ通知トークンを取得・送信する機能はありません。");
    expect(text).toContain("お問い合わせメールは対応完了後3か月を目安に削除します。");
    expect(text).toContain("利用者の情報を販売することはありません。");
    // Ads, tracking and analytics appear only as things that are not used.
    expect(text).toContain(
      "広告表示、広告目的のトラッキング、利用者の行動を分析するためのアクセス解析ツールは導入していません。",
    );
    // No fixed retention days and no blanket "no data collected" claim.
    expect(text).not.toMatch(/\d+日間|一切収集しません|収集しません/);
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
