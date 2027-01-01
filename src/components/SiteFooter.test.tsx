import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "./SiteFooter";

describe("SiteFooter", () => {
  it("shows the approved disclaimer and operator label", () => {
    const html = renderToStaticMarkup(<SiteFooter />);

    expect(html).toMatch(/^<footer/);
    expect(html).toContain("掲載情報は確認時点のものです。");
    expect(html).toContain("セールの開催期間・内容は変更される場合があります。");
    expect(html).toContain("最新情報は各公式サイトをご確認ください。");
    expect(html).toContain("運営：セールカレンダー運営");
  });

  it("links to the privacy policy and support pages, and to nothing else", () => {
    const html = renderToStaticMarkup(<SiteFooter />);
    const links = [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => ({
      href,
      label,
    }));
    expect(links).toEqual([
      { href: "/privacy", label: "プライバシーポリシー" },
      { href: "/support", label: "サポート" },
    ]);
    expect(html.match(/<a /g)).toHaveLength(2);
  });

  it("contains no contact address, external link or data access", async () => {
    const html = renderToStaticMarkup(<SiteFooter />);
    expect(html).not.toMatch(/@|mailto:|https?:|株式会社/);
    const code = await readFile("src/components/SiteFooter.tsx", "utf8");
    expect(code).not.toMatch(/["']use client["']/);
    // next/link is the only import.
    expect(code.match(/^import .*$/gm)).toEqual(['import Link from "next/link";']);
  });
});
