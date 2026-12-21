import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCTION_SUPABASE_PROJECT_REF } from "./share-url";
import {
  appleAppSiteAssociation,
  assetLinks,
  associationResponse,
  WEB_TO_APP_ASSOCIATION,
  WEB_TO_APP_SALE_PATHS,
  type WebToAppAssociation,
} from "./web-to-app";

// Web-to-App association documents (roadmap ⑤). The association values
// below are test-only and made up; the real WEB_TO_APP_ASSOCIATION stays
// empty until the Production app is approved. Environment values are
// stubbed; no deployment or Supabase project is contacted.

const TEST_TEAM = "TESTTEAM01";
const TEST_APP_ID = "test.only.salecalendar";
const TEST_SHA = Array.from({ length: 32 }, () => "AB").join(":");
const TEST_ASSOCIATION: WebToAppAssociation = {
  apple: { teamId: TEST_TEAM, bundleId: TEST_APP_ID },
  android: { packageName: TEST_APP_ID, sha256CertFingerprints: [TEST_SHA] },
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the real association: nothing approved yet", () => {
  it("is empty", () => {
    expect(WEB_TO_APP_ASSOCIATION).toEqual({ apple: null, android: null });
  });

  it("serves neither file, even on Production", () => {
    expect(appleAppSiteAssociation(WEB_TO_APP_ASSOCIATION, true)).toBeNull();
    expect(assetLinks(WEB_TO_APP_ASSOCIATION, true)).toBeNull();
  });

  it("contains no test value in the source", () => {
    const source = readFileSync(new URL("./web-to-app.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/TESTTEAM|test\.only|com\.keino146|AB:AB/);
  });

  it("decides with the real Production check by default (a Preview deployment: no file)", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("SUPABASE_URL", `https://${PRODUCTION_SUPABASE_PROJECT_REF}.supabase.co`);
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_FAKE0000test0000value");
    expect(appleAppSiteAssociation(TEST_ASSOCIATION)).toBeNull();
    expect(assetLinks(TEST_ASSOCIATION)).toBeNull();
  });

  it("serves with test values only on a stubbed Production deployment", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SUPABASE_URL", `https://${PRODUCTION_SUPABASE_PROJECT_REF}.supabase.co`);
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_FAKE0000test0000value");
    expect(appleAppSiteAssociation(TEST_ASSOCIATION)).not.toBeNull();
    expect(assetLinks(TEST_ASSOCIATION)).not.toBeNull();
  });
});

describe("apple-app-site-association", () => {
  it("names the Team ID and bundle id, for /sales/* only", () => {
    expect(appleAppSiteAssociation(TEST_ASSOCIATION, true)).toEqual({
      applinks: { details: [{ appIDs: [`${TEST_TEAM}.${TEST_APP_ID}`], components: [{ "/": "/sales/*" }] }] },
    });
    expect(WEB_TO_APP_SALE_PATHS).toBe("/sales/*");
  });

  it("has no Handoff, web credentials or other paths", () => {
    const document = appleAppSiteAssociation(TEST_ASSOCIATION, true)!;
    expect(Object.keys(document)).toEqual(["applinks"]);
    expect(document.applinks.details).toHaveLength(1);
    expect(document.applinks.details[0].components).toEqual([{ "/": "/sales/*" }]);
    expect(JSON.stringify(document)).not.toMatch(/activitycontinuation|webcredentials|appclips|exclude/);
  });

  it("is not served off Production", () => {
    expect(appleAppSiteAssociation(TEST_ASSOCIATION, false)).toBeNull();
  });

  it.each([
    ["no Apple values", { ...TEST_ASSOCIATION, apple: null }],
    ["a short Team ID", { ...TEST_ASSOCIATION, apple: { teamId: "ABC", bundleId: TEST_APP_ID } }],
    ["a lower-case Team ID", { ...TEST_ASSOCIATION, apple: { teamId: "testteam01", bundleId: TEST_APP_ID } }],
    ["an empty bundle id", { ...TEST_ASSOCIATION, apple: { teamId: TEST_TEAM, bundleId: "" } }],
    ["a Preview bundle id", { ...TEST_ASSOCIATION, apple: { teamId: TEST_TEAM, bundleId: "com.example.app.preview" } }],
  ])("is not served with %s", (_label, association) => {
    expect(appleAppSiteAssociation(association as WebToAppAssociation, true)).toBeNull();
  });
});

describe("assetlinks.json", () => {
  it("names the package and signing certificate with the App Links relation", () => {
    expect(assetLinks(TEST_ASSOCIATION, true)).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: TEST_APP_ID, sha256_cert_fingerprints: [TEST_SHA] },
      },
    ]);
  });

  it("is not served off Production", () => {
    expect(assetLinks(TEST_ASSOCIATION, false)).toBeNull();
  });

  it.each([
    ["no Android values", { ...TEST_ASSOCIATION, android: null }],
    ["no fingerprint", { ...TEST_ASSOCIATION, android: { packageName: TEST_APP_ID, sha256CertFingerprints: [] } }],
    [
      "a malformed fingerprint",
      { ...TEST_ASSOCIATION, android: { packageName: TEST_APP_ID, sha256CertFingerprints: ["ab:cd"] } },
    ],
    [
      "a Preview package",
      { ...TEST_ASSOCIATION, android: { packageName: "com.example.app.preview", sha256CertFingerprints: [TEST_SHA] } },
    ],
  ])("is not served with %s", (_label, association) => {
    expect(assetLinks(association as WebToAppAssociation, true)).toBeNull();
  });
});

describe("responses", () => {
  it("a file: JSON, cached for an hour", async () => {
    const response = associationResponse({ a: 1 });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await response.json()).toEqual({ a: 1 });
  });

  it("not served: a JSON 404 that is never stored", async () => {
    const response = associationResponse(null);
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Location")).toBeNull();
  });
});
