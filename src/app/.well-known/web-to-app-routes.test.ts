import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GET /.well-known/apple-app-site-association and /.well-known/assetlinks.json
// (roadmap ⑤), called as Next.js calls them. Environment values are stubbed;
// nothing is deployed and no Supabase project is contacted.

const { connection } = vi.hoisted(() => ({ connection: vi.fn() }));
vi.mock("next/server", () => ({ connection }));

const aasa = await import("./apple-app-site-association/route");
const assetlinks = await import("./assetlinks.json/route");
const PRODUCTION_URL = "https://yrgwaopxuaqhnutivuni.supabase.co";

function stub(vercelEnv: string | undefined) {
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("SUPABASE_URL", PRODUCTION_URL);
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_FAKE0000test0000value");
}

beforeEach(() => {
  connection.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  connection.mockReset();
});

describe.each([
  ["apple-app-site-association", aasa],
  ["assetlinks.json", assetlinks],
])("GET /.well-known/%s", (_name, route) => {
  it.each([["production"], ["preview"], ["development"], [undefined]])(
    "%s: a JSON 404, never stored (nothing is approved yet)",
    async (vercelEnv) => {
      stub(vercelEnv);
      const response = await route.GET();
      expect(response.status).toBe(404);
      expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    },
  );

  it("is decided per request (connection() first), never at build time", async () => {
    stub("production");
    await route.GET();
    expect(connection).toHaveBeenCalledTimes(1);
  });

  it("exposes GET only", () => {
    expect(Object.keys(route)).toEqual(["GET"]);
  });
});

describe("the rest of the site is unchanged", () => {
  it("adds no static association file (the routes decide)", () => {
    expect(existsSync(new URL("../../../public/.well-known", import.meta.url))).toBe(false);
  });

  it("the sale page and its Production share URL stay as they were", () => {
    const shareUrl = readFileSync(new URL("../../server/share-url.ts", import.meta.url), "utf8");
    expect(shareUrl).toContain('return siteUrl(`/sales/${saleId.toLowerCase()}`);');
    const site = readFileSync(new URL("../../lib/site.ts", import.meta.url), "utf8");
    expect(site).toContain('export const SITE_URL = "https://sale-calendar-app.vercel.app";');
  });
});
