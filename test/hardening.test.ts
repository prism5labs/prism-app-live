// Trust-hardening tests (Stage 3, Nov 30, 2026): the chat rate-limit
// ceiling, the daily database backup, Download-my-data's free-code
// withholding, and Delete-my-account.
//
// DATA_DIR points at a throwaway tmpdir BEFORE any server module is
// imported, and the chat limits are set small so the ceiling is
// reachable in a handful of calls. globalThis.fetch is mocked: the
// account deletion revokes a (fake) Google refresh token, and no test
// here may make a real network call.

import { mkdtempSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-hardening-test-"));
process.env.DATA_DIR = dataDir;
process.env.CHAT_HOURLY_LIMIT = "3";
process.env.CHAT_DAILY_LIMIT = "50";
process.env.FREE_CODE = "TEST-FREE-CODE-123";

globalThis.fetch = (async () =>
  new Response("{}", { status: 200, headers: { "content-type": "application/json" } })) as any;

const dbMod = await import("../src/server/db");
const {
  db,
  consumeChatQuota,
  chatUsageCounts,
  bootBackup,
  getOrCreateAccount,
  addFact,
  listFacts,
  recordInvite,
  listInvites,
  applyReferralAttribution,
  getAttribution,
  addImportedMemory,
  importedMemoryForExport,
  createContact,
  listContacts,
} = dbMod;
const authMod = await import("../src/server/auth");
const { linkGoogleIdentity, deleteAccountCompletely, authStatus } = authMod;
const { recordStripePayment } = await import("../src/server/stripe");

const ACC = "testacct-harden01";

describe("chat rate limit", () => {
  test("the hourly ceiling binds at the configured limit; the count stands", () => {
    expect(consumeChatQuota(ACC).limited).toBe(false);
    expect(consumeChatQuota(ACC).limited).toBe(false);
    expect(consumeChatQuota(ACC).limited).toBe(false);
    const fourth = consumeChatQuota(ACC);
    expect(fourth.limited).toBe(true);
    expect(fourth.hourCount).toBe(4);
    expect(chatUsageCounts(ACC)).toEqual({ hourCount: 4, dayCount: 4 });
    // Another account has its own counters.
    expect(chatUsageCounts("testacct-harden02")).toEqual({ hourCount: 0, dayCount: 0 });
  });
});

describe("daily backup", () => {
  test("creates today's copy once, and keeps only the newest three", () => {
    for (const stamp of ["20260101", "20260102", "20260103"]) {
      writeFileSync(join(dataDir, `app.db.bak-${stamp}`), "old");
    }
    const target = bootBackup(new Date());
    expect(target).not.toBeNull();
    expect(existsSync(target!)).toBe(true);
    const backups = readdirSync(dataDir)
      .filter((f) => /^app\.db\.bak-\d{8}$/.test(f))
      .sort();
    expect(backups.length).toBe(3);
    expect(backups).not.toContain("app.db.bak-20260101");
    // Same day again: a no-op returning the same file.
    expect(bootBackup(new Date())).toBe(target);
  });
});

describe("download-my-data withholding", () => {
  test("an import carrying the free code never leaves; a clean one does", () => {
    addImportedMemory(ACC, "file", "Clean notes", "The owner likes tea.");
    addImportedMemory(ACC, "file", "Secret notes", "The code is TEST-FREE-CODE-123, keep it.");
    const rows = importedMemoryForExport(ACC);
    expect(rows.length).toBe(1);
    expect(rows[0].title).toBe("Clean notes");
    expect(JSON.stringify(rows)).not.toContain("TEST-FREE-CODE-123");
  });
});

describe("delete my account", () => {
  test("every trace of the account goes; a neighbour's data is untouched", async () => {
    const KEEP = "testacct-harden03";
    getOrCreateAccount(ACC);
    getOrCreateAccount(KEEP);
    addFact(ACC, "Delete me with the account", "chat");
    addFact(KEEP, "Keep me", "chat");
    recordInvite(ACC, "friend@example.com", null);
    createContact(ACC, "Prism", "Gone Contact", "gone@example.com");
    // ACC was invited by KEEP before it ever signed in: attribution
    // lands at sign-in, and the invitee-side row must die with ACC.
    recordInvite(KEEP, "gone@example.com", null);
    linkGoogleIdentity(
      ACC,
      { sub: "sub-harden", email: "gone@example.com", name: "Gone" },
      "fake-refresh-token",
    );
    recordStripePayment("sess_harden", 51400, "usd", "supernova", ACC);
    expect(getAttribution(ACC)?.inviterAccountId).toBe(KEEP);

    const result = await deleteAccountCompletely(ACC);
    expect(result.deleted).toBe(true);

    const count = (sql: string, ...args: any[]) =>
      (db.query(sql).get(...args) as { n: number }).n;
    expect(count(`SELECT COUNT(*) AS n FROM accounts WHERE id = ?`, ACC)).toBe(0);
    expect(listFacts(ACC).length).toBe(0);
    expect(listInvites(ACC).length).toBe(0);
    expect(listContacts(ACC).length).toBe(0);
    expect(authStatus(ACC).signedIn).toBe(false);
    expect(count(`SELECT COUNT(*) AS n FROM stripe_payments WHERE account_id = ?`, ACC)).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM referral_codes WHERE account_id = ?`, ACC)).toBe(0);
    expect(getAttribution(ACC)).toBeNull();
    // The neighbour keeps everything, including the invite THEY sent.
    expect(listFacts(KEEP).length).toBe(1);
    expect(listInvites(KEEP).length).toBe(1);
  });
});
