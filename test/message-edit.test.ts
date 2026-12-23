// Edit your own sent message (Dec 23, 2026 nightly).
//
// DATA_DIR points at a throwaway tmpdir and every AI, payment and
// mail key is blanked BEFORE any server module is imported, so these
// tests never touch the real database and can never reach a paid or
// outside service (the recently-deleted.test.ts pattern). Covers
// the pure edit helper whole, and the store: the owner's own message
// changes in place (same id, same place, same created_at, an
// edited_at stamp), a Face's message refuses, another account's or
// another conversation's message refuses, empty and over-long words
// refuse, the thread's read marker is untouched by an edit, and a
// held conversation restores its edited stamp.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prism-message-edit-test-"));
for (const key of [
  "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "FREE_CODE", "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET",
  "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "ELEVENLABS_API_KEY",
  "META_PAGE_ACCESS_TOKEN", "BRAVE_SEARCH_API_KEY", "STRIPE_WEBHOOK_SECRET",
  "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY",
]) process.env[key] = "";

const d = await import("../src/server/db");
const e = await import("../client/messageEdit");

describe("edit your own message: the pure helper", () => {
  test("only the owner's own saved message can be edited", () => {
    expect(e.canEditMessage({ id: 7, role: "user", content: "my words" })).toBe(true);
    expect(e.canEditMessage({ id: 7, role: "assistant", content: "the Face's words" })).toBe(false);
    expect(e.canEditMessage({ role: "user", content: "not saved yet" })).toBe(false);
    expect(e.canEditMessage({ id: 0, role: "user", content: "bad id" })).toBe(false);
    expect(e.canEditMessage({ id: "7", role: "user", content: "string id" })).toBe(false);
    expect(e.canEditMessage({ id: 7, role: "user", content: "   " })).toBe(false);
    expect(e.canEditMessage({ id: 7, role: "user", content: "", streaming: true })).toBe(false);
    expect(e.canEditMessage(null)).toBe(false);
    expect(e.canEditMessage(undefined)).toBe(false);
  });

  test("replacement words are tidied like a new message: trimmed, never blank, capped", () => {
    expect(e.normalizeEditedText("  fixed words  ")).toBe("fixed words");
    expect(e.normalizeEditedText("line one\nline two")).toBe("line one\nline two");
    expect(e.normalizeEditedText("   ")).toBe("");
    expect(e.normalizeEditedText(42)).toBe("");
    expect(e.normalizeEditedText(null)).toBe("");
    expect(e.isValidEditedText("fixed")).toBe(true);
    expect(e.isValidEditedText("   ")).toBe(false);
    expect(e.isValidEditedText("x".repeat(e.EDITED_MESSAGE_MAX))).toBe(true);
    expect(e.isValidEditedText("x".repeat(e.EDITED_MESSAGE_MAX + 1))).toBe(false);
    // The client's cap and the server's cap are the same number.
    expect(e.EDITED_MESSAGE_MAX).toBe(d.EDITED_MESSAGE_MAX);
  });

  test("the edited marker reads both stamp spellings and nothing else", () => {
    expect(e.editedAtForMessage({ edited_at: "2026-12-23T08:00:00.000Z" })).toBe("2026-12-23T08:00:00.000Z");
    expect(e.editedAtForMessage({ editedAt: "2026-12-23T08:00:00.000Z" })).toBe("2026-12-23T08:00:00.000Z");
    expect(e.editedAtForMessage({ edited_at: null })).toBeNull();
    expect(e.editedAtForMessage({})).toBeNull();
    expect(e.editedAtForMessage(null)).toBeNull();
    expect(e.isEditedMessage({ edited_at: "2026-12-23T08:00:00.000Z" })).toBe(true);
    expect(e.isEditedMessage({ edited_at: null })).toBe(false);
  });
});

describe("edit your own message: the store", () => {
  test("the owner's message changes in place: same id, same place, same time, an edited stamp", () => {
    const acc = "testacct-edit001";
    d.addMessage(acc, "Prism", "user", "frist words");
    d.addMessage(acc, "Prism", "assistant", "the Face's answer");
    const before = d.getThread(acc, "Prism");
    expect(before[0].edited_at).toBeNull();
    const at = new Date("2026-12-23T08:15:00.000Z");
    const result = d.editOwnMessage(acc, "Prism", before[0].id, "  first words, fixed  ", at);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message.id).toBe(before[0].id);
    expect(result.message.content).toBe("first words, fixed");
    expect(result.message.created_at).toBe(before[0].created_at);
    expect(result.message.edited_at).toBe(at.toISOString());
    const after = d.getThread(acc, "Prism");
    expect(after).toHaveLength(2);
    expect(after[0].content).toBe("first words, fixed");
    expect(after[0].edited_at).toBe(at.toISOString());
    expect(after[1].content).toBe("the Face's answer");
    expect(after[1].edited_at).toBeNull();
  });

  test("a second edit replaces the words and moves the stamp", () => {
    const acc = "testacct-edit002";
    d.addMessage(acc, "Prism", "user", "one");
    const id = d.getThread(acc, "Prism")[0].id;
    expect(d.editOwnMessage(acc, "Prism", id, "two", new Date("2026-12-23T08:00:00.000Z")).ok).toBe(true);
    const again = d.editOwnMessage(acc, "Prism", id, "three", new Date("2026-12-23T09:00:00.000Z"));
    expect(again.ok).toBe(true);
    const thread = d.getThread(acc, "Prism");
    expect(thread[0].content).toBe("three");
    expect(thread[0].edited_at).toBe("2026-12-23T09:00:00.000Z");
  });

  test("a Face's message, another conversation's, and another account's all refuse", () => {
    const acc = "testacct-edit003";
    const other = "testacct-edit004";
    d.addMessage(acc, "Prism", "user", "my words");
    d.addMessage(acc, "Prism", "assistant", "the Face's words");
    d.addMessage(acc, "Zero", "user", "another conversation's words");
    d.addMessage(other, "Prism", "user", "another account's words");
    const mine = d.getThread(acc, "Prism");
    const faceMsg = mine[1];
    const elsewhere = d.getThread(acc, "Zero")[0];
    const theirs = d.getThread(other, "Prism")[0];
    expect(d.editOwnMessage(acc, "Prism", faceMsg.id, "rewritten")).toEqual({ ok: false, reason: "not-found" });
    expect(d.editOwnMessage(acc, "Prism", elsewhere.id, "rewritten")).toEqual({ ok: false, reason: "not-found" });
    expect(d.editOwnMessage(acc, "Prism", theirs.id, "rewritten")).toEqual({ ok: false, reason: "not-found" });
    expect(d.editOwnMessage(acc, "Prism", 999999, "rewritten")).toEqual({ ok: false, reason: "not-found" });
    // Nothing moved: every thread still reads exactly as it did.
    expect(d.getThread(acc, "Prism").map((m) => m.content)).toEqual(["my words", "the Face's words"]);
    expect(d.getThread(acc, "Zero")[0].content).toBe("another conversation's words");
    expect(d.getThread(other, "Prism")[0].content).toBe("another account's words");
    expect(d.getThread(acc, "Prism").every((m) => m.edited_at === null)).toBe(true);
  });

  test("empty and over-long replacement words refuse and change nothing", () => {
    const acc = "testacct-edit005";
    d.addMessage(acc, "Prism", "user", "standing words");
    const id = d.getThread(acc, "Prism")[0].id;
    expect(d.editOwnMessage(acc, "Prism", id, "   ")).toEqual({ ok: false, reason: "empty" });
    expect(d.editOwnMessage(acc, "Prism", id, "")).toEqual({ ok: false, reason: "empty" });
    expect(d.editOwnMessage(acc, "Prism", id, 42)).toEqual({ ok: false, reason: "empty" });
    expect(d.editOwnMessage(acc, "Prism", id, "x".repeat(d.EDITED_MESSAGE_MAX + 1))).toEqual({ ok: false, reason: "too-long" });
    const thread = d.getThread(acc, "Prism");
    expect(thread[0].content).toBe("standing words");
    expect(thread[0].edited_at).toBeNull();
  });

  test("an edit does not touch the thread's read marker", () => {
    const acc = "testacct-edit006";
    d.addMessage(acc, "Prism", "user", "a question");
    d.addMessage(acc, "Prism", "assistant", "an answer");
    const thread = d.getThread(acc, "Prism");
    d.markThreadRead(acc, "Prism");
    const readsBefore = d.listThreadReads(acc);
    expect(readsBefore).toHaveLength(1);
    expect(d.editOwnMessage(acc, "Prism", thread[0].id, "a better question").ok).toBe(true);
    expect(d.listThreadReads(acc)).toEqual(readsBefore);
    const unread = d.listThreadUnread(acc).find((x) => x.name === "Prism");
    expect(unread?.count ?? 0).toBe(0);
  });

  test("a held conversation restores its edited stamp", () => {
    const acc = "testacct-edit007";
    d.addMessage(acc, "Prism", "user", "held words");
    const id = d.getThread(acc, "Prism")[0].id;
    const stamp = "2026-12-23T07:30:00.000Z";
    expect(d.editOwnMessage(acc, "Prism", id, "held words, fixed", new Date(stamp)).ok).toBe(true);
    const held = d.deleteThread(acc, "Prism", new Date("2026-12-23T08:00:00.000Z"));
    expect(held.heldId).toBeGreaterThan(0);
    expect(d.restoreDeletedThread(acc, held.heldId!, new Date("2026-12-23T09:00:00.000Z")).ok).toBe(true);
    const thread = d.getThread(acc, "Prism");
    expect(thread).toHaveLength(1);
    expect(thread[0].content).toBe("held words, fixed");
    expect(thread[0].edited_at).toBe(stamp);
  });
});
