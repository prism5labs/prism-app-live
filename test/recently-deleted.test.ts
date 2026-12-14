// Recently deleted conversations (Dec 14, 2026).
//
// DATA_DIR points at a throwaway tmpdir and every AI, payment and
// mail key is blanked BEFORE any server module is imported, so these
// tests never touch the real database and can never reach a paid or
// outside service. Covers the store whole: a delete holds messages,
// pin, note, title, tags, stars and the read marker for 30 days; a
// restore brings them back without ever overwriting what stands; a
// malformed snapshot restores nothing at all.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prism-recently-deleted-test-"));
for (const key of [
  "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "FREE_CODE", "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET",
  "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "ELEVENLABS_API_KEY",
  "META_PAGE_ACCESS_TOKEN", "BRAVE_SEARCH_API_KEY", "STRIPE_WEBHOOK_SECRET",
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY",
]) process.env[key] = "";

const d = await import("../src/server/db");
const { migrateAccount, deleteAccountCompletely } = await import("../src/server/auth");
const T = new Date("2026-12-14T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

describe("recently deleted conversations", () => {
  test("a delete holds the whole conversation, and a restore brings it back whole", () => {
    const acc = "testacct-held001";
    const other = "testacct-held002";
    d.getOrCreateAccount(acc);
    d.addMessage(other, "Prism", "user", "another account, untouched");
    d.addMessage(acc, "Prism", "user", "the quixotic ledger question");
    d.addMessage(acc, "Prism", "assistant", "the quixotic ledger answer");
    d.markThreadRead(acc, "Prism");
    d.addMessage(acc, "Prism", "assistant", "one unseen follow-up");
    const before = d.getThread(acc, "Prism");
    d.pinFace(acc, "Prism");
    d.keepFaceCloseAtHand(acc, "Prism");
    d.saveCustomization(acc, "Prism", { faceName: "Prism Prime" });
    d.setThreadNote(acc, "Prism", "the ledger thread");
    d.setThreadTitle(acc, "Prism", "Ledger work");
    d.addThreadTag(acc, "Prism", "work");
    d.addThreadTag(acc, "Prism", "money");
    expect(d.starMessage(acc, "Prism", before[1].id)).toBe(true);

    const result = d.deleteThread(acc, "Prism", T);
    expect(result.deleted).toBe(3);
    expect(result.heldId).toBeGreaterThan(0);
    expect(result.heldUntil).toBe(new Date(T.getTime() + 30 * DAY).toISOString());

    // Gone from every standing surface at once.
    expect(d.getThread(acc, "Prism")).toEqual([]);
    expect(d.searchMessages(acc, "quixotic")).toEqual([]);
    expect(d.listExportThreads(acc)).toEqual([]);
    expect(d.listThreadActivity(acc)).toEqual([]);
    expect(d.listThreadUnread(acc)).toEqual([]);
    expect(d.listPinnedFaces(acc)).toEqual([]);
    expect(d.getThreadNote(acc, "Prism")).toBe("");
    expect(d.getThreadTitle(acc, "Prism")).toBe("");
    expect(d.listThreadTags(acc)).toEqual([]);
    expect(d.listStarredMessages(acc)).toEqual([]);
    // The Face itself stays: customization and close-at-hand place.
    expect(d.getCustomization(acc, "Prism")?.faceName).toBe("Prism Prime");
    expect(d.listCloseAtHandFaces(acc)).toEqual(["Prism"]);
    expect(d.getThread(other, "Prism")).toHaveLength(1);

    const held = d.listDeletedThreads(acc, T);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ id: result.heldId!, name: "Prism", title: "Ledger work", messageCount: 3 });
    expect(JSON.stringify(held)).not.toContain("quixotic");

    expect(d.restoreDeletedThread(acc, result.heldId!, T)).toEqual({ ok: true, name: "Prism", restored: 3 });
    const after = d.getThread(acc, "Prism");
    expect(after.map((m) => [m.role, m.content, m.created_at])).toEqual(
      before.map((m) => [m.role, m.content, m.created_at]),
    );
    expect(d.listPinnedFaces(acc)).toEqual(["Prism"]);
    expect(d.getThreadNote(acc, "Prism")).toBe("the ledger thread");
    expect(d.getThreadTitle(acc, "Prism")).toBe("Ledger work");
    expect(d.listTagsForThread(acc, "Prism")).toEqual(["work", "money"]);
    // The star and the read marker followed their messages to the new ids.
    expect(d.listStarredMessageIds(acc, "Prism")).toEqual([after[1].id]);
    expect(d.listThreadReads(acc)[0].last_read_message_id).toBe(after[1].id);
    expect(d.listThreadUnread(acc)).toEqual([{ name: "Prism", count: 1 }]);
    expect(d.listDeletedThreads(acc, T)).toEqual([]);
  });

  test("a restore never overwrites a standing conversation or note", () => {
    const acc = "testacct-held003";
    d.addMessage(acc, "Juniper", "user", "the first telling");
    const held = d.deleteThread(acc, "Juniper", T);
    d.addMessage(acc, "Juniper", "user", "a new conversation stands");
    expect(d.restoreDeletedThread(acc, held.heldId!, T)).toEqual({ ok: false, reason: "standing", name: "Juniper" });
    expect(d.getThread(acc, "Juniper").map((m) => m.content)).toEqual(["a new conversation stands"]);
    expect(d.listDeletedThreads(acc, T)).toHaveLength(1);

    const acc2 = "testacct-held004";
    d.addMessage(acc2, "Encore", "user", "held words");
    const held2 = d.deleteThread(acc2, "Encore", T);
    d.setThreadNote(acc2, "Encore", "a note made since");
    expect(d.restoreDeletedThread(acc2, held2.heldId!, T).ok).toBe(false);
    expect(d.getThread(acc2, "Encore")).toEqual([]);
    expect(d.getThreadNote(acc2, "Encore")).toBe("a note made since");
  });

  test("deleting twice holds both, newest first", () => {
    const acc = "testacct-held005";
    d.addMessage(acc, "Zero", "user", "version one");
    const first = d.deleteThread(acc, "Zero", T);
    d.addMessage(acc, "Zero", "user", "version two");
    const second = d.deleteThread(acc, "Zero", new Date(T.getTime() + DAY));
    expect(d.listDeletedThreads(acc, T).map((x) => x.id)).toEqual([second.heldId!, first.heldId!]);
    expect(d.restoreDeletedThread(acc, first.heldId!, T).ok).toBe(true);
    expect(d.getThread(acc, "Zero").map((m) => m.content)).toEqual(["version one"]);
    expect(d.restoreDeletedThread(acc, second.heldId!, T)).toMatchObject({ ok: false, reason: "standing" });
  });

  test("a note alone is held; nothing at all holds nothing", () => {
    const acc = "testacct-held006";
    d.setThreadNote(acc, "Proof", "only a note");
    const result = d.deleteThread(acc, "Proof", T);
    expect(result.deleted).toBe(0);
    expect(result.heldId).toBeGreaterThan(0);
    expect(d.listDeletedThreads(acc, T)[0].messageCount).toBe(0);
    expect(d.restoreDeletedThread(acc, result.heldId!, T)).toEqual({ ok: true, name: "Proof", restored: 0 });
    expect(d.getThreadNote(acc, "Proof")).toBe("only a note");
    expect(d.deleteThread(acc, "Vesper", T)).toEqual({ deleted: 0, heldId: null, heldUntil: null });
  });

  test("the hold runs out at 30 days, and delete-for-good is account-scoped", () => {
    const acc = "testacct-held007";
    d.addMessage(acc, "Prism", "user", "timed words");
    const held = d.deleteThread(acc, "Prism", T);
    expect(d.listDeletedThreads(acc, new Date(T.getTime() + 30 * DAY - 1))).toHaveLength(1);
    expect(d.listDeletedThreads(acc, new Date(T.getTime() + 30 * DAY))).toEqual([]);
    expect(d.restoreDeletedThread(acc, held.heldId!, new Date(T.getTime() + 30 * DAY))).toEqual({
      ok: false, reason: "not-found",
    });

    d.addMessage(acc, "Prism", "user", "destroy me early");
    const early = d.deleteThread(acc, "Prism", T);
    expect(d.deleteDeletedThreadForever("testacct-held008", early.heldId!, T)).toBe(false);
    expect(d.restoreDeletedThread("testacct-held008", early.heldId!, T)).toEqual({ ok: false, reason: "not-found" });
    expect(d.deleteDeletedThreadForever(acc, early.heldId!, T)).toBe(true);
    expect(d.listDeletedThreads(acc, T)).toEqual([]);
  });

  test("a malformed snapshot restores nothing and stays held", () => {
    const stamp = T.toISOString();
    const good = { id: 1, role: "user", content: "a sound first message", created_at: stamp };
    const base = {
      version: 1, thread: null, messages: [good], pinned: null, note: null,
      title: null, tags: [], starred: [], read: null,
    };
    const cases: [string, string][] = [
      ["Prism", "{not json"],
      ["Juniper", JSON.stringify({ ...base, messages: [good, { id: 2, role: "user", created_at: stamp }] })],
      ["Encore", JSON.stringify({ ...base, note: 42 })],
      ["Zero", JSON.stringify({ ...base, tags: "work" })],
      ["Proof", JSON.stringify({ ...base, messages: [good, { ...good, content: "same id again" }] })],
      ["Vesper", JSON.stringify({ ...base, read: { last_read_message_id: "1", updated_at: stamp } })],
    ];
    cases.forEach(([name, payload], i) => {
      const acc = `testacct-bad00${i}`;
      const row = d.db.query(
        `INSERT INTO deleted_threads (account_id, name, title, message_count, payload, deleted_at, expires_at)
         VALUES (?, ?, NULL, 1, ?, ?, ?)`,
      ).run(acc, name, payload, stamp, new Date(T.getTime() + 30 * DAY).toISOString());
      const id = Number(row.lastInsertRowid);
      expect(d.restoreDeletedThread(acc, id, T)).toEqual({ ok: false, reason: "unreadable", name });
      // Not one standing row landed, and the snapshot is still held.
      expect(d.getThread(acc, name)).toEqual([]);
      expect(d.getThreadNote(acc, name)).toBe("");
      expect(d.listDeletedThreads(acc, T)).toHaveLength(1);
      expect(JSON.stringify(d.deletedThreadsForExport(acc, T))).toContain("unreadable");
    });
  });

  test("the account export carries the held conversation whole", () => {
    const acc = "testacct-held009";
    d.addMessage(acc, "Prism", "user", "export these held words");
    d.setThreadNote(acc, "Prism", "and this note");
    d.deleteThread(acc, "Prism", T);
    const exported = JSON.stringify(d.deletedThreadsForExport(acc, T));
    expect(exported).toContain("export these held words");
    expect(exported).toContain("and this note");
  });

  test("held conversations move on account migration and go on account deletion", async () => {
    const from = "testacct-held010";
    const to = "testacct-held011";
    d.getOrCreateAccount(from);
    d.addMessage(from, "Prism", "user", "held across the move");
    const held = d.deleteThread(from, "Prism", T);
    migrateAccount(from, to);
    expect(d.listDeletedThreads(from, T)).toEqual([]);
    expect(d.listDeletedThreads(to, T).map((x) => x.id)).toEqual([held.heldId!]);
    await deleteAccountCompletely(to);
    expect(d.listDeletedThreads(to, T)).toEqual([]);
  });
});
