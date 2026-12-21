import "server-only";
import { isProductionDeployment } from "@/server/share-url";

// Web-to-App (roadmap ⑤): the files that let the installed Production app
// open this site's sale pages (iOS Universal Links, Android App Links).
//
// - Only /sales/* is associated (the app has the same sale screen path).
// - Only the Production deployment serves them (isProductionDeployment():
//   Vercel Production with the Production Supabase project). Sale ids exist
//   only in their own database, so Preview and local never associate.
// - The app ids, the Apple Team ID and the Android signing certificate are
//   not approved yet, so WEB_TO_APP_ASSOCIATION is empty and both files
//   answer 404. They are set here, in code review, once approved; never
//   guessed, never read from a request, never a Preview id.
// - A 404 is never cached (no-store), so turning this on later is not held
//   back by a stored "not found"; a served file may be cached for an hour.

export const WEB_TO_APP_SALE_PATHS = "/sales/*";

export type AppleAssociation = {
  // The 10-character Apple Team ID of the Production app's signing team.
  teamId: string;
  // The Production app's bundle identifier.
  bundleId: string;
};

export type AndroidAssociation = {
  // The Production app's application id.
  packageName: string;
  // SHA-256 fingerprints of the Production app's signing certificate(s).
  sha256CertFingerprints: readonly string[];
};

export type WebToAppAssociation = {
  apple: AppleAssociation | null;
  android: AndroidAssociation | null;
};

// Not approved yet: nothing is associated.
export const WEB_TO_APP_ASSOCIATION: WebToAppAssociation = Object.freeze({ apple: null, android: null });

const TEAM_ID = /^[A-Z0-9]{10}$/;
const APP_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SHA256_FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

// A Preview (or other non-Production) app id is never associated with the
// Production site.
function isProductionAppId(id: string): boolean {
  return APP_ID.test(id) && !/\.preview$/i.test(id);
}

export type AppleAppSiteAssociation = {
  applinks: { details: { appIDs: string[]; components: { "/": string }[] }[] };
};

// The apple-app-site-association document, or null (serve 404).
export function appleAppSiteAssociation(
  association: WebToAppAssociation = WEB_TO_APP_ASSOCIATION,
  production: boolean = isProductionDeployment(),
): AppleAppSiteAssociation | null {
  const apple = association.apple;
  if (!production || apple === null) return null;
  if (!TEAM_ID.test(apple.teamId) || !isProductionAppId(apple.bundleId)) return null;
  return {
    applinks: {
      details: [{ appIDs: [`${apple.teamId}.${apple.bundleId}`], components: [{ "/": WEB_TO_APP_SALE_PATHS }] }],
    },
  };
}

export type AssetLinks = {
  relation: string[];
  target: { namespace: "android_app"; package_name: string; sha256_cert_fingerprints: string[] };
}[];

// The assetlinks.json document, or null (serve 404). Which paths open the
// app is set by the app's own filter (/sales/ only).
export function assetLinks(
  association: WebToAppAssociation = WEB_TO_APP_ASSOCIATION,
  production: boolean = isProductionDeployment(),
): AssetLinks | null {
  const android = association.android;
  if (!production || android === null) return null;
  const fingerprints = [...android.sha256CertFingerprints];
  if (!isProductionAppId(android.packageName)) return null;
  if (fingerprints.length === 0 || !fingerprints.every((f) => SHA256_FINGERPRINT.test(f))) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: android.packageName, sha256_cert_fingerprints: fingerprints },
    },
  ];
}

// Responses: JSON either way; a file for an hour, a 404 never stored.
export function associationResponse(body: object | null): Response {
  if (body === null) {
    return Response.json({ error: "not_found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(body, { status: 200, headers: { "Cache-Control": "public, max-age=3600" } });
}
