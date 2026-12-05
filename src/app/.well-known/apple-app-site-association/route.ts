import { connection } from "next/server";
import { appleAppSiteAssociation, associationResponse } from "@/server/web-to-app";

// GET /.well-known/apple-app-site-association (iOS Universal Links, roadmap ⑤).
// Decided per request (never prerendered at build time): 404 until the
// Production app is approved and only on the Production deployment.
export async function GET(): Promise<Response> {
  await connection();
  return associationResponse(appleAppSiteAssociation());
}
