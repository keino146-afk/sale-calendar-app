import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class RedirectSentinel extends Error {
    constructor(public readonly url: string) {
      super(`NEXT_REDIRECT ${url}`);
    }
  }
  return {
    isSameOriginRequest: vi.fn(),
    requireAdmin: vi.fn(),
    getSaleAffiliateLink: vi.fn(),
    saveSaleAffiliateLink: vi.fn(),
    approveSaleAffiliateLink: vi.fn(),
    enableSaleAffiliateLink: vi.fn(),
    disableSaleAffiliateLink: vi.fn(),
    revokeSaleAffiliateLink: vi.fn(),
    redirect: vi.fn((url: string) => {
      throw new RedirectSentinel(url);
    }),
    REDIRECT: RedirectSentinel,
  };
});

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/auth/admin-auth", () => ({ isSameOriginRequest: mocks.isSameOriginRequest }));
vi.mock("@/server/auth/admin-session", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@/server/data/admin-affiliate", async (importOriginal) => ({
  isAffiliateLinkId: (await importOriginal<typeof import("@/server/data/admin-affiliate")>()).isAffiliateLinkId,
  getSaleAffiliateLink: mocks.getSaleAffiliateLink,
  saveSaleAffiliateLink: mocks.saveSaleAffiliateLink,
  approveSaleAffiliateLink: mocks.approveSaleAffiliateLink,
  enableSaleAffiliateLink: mocks.enableSaleAffiliateLink,
  disableSaleAffiliateLink: mocks.disableSaleAffiliateLink,
  revokeSaleAffiliateLink: mocks.revokeSaleAffiliateLink,
}));

const actions = await import("./actions");

const CLIENT = { fake: "admin client" };
const SALE_ID = "22222222-2222-4222-8222-222222222222";
const LINK_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_LINK_ID = "55555555-5555-4555-8555-555555555555";
const UPDATED_AT = "2026-12-25T03:04:05.123456+00:00";
// Synthetic; the marker proves the URL never reaches a redirect.
const URL_ISSUED = "https://aff.example.test/hgc/0a1b/?pc=https%3A%2F%2Fwww.example.test%2F&m=SECRET_QUERY_1";
const URL_NEW = "https://aff.example.test/hgc/new/?m=SECRET_QUERY_2";
const RPC_FNS = [
  mocks.saveSaleAffiliateLink,
  mocks.approveSaleAffiliateLink,
  mocks.enableSaleAffiliateLink,
  mocks.disableSaleAffiliateLink,
  mocks.revokeSaleAffiliateLink,
];

function link(overrides: Record<string, unknown> = {}) {
  return {
    id: LINK_ID,
    provider: "rakuten",
    url: URL_ISSUED,
    approvalStatus: "pending",
    isEnabled: false,
    approvedAt: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function redirectUrl(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof mocks.REDIRECT) return error.url;
    throw error;
  }
  throw new Error("expected a redirect");
}

const PAGE = `/admin/sales/${SALE_ID}/affiliate`;

beforeEach(() => {
  mocks.isSameOriginRequest.mockResolvedValue(true);
  mocks.requireAdmin.mockResolvedValue(CLIENT);
  mocks.getSaleAffiliateLink.mockResolvedValue(link());
  for (const fn of RPC_FNS) fn.mockResolvedValue({ ok: true });
});

afterEach(() => {
  // No redirect of any test may carry the affiliate URL or its host.
  const urls = mocks.redirect.mock.calls.map(([url]) => String(url)).join(" ");
  expect(urls).not.toMatch(/SECRET_QUERY|aff\.example\.test/);
  for (const mock of [mocks.isSameOriginRequest, mocks.requireAdmin, mocks.getSaleAffiliateLink, ...RPC_FNS]) mock.mockReset();
  mocks.redirect.mockClear();
});

function noRpc() {
  for (const fn of RPC_FNS) expect(fn).not.toHaveBeenCalled();
}

const ALL = [
  ["save", () => actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: URL_ISSUED }))],
  ["approve", () => actions.approveAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))],
  ["enable", () => actions.enableAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" }))],
  ["disable", () => actions.disableAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID }))],
  ["revoke", () => actions.revokeAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID }))],
] as const;

describe("every sale affiliate action", () => {
  it.each(ALL)("%s: refuses a cross-site request before the admin check", async (_label, run) => {
    mocks.isSameOriginRequest.mockResolvedValue(false);
    expect(await redirectUrl(run())).toBe("/admin");
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
    noRpc();
  });

  it.each(ALL)("%s: stops when the admin check redirects (not an admin)", async (_label, run) => {
    mocks.requireAdmin.mockImplementation(() => {
      throw new mocks.REDIRECT("/admin/login?error=1");
    });
    expect(await redirectUrl(run())).toBe("/admin/login?error=1");
    noRpc();
  });

  it.each([
    ["save", actions.saveAffiliateLinkAction],
    ["approve", actions.approveAffiliateLinkAction],
    ["enable", actions.enableAffiliateLinkAction],
    ["disable", actions.disableAffiliateLinkAction],
    ["revoke", actions.revokeAffiliateLinkAction],
  ] as const)("%s: refuses a malformed sale id", async (_label, action) => {
    expect(await redirectUrl(action(form({ saleId: "../x", linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on", affiliateUrl: URL_ISSUED })))).toBe("/admin");
    noRpc();
  });
});

describe("saveAffiliateLinkAction", () => {
  it("registers a first link with the URL exactly as submitted and a null version", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(null);
    const url = await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: URL_ISSUED })));
    expect(url).toBe(`${PAGE}?done=saved`);
    expect(mocks.saveSaleAffiliateLink).toHaveBeenCalledWith(CLIENT, SALE_ID, URL_ISSUED, null);
  });

  it.each([
    [` ${URL_ISSUED}`, "url_whitespace"],
    [`${URL_ISSUED}\n`, "url_whitespace"],
    ["http://aff.example.test/x", "url_invalid"],
    ["https://aff.example.test:8443/x", "url_invalid"],
    ["", "url_missing"],
  ])("refuses %j without trimming or calling the RPC", async (value, error) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(null);
    const url = await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: value })));
    expect(url).toBe(`${PAGE}?error=${error}`);
    noRpc();
  });

  it("refuses a 'new link' form when a link already exists (stale)", async () => {
    const url = await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: URL_NEW })));
    expect(url).toBe(`${PAGE}?error=stale`);
    noRpc();
  });

  it("refuses a change from an older version of the page", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ updatedAt: "2026-12-25T09:09:09.999999+00:00" }));
    const url = await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_NEW })));
    expect(url).toBe(`${PAGE}?error=stale`);
    noRpc();
  });

  it("requires the confirmation to change an approved link (checked against the current state)", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: UPDATED_AT }));
    const refused = await redirectUrl(
      actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_NEW })),
    );
    expect(refused).toBe(`${PAGE}?error=confirm_required`);
    noRpc();

    const saved = await redirectUrl(
      actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_NEW, confirmed: "on" })),
    );
    expect(saved).toBe(`${PAGE}?done=saved`);
    expect(mocks.saveSaleAffiliateLink).toHaveBeenCalledWith(CLIENT, SALE_ID, URL_NEW, UPDATED_AT);
  });

  it("changes a pending link with its version and no confirmation", async () => {
    await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_NEW })));
    expect(mocks.saveSaleAffiliateLink).toHaveBeenCalledWith(CLIENT, SALE_ID, URL_NEW, UPDATED_AT);
  });

  it("refuses when the current link cannot be read, and on a malformed version", async () => {
    mocks.getSaleAffiliateLink.mockRejectedValue(new Error("down"));
    expect(await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: URL_ISSUED })))).toBe(
      `${PAGE}?error=failed`,
    );
    expect(await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "yesterday", affiliateUrl: URL_ISSUED })))).toBe(
      `${PAGE}?error=invalid_request`,
    );
    noRpc();
  });

  it.each(["stale", "host_not_allowed", "url_invalid", "failed"])("reports the RPC failure %s, never success", async (reason) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(null);
    mocks.saveSaleAffiliateLink.mockResolvedValue({ ok: false, reason });
    const url = await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: "", affiliateUrl: URL_ISSUED })));
    expect(url).toBe(`${PAGE}?error=${reason}`);
    expect(url).not.toContain("done=");
  });
});

describe("approve and enable", () => {
  it.each([
    ["approve", actions.approveAffiliateLinkAction, mocks.approveSaleAffiliateLink, "approved"],
    ["enable", actions.enableAffiliateLinkAction, mocks.enableSaleAffiliateLink, "enabled"],
  ] as const)("%s: calls the RPC with the shown link and version", async (_label, action, rpc, done) => {
    if (_label === "enable") mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", approvedAt: UPDATED_AT }));
    const url = await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })));
    expect(url).toBe(`${PAGE}?done=${done}`);
    expect(rpc).toHaveBeenCalledWith(CLIENT, LINK_ID, UPDATED_AT);
  });

  it.each([
    ["approve", actions.approveAffiliateLinkAction],
    ["enable", actions.enableAffiliateLinkAction],
  ] as const)("%s: refuses without the confirmation, a foreign link, a stale version or an unreadable state", async (_label, action) => {
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT })))).toBe(`${PAGE}?error=confirm_required`);
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: OTHER_LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      `${PAGE}?error=not_found`,
    );
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: "2026-12-24T00:00:00+00:00", confirmed: "on" })))).toBe(
      `${PAGE}?error=stale`,
    );
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: "x", expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      `${PAGE}?error=invalid_request`,
    );
    mocks.getSaleAffiliateLink.mockResolvedValue(null);
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      `${PAGE}?error=not_found`,
    );
    mocks.getSaleAffiliateLink.mockRejectedValue(new Error("down"));
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })))).toBe(
      `${PAGE}?error=failed`,
    );
    noRpc();
  });

  it("reports the database refusal of an unapproved link (never success)", async () => {
    mocks.enableSaleAffiliateLink.mockResolvedValue({ ok: false, reason: "not_approved" });
    const url = await redirectUrl(
      actions.enableAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID, expectedUpdatedAt: UPDATED_AT, confirmed: "on" })),
    );
    expect(url).toBe(`${PAGE}?error=not_approved`);
  });
});

describe("disable and revoke (stopping)", () => {
  const STOPS = [
    ["disable", actions.disableAffiliateLinkAction, mocks.disableSaleAffiliateLink, "disabled"],
    ["revoke", actions.revokeAffiliateLinkAction, mocks.revokeSaleAffiliateLink, "revoked"],
  ] as const;

  it.each(STOPS)("%s: acts on this sale's current link without confirmation or version", async (_label, action, rpc, done) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: UPDATED_AT }));
    const url = await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID })));
    expect(url).toBe(`${PAGE}?done=${done}`);
    expect(mocks.getSaleAffiliateLink).toHaveBeenCalledWith(CLIENT, SALE_ID);
    expect(rpc).toHaveBeenCalledWith(CLIENT, LINK_ID);
  });

  it.each(STOPS)("%s: refuses another sale's link id without calling the RPC", async (_label, action) => {
    const url = await redirectUrl(action(form({ saleId: SALE_ID, linkId: OTHER_LINK_ID })));
    expect(url).toBe(`${PAGE}?error=not_found`);
    expect(url).not.toContain("done=");
    noRpc();
  });

  it.each(STOPS)("%s: refuses when the sale has no link", async (_label, action) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(null);
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID })))).toBe(`${PAGE}?error=not_found`);
    noRpc();
  });

  it.each(STOPS)("%s: refuses when the current link cannot be read (pointing to the master stop)", async (_label, action) => {
    mocks.getSaleAffiliateLink.mockRejectedValue(new Error(`relation does not exist ${URL_ISSUED}`));
    const url = await redirectUrl(action(form({ saleId: SALE_ID, linkId: LINK_ID })));
    expect(url).toBe(`${PAGE}?error=stop_check_failed`);
    expect(url).not.toMatch(/done=|relation/);
    noRpc();
  });

  it.each(STOPS)("%s: refuses a malformed link id before reading", async (_label, action) => {
    expect(await redirectUrl(action(form({ saleId: SALE_ID, linkId: "x" })))).toBe(`${PAGE}?error=invalid_request`);
    expect(mocks.getSaleAffiliateLink).not.toHaveBeenCalled();
    noRpc();
  });

  it("reports an RPC failure as an error, never success", async () => {
    mocks.revokeSaleAffiliateLink.mockResolvedValue({ ok: false, reason: "failed" });
    expect(await redirectUrl(actions.revokeAffiliateLinkAction(form({ saleId: SALE_ID, linkId: LINK_ID })))).toBe(`${PAGE}?error=failed`);
  });
});

describe("saving the URL that is already stored", () => {
  it.each([
    ["approved and stopped", { approvalStatus: "approved", isEnabled: false, approvedAt: UPDATED_AT }],
    ["approved and enabled", { approvalStatus: "approved", isEnabled: true, approvedAt: UPDATED_AT }],
    ["pending", {}],
  ])("%s: changes nothing and reports 'unchanged' without calling the RPC", async (_label, state) => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link(state));
    const url = await redirectUrl(
      actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_ISSUED })),
    );
    expect(url).toBe(`${PAGE}?done=unchanged`);
    noRpc();
  });

  it("is still refused as stale from an older page version", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, updatedAt: "2026-12-25T09:09:09.999999+00:00" }));
    const url = await redirectUrl(
      actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: URL_ISSUED })),
    );
    expect(url).toBe(`${PAGE}?error=stale`);
    noRpc();
  });

  it("compares exactly: a URL differing only in case or encoding is a change", async () => {
    mocks.getSaleAffiliateLink.mockResolvedValue(link({ approvalStatus: "approved", isEnabled: true, approvedAt: UPDATED_AT }));
    const variant = URL_ISSUED.replace("%3A", "%3a");
    expect(await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: variant })))).toBe(
      `${PAGE}?error=confirm_required`,
    );
    noRpc();
    expect(
      await redirectUrl(actions.saveAffiliateLinkAction(form({ saleId: SALE_ID, expectedUpdatedAt: UPDATED_AT, affiliateUrl: variant, confirmed: "on" }))),
    ).toBe(`${PAGE}?done=saved`);
    expect(mocks.saveSaleAffiliateLink).toHaveBeenCalledWith(CLIENT, SALE_ID, variant, UPDATED_AT);
  });
});
