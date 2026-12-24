// Edit your own sent message over real HTTP (Dec 23, 2026 nightly).
//
// HTTP-level harness, following test/thread-unread.test.ts: the
// actual server, spawned on a loopback port it picks itself,
// against a throwaway DATA_DIR, with every AI, payment, mail and
// messaging key blanked in its environment. Rows are seeded straight
// into the throwaway database after boot; every behaviour under test
// then goes through the route the client calls. The edit route needs
// no brain: it changes a stored message's words, checks the message
// belongs to the signed-in account, to that conversation, and to
// the owner who sent it, and answers with the saved message and its
// edited stamp. Source-wiring checks for the client ride along at
// the end (the house pattern for client wiring).

import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-message-edit-http-"));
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
const ACC = "testacct-edithttp1";
const OTHER = "testacct-edithttp2";
const now = new Date().toISOString();

async function call(method: string, path: string, payload?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(payload ?? {}) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* anything else stays text */ }
  return { status: res.status, body, text };
}
const getThread = (acc = ACC) => call("GET", `/api/threads/Prism?accountId=${acc}`);
const edit = (acc: string, name: string, payload: unknown) =>
  call("POST", `/api/threads/${name}/edit-message`, { accountId: acc, ...(payload as object) });

function seedMessage(acc: string, name: string, role: string, content: string): number {
  const info = db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(acc, name, role, content, now);
  db.query(
    `INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(acc, name, now, now);
  return Number(info.lastInsertRowid);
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

describe("edit your own message over HTTP", () => {
  test("the owner's message is edited in place and the thread read shows the stamp", async () => {
    const mine = seedMessage(ACC, "Prism", "user", "frist words over http");
    seedMessage(ACC, "Prism", "assistant", "the Face's answer");
    const r = await edit(ACC, "Prism", { messageId: mine, content: "first words over http, fixed" });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.message.id).toBe(mine);
    expect(r.body.message.content).toBe("first words over http, fixed");
    expect(r.body.message.created_at).toBe(now);
    expect(typeof r.body.message.edited_at).toBe("string");
    expect(r.body.message.edited_at.length).toBeGreaterThan(0);

    const thread = await getThread();
    expect(thread.body.messages).toHaveLength(2);
    expect(thread.body.messages[0].content).toBe("first words over http, fixed");
    expect(thread.body.messages[0].edited_at).toBe(r.body.message.edited_at);
    expect(thread.body.messages[1].edited_at).toBeNull();
  });

  test("a Face's message refuses with 404 and stands unchanged", async () => {
    const faceMsg = seedMessage(ACC, "Prism", "assistant", "the Face's own words");
    const r = await edit(ACC, "Prism", { messageId: faceMsg, content: "rewritten by the owner" });
    expect(r.status).toBe(404);
    const thread = await getThread();
    const row = thread.body.messages.find((m: any) => m.id === faceMsg);
    expect(row.content).toBe("the Face's own words");
    expect(row.edited_at).toBeNull();
  });

  test("another conversation's and another account's messages refuse with 404", async () => {
    const elsewhere = seedMessage(ACC, "Zero", "user", "zero conversation words");
    const theirs = seedMessage(OTHER, "Prism", "user", "the other account's words");
    expect((await edit(ACC, "Prism", { messageId: elsewhere, content: "crossed" })).status).toBe(404);
    expect((await edit(ACC, "Prism", { messageId: theirs, content: "crossed" })).status).toBe(404);
    expect((await edit(OTHER, "Prism", { messageId: theirs, content: "their own fix" })).status).toBe(200);
    const otherThread = await getThread(OTHER);
    expect(otherThread.body.messages[0].content).toBe("their own fix");
  });

  test("bad shapes refuse: no account, unknown Face, bad id, empty and over-long words", async () => {
    const mine = seedMessage(ACC, "Prism", "user", "standing http words");
    expect((await call("POST", "/api/threads/Prism/edit-message", { messageId: mine, content: "x" })).status).toBe(400);
    expect((await edit(ACC, "Nobody", { messageId: mine, content: "x" })).status).toBe(400);
    expect((await edit(ACC, "Prism", { messageId: "nope", content: "x" })).status).toBe(400);
    expect((await edit(ACC, "Prism", { messageId: 0, content: "x" })).status).toBe(400);
    expect((await edit(ACC, "Prism", { messageId: mine, content: "   " })).status).toBe(400);
    expect((await edit(ACC, "Prism", { messageId: mine, content: "x".repeat(4001) })).status).toBe(400);
    expect((await edit(ACC, "Prism", { messageId: 999999, content: "x" })).status).toBe(404);
    const thread = await getThread();
    const row = thread.body.messages.find((m: any) => m.id === mine);
    expect(row.content).toBe("standing http words");
    expect(row.edited_at).toBeNull();
  });
});

describe("edit your own message: source wiring", () => {
  const root = join(import.meta.dir, "..");
  test("server route, db function, api method, client affordance, marker and cache bump are present", () => {
    const serverSrc = readFileSync(join(root, "src/server.ts"), "utf8");
    const dbSrc = readFileSync(join(root, "src/server/db.ts"), "utf8");
    const apiSrc = readFileSync(join(root, "client/api.ts"), "utf8");
    const mainSrc = readFileSync(join(root, "client/main.ts"), "utf8");
    const swSrc = readFileSync(join(root, "public/sw.js"), "utf8");
    expect(dbSrc).toContain("export function editOwnMessage");
    expect(dbSrc).toContain("edited_at");
    expect(serverSrc).toContain("/edit-message$/");
    expect(serverSrc).toContain("editOwnMessage(accountId, photon, messageId");
    expect(apiSrc).toContain("editMessage: (photon: string, messageId: number, content: string)");
    expect(apiSrc).toContain("/edit-message`");
    expect(mainSrc).toContain('data-action="edit-message"');
    expect(mainSrc).toContain('data-action="cancel-edit-message"');
    expect(mainSrc).toContain("canEditMessage(m)");
    expect(mainSrc).toContain("isEditedMessage(m)");
    expect(mainSrc).toContain("api.editMessage(name, messageId, words)");
    expect(mainSrc).toContain('<span class="msg-edited">edited</span>');
    expect(swSrc).toContain('const CACHE = "prism5-v129"');
  });
});
