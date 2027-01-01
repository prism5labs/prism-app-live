// Mark as unread (Dec 20, 2026 nightly, staged).
//
// HTTP-level harness, following test/recently-deleted-http.test.ts:
// the actual server, spawned on a loopback port it picks itself,
// against a throwaway DATA_DIR, with every AI, payment, mail and
// messaging key blanked in its environment. Rows are seeded straight
// into the throwaway database after boot; every behaviour under test
// then goes through the routes the client calls. Source-wiring checks
// for the client menu item, api method and service-worker bump ride
// along at the end (the house pattern for client wiring).

import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-thread-unread-"));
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
const ACC = "testacct-unread001";
const OTHER = "testacct-unread002";
const now = new Date().toISOString();

async function call(method: string, path: string, accountId?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(accountId ? { accountId } : {}) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* anything else stays text */ }
  return { status: res.status, body, text };
}
const get = (path: string, acc = ACC) => call("GET", `${path}?accountId=${acc}`);
const post = (path: string, acc?: string) => call("POST", path, acc);

function seedMessage(acc: string, name: string, role: string, content: string): number {
  const info = db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(acc, name, role, content, now);
  db.query(
    `INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(acc, name, now, now);
  return Number(info.lastInsertRowid);
}

function markerFor(acc: string, name: string): number | null {
  const row = db.query(`SELECT last_read_message_id FROM thread_reads WHERE account_id = ? AND name = ?`)
    .get(acc, name) as { last_read_message_id: number } | null;
  return row ? row.last_read_message_id : null;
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

describe("mark as unread over HTTP", () => {
  test("mark unread after mark read reports exactly 1, snippet is the newest assistant message", async () => {
    seedMessage(ACC, "Prism", "user", "anything for me?");
    const firstAssistant = seedMessage(ACC, "Prism", "assistant", "the first briefing line");
    seedMessage(ACC, "Prism", "assistant", "the newest briefing line xyzzy");

    const read = await post("/api/threads/Prism/read", ACC);
    expect(read.status).toBe(200);
    expect(read.body.unread).toEqual([]);

    const unread = await post("/api/threads/Prism/unread", ACC);
    expect(unread.status).toBe(200);
    expect(unread.body.ok).toBe(true);
    expect(unread.body.photon).toBe("Prism");
    // Marker sits just before the newest assistant message.
    expect(unread.body.lastReadMessageId).toBe(firstAssistant);
    expect(unread.body.unread).toEqual([{ name: "Prism", count: 1 }]);

    const list = await get("/api/threads/unread");
    expect(list.body.unread).toEqual([{ name: "Prism", count: 1 }]);
    expect(list.body.total).toBe(1);

    const unreadList = await get("/api/threads/unread-list");
    const row = unreadList.body.conversations.find((x: any) => x.name === "Prism");
    expect(row.count).toBe(1);
    expect(row.snippet).toBe("the newest briefing line xyzzy");
  });

  test("a single assistant message alone marks unread with marker 0 and count 1", async () => {
    seedMessage(ACC, "Zero", "assistant", "zero speaks first and only");
    const read = await post("/api/threads/Zero/read", ACC);
    expect(read.status).toBe(200);
    const unread = await post("/api/threads/Zero/unread", ACC);
    expect(unread.status).toBe(200);
    expect(unread.body.lastReadMessageId).toBe(0);
    expect(unread.body.unread.find((x: any) => x.name === "Zero")).toEqual({ name: "Zero", count: 1 });
  });

  test("a conversation with no assistant messages is a no-op", async () => {
    seedMessage(ACC, "Ruby", "user", "only my own words here");
    // Marking read on a user-only thread stands the marker at that
    // user message; mark-unread must not create or move a marker.
    const read = await post("/api/threads/Ruby/read", ACC);
    expect(read.status).toBe(200);
    const standing = markerFor(ACC, "Ruby");
    expect(standing).toBe(read.body.lastReadMessageId);

    const unread = await post("/api/threads/Ruby/unread", ACC);
    expect(unread.status).toBe(200);
    expect(unread.body.lastReadMessageId).toBe(standing);
    expect(markerFor(ACC, "Ruby")).toBe(standing);
    expect(unread.body.unread.find((x: any) => x.name === "Ruby")).toBeUndefined();

    // And a never-touched user-only conversation gains no marker at all.
    seedMessage(ACC, "Juniper", "user", "juniper user only");
    const fresh = await post("/api/threads/Juniper/unread", ACC);
    expect(fresh.status).toBe(200);
    expect(fresh.body.lastReadMessageId).toBe(0);
    expect(markerFor(ACC, "Juniper")).toBeNull();
  });

  test("another account's conversation is untouched", async () => {
    seedMessage(OTHER, "Prism", "assistant", "the other account's briefing");
    const before = await get("/api/threads/unread", OTHER);
    expect(before.body.unread).toEqual([{ name: "Prism", count: 1 }]);
    expect(markerFor(OTHER, "Prism")).toBeNull();

    await post("/api/threads/Prism/read", ACC);
    await post("/api/threads/Prism/unread", ACC);

    const after = await get("/api/threads/unread", OTHER);
    expect(after.body.unread).toEqual([{ name: "Prism", count: 1 }]);
    expect(markerFor(OTHER, "Prism")).toBeNull();
  });

  test("the unread route rejects unknown photon and missing accountId like the read route", async () => {
    expect((await post("/api/threads/Nobody/unread", ACC)).status).toBe(400);
    expect((await post("/api/threads/Nobody/read", ACC)).status).toBe(400);
    expect((await post("/api/threads/Prism/unread")).status).toBe(400);
    expect((await post("/api/threads/Prism/read")).status).toBe(400);
    expect((await post("/api/threads/Prism/unread", "x")).status).toBe(400);
    expect((await post("/api/threads/Prism/read", "x")).status).toBe(400);
  });
});

describe("mark-all-read undo over HTTP", () => {
  const ACC3 = "testacct-unread003";
  async function postJson(path: string, payload: Record<string, unknown>) {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* anything else stays text */ }
    return { status: res.status, body, text };
  }

  test("read-all reports the previous markers and read-restore puts the badges back exactly", async () => {
    seedMessage(ACC3, "Prism", "user", "anything for me?");
    const a1 = seedMessage(ACC3, "Prism", "assistant", "first line for the undo test");
    seedMessage(ACC3, "Prism", "assistant", "second line for the undo test");
    expect(markerFor(ACC3, "Prism")).toBeNull();

    // The clear reports that no marker stood before it.
    const cleared = await postJson("/api/threads/read-all", { accountId: ACC3 });
    expect(cleared.status).toBe(200);
    expect(cleared.body.clearedMessages).toBe(2);
    expect(cleared.body.previous).toEqual([{ name: "Prism", last_read_message_id: null }]);
    expect(cleared.body.unread).toEqual([]);

    // Restoring a null marker deletes the row: both messages badge again.
    const restored = await postJson("/api/threads/read-restore", {
      accountId: ACC3,
      markers: cleared.body.previous,
    });
    expect(restored.status).toBe(200);
    expect(restored.body.unread).toEqual([{ name: "Prism", count: 2 }]);
    expect(markerFor(ACC3, "Prism")).toBeNull();

    // With a marker standing part-way, the clear reports that exact
    // marker and the restore returns to exactly one unread.
    await post("/api/threads/Prism/read", ACC3);
    seedMessage(ACC3, "Prism", "assistant", "a third line, after the read");
    const cleared2 = await postJson("/api/threads/read-all", { accountId: ACC3 });
    expect(cleared2.body.previous).toEqual([{ name: "Prism", last_read_message_id: expect.any(Number) }]);
    expect(cleared2.body.previous[0].last_read_message_id).toBeGreaterThan(a1);
    const restored2 = await postJson("/api/threads/read-restore", {
      accountId: ACC3,
      markers: cleared2.body.previous,
    });
    expect(restored2.body.unread).toEqual([{ name: "Prism", count: 1 }]);
    expect(markerFor(ACC3, "Prism")).toBe(cleared2.body.previous[0].last_read_message_id);

    // Unknown names and malformed markers are refused entry.
    const refused = await postJson("/api/threads/read-restore", {
      accountId: ACC3,
      markers: [
        { name: "Nobody", last_read_message_id: null },
        { name: "Prism", last_read_message_id: -3 },
      ],
    });
    expect(refused.status).toBe(200);
    expect(markerFor(ACC3, "Prism")).toBe(cleared2.body.previous[0].last_read_message_id);
  });
});

describe("mark as unread: source wiring", () => {
  const root = join(import.meta.dir, "..");
  test("server route, db function, api method, menu item and cache bump are present", () => {
    const serverSrc = readFileSync(join(root, "src/server.ts"), "utf8");
    const dbSrc = readFileSync(join(root, "src/server/db.ts"), "utf8");
    const apiSrc = readFileSync(join(root, "client/api.ts"), "utf8");
    const mainSrc = readFileSync(join(root, "client/main.ts"), "utf8");
    const swSrc = readFileSync(join(root, "public/sw.js"), "utf8");
    expect(dbSrc).toContain("export function markThreadUnread");
    expect(serverSrc).toContain("/unread$/");
    expect(serverSrc).toContain("markThreadUnread(accountId, photon)");
    expect(apiSrc).toContain("markThreadUnread: (photon: string)");
    expect(apiSrc).toContain("/unread`");
    expect(mainSrc).toContain('data-action="mark-thread-unread"');
    expect(mainSrc).toContain("Mark as unread");
    expect(mainSrc).toContain('toast("Marked as unread.")');
    expect(mainSrc).toContain("api.markThreadUnread(name)");
    // The mark-all-read Undo (v140): restore endpoint, db function,
    // api method and the single-tap actions on the Notifications screen.
    expect(dbSrc).toContain("export function restoreThreadReads");
    expect(serverSrc).toContain('"/api/threads/read-restore"');
    expect(apiSrc).toContain("threadsReadRestore: (markers:");
    expect(mainSrc).toContain('data-action="notifications-read-all"');
    expect(mainSrc).toContain('data-action="notifications-read-undo"');
    expect(swSrc).toContain('const CACHE = "prism5-v150"');
  });
});
