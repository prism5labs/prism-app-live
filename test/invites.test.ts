// Invites, referrals, and referral credit tests (Stage 3, Nov 30, 2026).
//
// DATA_DIR points at a throwaway tmpdir BEFORE any server module is
// imported, so these tests never touch the real app database. Covers:
// referral code shape and stability, invite recording, attribution by
// email and by code (never to oneself, recorded once), attribution at
// Google sign-in via linkGoogleIdentity, attribution surviving an
// account migration, and the $10 credit issuing exactly once per
// referred account.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-invites-test-"));
process.env.DATA_DIR = dataDir;

const dbMod = await import("../src/server/db");
const {
  ensureReferralCode,
  recordInvite,
  listInvites,
  applyReferralAttribution,
  getAttribution,
  listReferrals,
  issueReferralCredit,
  referralCreditBalanceCents,
  addFact,
  listFacts,
} = dbMod;
const { linkGoogleIdentity } = await import("../src/server/auth");

const INVITER = "testacct-inviter1";
const BY_EMAIL = "testacct-invitee1";
const BY_CODE = "testacct-invitee2";

describe("referral codes and invites", () => {
  test("code shape is PRISM- + 8 hex, and stable per account", () => {
    const code = ensureReferralCode(INVITER);
    expect(code).toMatch(/^PRISM-[0-9A-F]{8}$/);
    expect(ensureReferralCode(INVITER)).toBe(code);
    expect(ensureReferralCode(BY_EMAIL)).not.toBe(code);
  });

  test("an invite records against the inviter's code", () => {
    const invite = recordInvite(INVITER, "Friend@Example.com", "Friend");
    expect(invite.inviteeEmail).toBe("friend@example.com");
    expect(invite.code).toBe(ensureReferralCode(INVITER));
    const invites = listInvites(INVITER);
    expect(invites.length).toBe(1);
    expect(invites[0].inviteeName).toBe("Friend");
  });
});

describe("attribution", () => {
  test("by email, once — the first attribution stands", () => {
    const att = applyReferralAttribution(BY_EMAIL, "friend@example.com");
    expect(att?.inviterAccountId).toBe(INVITER);
    const again = applyReferralAttribution(BY_EMAIL, "friend@example.com", "PRISM-DEADBEEF");
    expect(again?.inviterAccountId).toBe(INVITER);
    expect(again?.createdAt).toBe(att?.createdAt);
  });

  test("by claimed code when no email matches", () => {
    const att = applyReferralAttribution(BY_CODE, null, ensureReferralCode(INVITER));
    expect(att?.inviterAccountId).toBe(INVITER);
    expect(att?.code).toBe(ensureReferralCode(INVITER));
  });

  test("never to oneself, by code or by one's own invite email", () => {
    expect(applyReferralAttribution(INVITER, null, ensureReferralCode(INVITER))).toBeNull();
    const SELF = "testacct-selfinv1";
    recordInvite(SELF, "selfinv@example.com", null);
    expect(applyReferralAttribution(SELF, "selfinv@example.com")).toBeNull();
    expect(getAttribution(INVITER)).toBeNull();
    expect(getAttribution(SELF)).toBeNull();
  });

  test("no invite and no code means no attribution", () => {
    expect(applyReferralAttribution("testacct-stranger", "nobody@example.com")).toBeNull();
    expect(applyReferralAttribution("testacct-stranger", null, "PRISM-00000000")).toBeNull();
  });

  test("at Google sign-in, by the identity's email", () => {
    recordInvite(INVITER, "second@example.com", null);
    const linked = linkGoogleIdentity(
      "testacct-invitee3",
      { sub: "sub-invitee3", email: "second@example.com", name: "Second" },
      null,
    );
    expect(linked.isNew).toBe(true);
    expect(getAttribution("testacct-invitee3")?.inviterAccountId).toBe(INVITER);
  });

  test("attribution and facts survive migration into a Google account", () => {
    // H is an existing Google-linked account. G is a device account
    // that was invited by INVITER and has a fact of its own. When G
    // signs in as H's identity, G's data migrates into H — including
    // who invited G.
    const H = "testacct-google9";
    linkGoogleIdentity(H, { sub: "sub-h", email: "h@example.com", name: "H" }, null);
    const G = "testacct-device9";
    recordInvite(INVITER, "g@example.com", null);
    applyReferralAttribution(G, "g@example.com");
    addFact(G, "G's own fact", "chat");
    const codeG = ensureReferralCode(G);
    const linked = linkGoogleIdentity(
      G,
      { sub: "sub-h", email: "h@example.com", name: "H" },
      null,
    );
    expect(linked.accountId).toBe(H);
    expect(getAttribution(H)?.inviterAccountId).toBe(INVITER);
    expect(getAttribution(G)).toBeNull();
    expect(listFacts(H).some((f) => f.text === "G's own fact")).toBe(true);
    // H had no referral code of its own, so G's code moved across.
    expect(ensureReferralCode(H)).toBe(codeG);
  });
});

describe("referral credit", () => {
  test("$10 issues exactly once per referred account; the balance sums", () => {
    expect(issueReferralCredit(INVITER, BY_EMAIL, 1000)).toBe(true);
    expect(issueReferralCredit(INVITER, BY_EMAIL, 1000)).toBe(false);
    expect(referralCreditBalanceCents(INVITER)).toBe(1000);
    expect(issueReferralCredit(INVITER, BY_CODE, 1000)).toBe(true);
    expect(referralCreditBalanceCents(INVITER)).toBe(2000);
    expect(issueReferralCredit(INVITER, INVITER, 1000)).toBe(false);
    const referrals = listReferrals(INVITER);
    const byEmail = referrals.find((r) => r.inviteeAccountId === BY_EMAIL);
    const byCode = referrals.find((r) => r.inviteeAccountId === BY_CODE);
    expect(byEmail?.credited).toBe(true);
    expect(byCode?.credited).toBe(true);
  });
});
