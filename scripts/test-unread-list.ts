// Unread-list and mark-all-read test (Dec 13, 2026 nightly): the
// list behind the Faces-wall badges carries each conversation's
// newest unseen line, and one confirmed tap clears every badge
// without touching a conversation.
//
//   1. List: assistant messages only, newest first, newest unseen
//      snippet (flattened, capped), stale names filtered, total.
//   2. Mark all: clears known Faces in one go, reports counts,
//      idempotent, other account and stale name untouched, a later
//      message badges again from one, markers ride the export.
//   3. Errors: missing account is a 400 on both routes; the account
//      id also arrives by header.
//   4. Client: API routes, overflow card, two-tap confirm, nothing
//      new on a tile.
//
// Run: bun scripts/test-unread-list.ts (real server on :3153,
// throwaway DATA_DIR, AI keys blanked; no network, no brain).

import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const ACCOUNT = "acc_unreadlist0123456";
const OTHER = "acc_unreadlistother12";
const PORT = 3153;
const DATA_DIR = "/tmp/prism-unread-list-test";
let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`); }
}
async function startApp() {
  const proc = Bun.spawn(["bun", "src/server.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR, ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "", ELEVENLABS_API_KEY: "", BRAVE_SEARCH_API_KEY: "" },
    stdout: "ignore", stderr: "pipe",
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://localhost:${PORT}/healthz`)).ok) return proc; } catch {}
    await Bun.sleep(200);
  }
  throw new Error("app did not come up");
}
function seed(accountId: string, photon: string, role: string, content: string): number {
  const db = new Database(join(DATA_DIR, "app.db"));
  const now = new Date().toISOString();
  const info = db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`).run(accountId, photon, role, content, now);
  db.query(`INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`).run(accountId, photon, now, now);
  db.close();
  return Number(info.lastInsertRowid);
}
async function list(accountId: string | null): Promise<any> {
  const res = await fetch(`http://localhost:${PORT}/api/threads/unread-list${accountId ? `?accountId=${accountId}` : ""}`);
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function readAll(accountId: string | null, byHeader = false): Promise<any> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: Record<string, string> = {};
  if (accountId) { if (byHeader) headers["x-account-id"] = accountId; else body = { accountId }; }
  const res = await fetch(`http://localhost:${PORT}/api/threads/read-all`, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp();
try {
  for (const a of [ACCOUNT, OTHER]) check(`seed: state loads (${a === ACCOUNT ? "mine" : "other"})`, (await fetch(`http://localhost:${PORT}/api/state?accountId=${a}`)).ok);
  const empty = await list(ACCOUNT);
  check("list: initially empty", empty.status === 200 && empty.body.conversations.length === 0 && empty.body.total === 0, JSON.stringify(empty.body));
  const noop = await readAll(ACCOUNT);
  check("read-all: nothing unread is a clean no-op", noop.status === 200 && noop.body.clearedConversations === 0 && noop.body.clearedMessages === 0, JSON.stringify(noop.body));

  seed(ACCOUNT, "Prism", "assistant", "First briefing.");
  seed(ACCOUNT, "Prism", "assistant", "Newest\n  briefing   line.");
  seed(ACCOUNT, "Prism", "user", "My own later words.");
  seed(ACCOUNT, "Mabel", "assistant", "x".repeat(300));
  seed(ACCOUNT, "Ghost", "assistant", "Stale name.");
  seed(OTHER, "Prism", "assistant", "Nobody else's.");

  const l = await list(ACCOUNT);
  check("list: newest first, stale filtered", JSON.stringify(l.body.conversations.map((x: any) => x.name)) === JSON.stringify(["Mabel", "Prism"]), JSON.stringify(l.body));
  check("list: total three, user message ignored", l.body.total === 3 && l.body.conversations.find((x: any) => x.name === "Prism").count === 2);
  check("list: snippet is newest unseen, flattened", l.body.conversations.find((x: any) => x.name === "Prism").snippet === "Newest briefing line.", JSON.stringify(l.body.conversations));
  const mabel = l.body.conversations.find((x: any) => x.name === "Mabel");
  check("list: long snippet capped with ellipsis", mabel.snippet.length <= 160 && mabel.snippet.endsWith("…"), String(mabel.snippet.length));
  check("list: carries a timestamp, no message ids", !!mabel.created_at && !("id" in mabel) && !("content" in mabel));
  check("isolation: other account sees only its own", (await list(OTHER)).body.total === 1);

  check("errors: missing account on list is 400", (await list(null)).status === 400);
  check("errors: missing account on read-all is 400", (await readAll(null)).status === 400);
  check("errors: nothing changed", (await list(ACCOUNT)).body.total === 3);

  const cleared = await readAll(ACCOUNT);
  check("read-all: reports 2 conversations, 3 messages", cleared.status === 200 && cleared.body.clearedConversations === 2 && cleared.body.clearedMessages === 3 && cleared.body.unread.length === 0, JSON.stringify(cleared.body));
  check("read-all: list now empty", (await list(ACCOUNT)).body.total === 0);
  check("read-all: idempotent", (await readAll(ACCOUNT)).body.clearedMessages === 0);
  check("isolation: other account untouched", (await list(OTHER)).body.total === 1);
  const db = new Database(join(DATA_DIR, "app.db"));
  const ghost = db.query(`SELECT COUNT(*) AS n FROM thread_reads WHERE account_id = ? AND name = 'Ghost'`).get(ACCOUNT) as any;
  const msgs = db.query(`SELECT COUNT(*) AS n FROM messages WHERE account_id = ?`).get(ACCOUNT) as any;
  db.close();
  check("read-all: stale name got no marker", ghost.n === 0);
  check("read-all: no conversation touched", msgs.n === 5, String(msgs.n));

  seed(ACCOUNT, "Prism", "assistant", "After the clear.");
  const again = await list(ACCOUNT);
  check("read-all: later message badges again from one", again.body.total === 1 && again.body.conversations[0].snippet === "After the clear.", JSON.stringify(again.body));
  check("read-all: account id also by header", (await readAll(ACCOUNT, true)).body.clearedMessages === 1);

  const exp = await (await fetch(`http://localhost:${PORT}/api/account/export?accountId=${ACCOUNT}`)).json();
  check("export: markers ride the account export", exp.threadReads.some((x: any) => x.name === "Prism") && exp.threadReads.some((x: any) => x.name === "Mabel"), JSON.stringify(exp.threadReads));
} finally { proc.kill(); }

const api = readFileSync(join(ROOT, "client/api.ts"), "utf8");
const main = readFileSync(join(ROOT, "client/main.ts"), "utf8");
check("client: api carries both routes", api.includes("/api/threads/unread-list") && api.includes("/api/threads/read-all"));
check("client: card in overflow, rows open the Face", main.includes('id="unread-conversations"') && main.includes("${unreadHtml}${searchHtml}"));
check("client: two-tap confirm with a way back", main.includes("mark-all-read-arm") && main.includes("mark-all-read-confirm") && main.includes("Keep the badges"));
check("client: overflow stays open across the confirm render", main.includes("facesMoreOpen || !!conversationSearchQuery"));
check("client: one request fills badges and list", main.includes("api.threadUnreadList()") && !main.includes("api.threadUnread()"));
check("client: SW bumped one step", readFileSync(join(ROOT, "public/sw.js"), "utf8").includes('const CACHE = "prism5-v113";'));

console.log(`\n${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
