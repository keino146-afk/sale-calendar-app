import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SupportPage, { metadata } from "./page";

// Fixed text only: rendered without any mock, because the page reads nothing.

const html = renderToStaticMarkup(<SupportPage />);
const text = html.replace(/<[^>]+>/g, "");

describe("support page", () => {
  it("shows the title, the accepted topics and the FAQ", () => {
    expect(text).toContain("サポート・お問い合わせ");
    expect(text).toContain("セールカレンダーをご利用いただきありがとうございます。");
    for (const topic of ["アプリやWebサイトの不具合", "セール情報やリンク先の誤り", "ご意見、ご要望"]) {
      expect(html).toContain(`<li>${topic}</li>`);
    }
    expect(text).toContain("Q. お気に入りや通知設定はどこに保存されますか？");
    expect(text).toContain("専用の機種変更時の引き継ぎ機能はありません。");
    expect(text).toContain("Q. 通知が届きません。");
    expect(text).toContain("Q. セール情報が実際と異なっています。");
    expect(text).toContain("パスワードや決済情報などの機密情報は送信しないでください。");
    expect(text).toContain("運営：セールカレンダー運営"); // the footer
  });

  it("offers the approved address as a mailto link, and no form", () => {
    expect(html).toContain('<a href="mailto:keldin.tol@gmail.com" class="font-semibold text-blue-600 underline">keldin.tol@gmail.com</a>');
    expect(html.match(/mailto:/g)).toHaveLength(1);
    expect(html).not.toMatch(/<form|<input|<textarea/);
  });

  it("links to the privacy policy", () => {
    expect(html.match(/href="\/privacy"/g)?.length).toBeGreaterThanOrEqual(2); // page and footer
  });

  it("has the public page metadata with its canonical path", () => {
    expect(metadata.title).toBe("サポート・お問い合わせ");
    expect(metadata.alternates).toEqual({ canonical: "/support" });
    expect(metadata.openGraph).toMatchObject({ url: "/support", title: "サポート・お問い合わせ | セールカレンダー" });
  });

  it("is static: no data access, no request APIs, no client code", async () => {
    const code = await readFile("src/app/support/page.tsx", "utf8");
    expect(code).not.toMatch(/["']use client["']|@\/server\/|supabase|connection\(|cookies\(|headers\(|fetch\(/);
  });
});
