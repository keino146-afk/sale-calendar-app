import { readFile, readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { config as proxyConfig } from "@/proxy";
import robots from "./robots";

// public/app-ads.txt: the AdMob seller line, served as a static file at the
// root of the developer website (https://sale-calendar-app.vercel.app/app-ads.txt).
// The exact line was taken from the AdMob console by the operator.

describe("app-ads.txt", () => {
  it("is exactly the approved AdMob line, UTF-8 without BOM, with one trailing newline", async () => {
    const bytes = await readFile("public/app-ads.txt");
    expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString("utf8")).toBe("google.com, pub-9339742181571750, DIRECT, f08c47fec0942fa0\n");
  });

  it("is served from the site root: no route or page under src/app shadows it", async () => {
    const entries = await readdir("src/app");
    expect(entries.filter((name) => name.startsWith("app-ads"))).toEqual(["app-ads.test.ts"]);
  });

  it("is not blocked by robots.txt or run through the admin proxy", () => {
    const rules = robots().rules;
    expect(rules).toEqual({ userAgent: "*", allow: "/", disallow: "/admin" });
    expect(proxyConfig.matcher).toEqual(["/admin", "/admin/:path*"]);
  });
});
