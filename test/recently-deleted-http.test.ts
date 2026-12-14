// Recently deleted conversations over real HTTP (Dec 14, 2026).
//
// The actual server, spawned on a loopback port it picks itself,
// against a throwaway DATA_DIR, with every AI, payment, mail and
// messaging key blanked in its environment -- so the brain is not
// connected, no scheduler has anywhere to call, and nothing here can
// reach an outside service. Rows are seeded straight into the
// throwaway database after boot; every behaviour under test then
// goes through the routes the client calls.

import { Database } from "bun:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-recently-deleted-http-"));
const blank: Record<string, string> = {};
for (const key of [
  "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "GEMINI_API_KEY", "GEMINI_BASE_URL",
  "FREE_CODE", "OWNER_EMAILS", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET",
  "MICROSOFT_REDIRECT_URI", "APP_URL", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN",
  "TWILIO_PHONE_NUMBER", "ELEVENLABS_API_KEY", "META_PAGE_ID",
  "META_PAGE_ACCESS_TOKEN", "META_WEBHOOK_VERIFY_TOKEN", "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "BRAVE_SEARCH_API_KEY",
  "STRIPE_WEBHOOK_SECRET",
]) blank[key] = "";

let server: ReturnType<typeof Bun.spawn>;
let base = "";
let db: Database;
const ACC = "testacct-http001";
const OTHER = "testacct-http002";
const now = new Date().toISOString();

async function call(method: string, path: string, accountId?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(accountId ? { accountId } : {}) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* export is JSON too; anything else stays text */ }
  return { status: res.status, body, text };
}
const get = (path: string, acc = ACC) => call("GET", `${path}?accountId=${acc}`);
const post = (path: string, acc = ACC) => call("POST", path, acc);

function seedMessage(acc: string, name: string, role: string, content: string) {
  db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(acc, name, role, content, now);
  db.query(
    `INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(acc, name, now, now);
}

beforeAll(async () => {
  server = Bun.spawn(["bun", "src/server.ts"], {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, ...blank, DATA_DIR: dataDir, PORT: "0", NODE_ENV: "test" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = (server.stdout as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!base) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`server exited before listening: ${seen}`);
    seen += decoder.decode(value, { stream: true });
    const match = seen.match(/listening on http:\/\/localhost:(\d+)/);
    if (match) base = `http://127.0.0.1:${match[1]}`;
  }
  reader.releaseLock();
  const health = await call("GET", "/healthz");
  expect(health.body).toMatchObject({ ok: true, brain: false, provider: "none" });
  db = new Database(join(dataDir, "app.db"));
});

afterAll(() => {
  db?.close();
  server?.kill();
});

describe("recently deleted over HTTP", () => {
  test("delete holds it, the list carries no words, standing refuses, restore returns the lists", async () => {
    seedMessage(ACC, "Prism", "user", "the xylophone-ledger question");
    seedMessage(ACC, "Prism", "assistant", "the xylophone-ledger answer");
    db.query(`INSERT INTO thread_notes (account_id, name, note, updated_at) VALUES (?, 'Prism', 'ledger note', ?)`)
      .run(ACC, now);
    db.query(`INSERT INTO pinned_faces (account_id, photon, created_at) VALUES (?, 'Prism', ?)`).run(ACC, now);

    const deleted = await post("/api/threads/Prism/delete");
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(2);
    expect(deleted.body.heldId).toBeGreaterThan(0);
    expect(Date.parse(deleted.body.heldUntil)).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    expect(deleted.body.recentlyDeleted).toHaveLength(1);
    expect(deleted.body.pinnedFaces).toEqual([]);
    expect(deleted.body.notes).toEqual([]);
    expect(deleted.body.activity).toEqual([]);
    const id = deleted.body.heldId;

    const list = await get("/api/threads/deleted");
    expect(list.status).toBe(200);
    expect(list.body.recentlyDeleted[0]).toMatchObject({ id, name: "Prism", messageCount: 2 });
    expect(list.text).not.toContain("xylophone-ledger");
    expect((await get("/api/threads/Prism")).body.messages).toEqual([]);

    // The account export promises everything held, and keeps it.
    const exported = await get("/api/account/export");
    expect(exported.text).toContain("recentlyDeletedConversations");
    expect(exported.text).toContain("xylophone-ledger question");

    // Another account, a missing id, and a bad account id.
    expect((await post(`/api/threads/deleted/${id}/restore`, OTHER)).status).toBe(404);
    expect((await post(`/api/threads/deleted/${id}/delete-forever`, OTHER)).status).toBe(404);
    expect((await post("/api/threads/deleted/999999/restore")).status).toBe(404);
    expect((await call("GET", "/api/threads/deleted?accountId=x")).status).toBe(400);
    expect((await post(`/api/threads/deleted/${id}/restore`, "x")).status).toBe(400);

    // A new conversation stands: 409, nothing overwritten, still held.
    seedMessage(ACC, "Prism", "user", "a new conversation");
    const refused = await post(`/api/threads/deleted/${id}/restore`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("standing");
    expect(refused.body.message).toContain("nothing was overwritten");
    expect((await get("/api/threads/Prism")).body.messages.map((m: any) => m.content))
      .toEqual(["a new conversation"]);

    // Delete the new one too (both held), bring the first back whole.
    const second = await post("/api/threads/Prism/delete");
    expect(second.body.recentlyDeleted).toHaveLength(2);
    const restored = await post(`/api/threads/deleted/${id}/restore`);
    expect(restored.status).toBe(200);
    expect(restored.body.restored).toBe(2);
    expect(restored.body.pinnedFaces).toEqual(["Prism"]);
    expect(restored.body.notes).toHaveLength(1);
    expect(restored.body.activity.map((x: any) => x.name)).toEqual(["Prism"]);
    expect(restored.body.unreadConversations).toHaveLength(1);
    expect(restored.body.recentlyDeleted.map((x: any) => x.id)).toEqual([second.body.heldId]);
    expect((await get("/api/threads/Prism")).body.messages).toHaveLength(2);

    const gone = await post(`/api/threads/deleted/${second.body.heldId}/delete-forever`);
    expect(gone.status).toBe(200);
    expect(gone.body.deletedForever).toBe(true);
    expect(gone.body.recentlyDeleted).toEqual([]);
    expect(gone.body.pinnedFaces).toEqual(["Prism"]);
  });

  test("a note alone, an empty Face, a retired name, and a malformed snapshot", async () => {
    db.query(`INSERT INTO thread_notes (account_id, name, note, updated_at) VALUES (?, 'Juniper', 'note only', ?)`)
      .run(ACC, now);
    const noteOnly = await post("/api/threads/Juniper/delete");
    expect(noteOnly.body.deleted).toBe(0);
    expect(noteOnly.body.heldId).toBeGreaterThan(0);
    const back = await post(`/api/threads/deleted/${noteOnly.body.heldId}/restore`);
    expect(back.body).toMatchObject({ ok: true, restored: 0 });
    expect(back.body.notes.some((n: any) => n.name === "Juniper")).toBe(true);

    const empty = await post("/api/threads/Zero/delete");
    expect(empty.body).toMatchObject({ ok: true, deleted: 0, heldId: null, heldUntil: null });

    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const sound = JSON.stringify({
      version: 1, thread: null,
      messages: [{ id: 1, role: "user", content: "retired words", created_at: now }],
      pinned: null, note: null, title: null, tags: [], starred: [], read: null,
    });
    const retired = db.query(
      `INSERT INTO deleted_threads (account_id, name, title, message_count, payload, deleted_at, expires_at)
       VALUES (?, 'Retiredface', NULL, 1, ?, ?, ?)`,
    ).run(ACC, sound, now, expires);
    const retiredId = Number(retired.lastInsertRowid);
    expect((await get("/api/threads/deleted")).text).not.toContain("Retiredface");
    expect((await post(`/api/threads/deleted/${retiredId}/restore`)).status).toBe(404);
    expect((await post(`/api/threads/deleted/${retiredId}/delete-forever`)).status).toBe(404);

    const malformed = JSON.stringify({
      version: 1, thread: null,
      messages: [
        { id: 1, role: "user", content: "sound first", created_at: now },
        { id: 2, role: "user", created_at: now },
      ],
      pinned: null, note: null, title: null, tags: [], starred: [], read: null,
    });
    const bad = db.query(
      `INSERT INTO deleted_threads (account_id, name, title, message_count, payload, deleted_at, expires_at)
       VALUES (?, 'Encore', NULL, 2, ?, ?, ?)`,
    ).run(ACC, malformed, now, expires);
    const refused = await post(`/api/threads/deleted/${Number(bad.lastInsertRowid)}/restore`);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toBe("unreadable");
    expect((await get("/api/threads/Encore")).body.messages).toEqual([]);
  });
});
