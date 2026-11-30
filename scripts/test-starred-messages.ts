// Starred messages test: a user can star/unstar an individual
// message in a Photon or Atom conversation, and see their starred
// messages in a Starred view across Faces.
//
//   1. Initially empty; star then list (per-thread ids + global view).
//   2. Idempotent re-star: starring twice is the same star.
//   3. Unstar removes it; unstarring again / never-starred is a no-op.
//   4. Account isolation both ways; a star cannot point at another
//      account's message or a message in a different thread (404).
//   5. Unknown name 400, missing account 400, bad messageId 400,
//      starring a missing message 404.
//   6. Deleting a conversation clears its stars.
//   7. Client wiring: star API, Star/Unstar control, Starred view.
//
// Run: bun scripts/test-starred-messages.ts (spawns the real server
// on :3139 against a throwaway DATA_DIR; no network, no brain needed).

import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const APP_PORT = 3139;
const DATA_DIR = "/tmp/prism-starred-messages-test";
const ACCOUNT = "acc_startest012345678";
const OTHER = "acc_starother01234567";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`); }
}

async function startApp() {
  const proc = Bun.spawn(["bun", "src/server.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(APP_PORT), DATA_DIR },
    stdout: "ignore",
    stderr: "pipe",
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://localhost:${APP_PORT}/healthz`);
      if (r.ok) return proc;
    } catch {}
    await Bun.sleep(200);
  }
  const errText = await new Response(proc.stderr as any).text().catch(() => "");
  throw new Error(`app did not come up: ${errText.slice(0, 1000)}`);
}

function seedMessage(accountId: string, photon: string, role: string, content: string): number {
  const db = new Database(join(DATA_DIR, "app.db"));
  const now = new Date().toISOString();
  const info = db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`).run(accountId, photon, role, content, now);
  db.query(`INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`).run(accountId, photon, now, now);
  db.close();
  return Number(info.lastInsertRowid);
}

async function starVerb(accountId: string | null, name: string, verb: string, messageId: any, byHeader = false): Promise<any> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const body: Record<string, any> = {};
  if (messageId !== undefined) body.messageId = messageId;
  if (accountId) {
    if (byHeader) headers["x-account-id"] = accountId;
    else body.accountId = accountId;
  }
  const res = await fetch(`http://localhost:${APP_PORT}/api/threads/${name}/${verb}`, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function threadStarred(accountId: string | null, name: string): Promise<any> {
  const url = accountId
    ? `http://localhost:${APP_PORT}/api/threads/${name}/starred?accountId=${accountId}`
    : `http://localhost:${APP_PORT}/api/threads/${name}/starred`;
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function starredList(accountId: string | null): Promise<any> {
  const url = accountId
    ? `http://localhost:${APP_PORT}/api/starred?accountId=${accountId}`
    : `http://localhost:${APP_PORT}/api/starred`;
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => null) };
}

await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp();
try {
  const st = await fetch(`http://localhost:${APP_PORT}/api/state?accountId=${ACCOUNT}`);
  check("seed: account state loads", st.ok);

  const id1 = seedMessage(ACCOUNT, "Prism", "user", "Remember the spring launch date");
  const id2 = seedMessage(ACCOUNT, "Prism", "assistant", "The launch is on May the first");
  const id3 = seedMessage(ACCOUNT, "Mabel", "user", "Water the garden on Friday");
  const otherId = seedMessage(OTHER, "Prism", "user", "Another account private message");
  check("seed: message ids are distinct", new Set([id1, id2, id3, otherId]).size === 4, `${id1},${id2},${id3},${otherId}`);

  const emptyThread = await threadStarred(ACCOUNT, "Prism");
  check("list: per-thread initially empty", emptyThread.status === 200 && emptyThread.body?.ok === true && Array.isArray(emptyThread.body?.starred) && emptyThread.body.starred.length === 0, `${emptyThread.status} ${JSON.stringify(emptyThread.body)}`);
  const emptyGlobal = await starredList(ACCOUNT);
  check("list: global initially empty", emptyGlobal.status === 200 && emptyGlobal.body?.ok === true && Array.isArray(emptyGlobal.body?.starred) && emptyGlobal.body.starred.length === 0, JSON.stringify(emptyGlobal.body));

  const star1 = await starVerb(ACCOUNT, "Prism", "star", id1);
  check("star: returns starred true and ids", star1.status === 200 && star1.body?.ok === true && star1.body?.starred === true && JSON.stringify(star1.body?.starredIds) === JSON.stringify([id1]), `${star1.status} ${JSON.stringify(star1.body)}`);
  const star2 = await starVerb(ACCOUNT, "Prism", "star", id2);
  check("star: second message stars", star2.status === 200 && star2.body?.starred === true, JSON.stringify(star2.body));
  const star3 = await starVerb(ACCOUNT, "Mabel", "star", id3);
  check("star: Atom Mabel message stars", star3.status === 200 && star3.body?.starred === true, JSON.stringify(star3.body));

  const threadList = await threadStarred(ACCOUNT, "Prism");
  check("list: per-thread lists both ids in starred order", threadList.status === 200 && JSON.stringify(threadList.body?.starred) === JSON.stringify([id1, id2]), JSON.stringify(threadList.body));
  const global1 = await starredList(ACCOUNT);
  const globalEntries = global1.body?.starred || [];
  check("list: global lists all three across Faces", global1.status === 200 && globalEntries.length === 3 && globalEntries.some((e: any) => e.message_id === id1 && e.photon === "Prism") && globalEntries.some((e: any) => e.message_id === id3 && e.photon === "Mabel"), JSON.stringify(globalEntries));
  check("list: global entries carry message fields", globalEntries.length === 3 && globalEntries.every((e: any) => typeof e.content === "string" && typeof e.role === "string" && typeof e.created_at === "string" && typeof e.starred_at === "string"), JSON.stringify(globalEntries));
  const hit1 = globalEntries.find((e: any) => e.message_id === id1);
  check("list: global entry content matches the message", hit1?.content === "Remember the spring launch date" && hit1?.role === "user", JSON.stringify(hit1));

  // Idempotent re-star
  const restar = await starVerb(ACCOUNT, "Prism", "star", id1);
  const afterRestar = await starredList(ACCOUNT);
  check("re-star: idempotent, no duplicate", restar.status === 200 && restar.body?.starred === true && (afterRestar.body?.starred || []).length === 3 && JSON.stringify(restar.body?.starredIds) === JSON.stringify([id1, id2]), JSON.stringify(restar.body));

  // Header account accepted
  const starByHeader = await starVerb(ACCOUNT, "Prism", "star", id1, true);
  check("star: x-account-id header accepted", starByHeader.status === 200 && starByHeader.body?.starred === true, JSON.stringify(starByHeader.body));

  // Unstar + no-ops
  const unstar1 = await starVerb(ACCOUNT, "Prism", "unstar", id1);
  check("unstar: returns starred false", unstar1.status === 200 && unstar1.body?.ok === true && unstar1.body?.starred === false && JSON.stringify(unstar1.body?.starredIds) === JSON.stringify([id2]), `${unstar1.status} ${JSON.stringify(unstar1.body)}`);
  const unstarAgain = await starVerb(ACCOUNT, "Prism", "unstar", id1);
  check("unstar: second unstar is a clean no-op", unstarAgain.status === 200 && unstarAgain.body?.starred === false && JSON.stringify(unstarAgain.body?.starredIds) === JSON.stringify([id2]), JSON.stringify(unstarAgain.body));
  const unstarNever = await starVerb(ACCOUNT, "Mabel", "unstar", id2);
  check("unstar: never-starred in that thread is a clean no-op", unstarNever.status === 200 && unstarNever.body?.starred === false, JSON.stringify(unstarNever.body));

  // Isolation
  const otherGlobal = await starredList(OTHER);
  check("isolation: other account sees no stars", otherGlobal.status === 200 && (otherGlobal.body?.starred || []).length === 0, JSON.stringify(otherGlobal.body));
  const otherThread = await threadStarred(OTHER, "Prism");
  check("isolation: other account per-thread is empty", otherThread.status === 200 && (otherThread.body?.starred || []).length === 0, JSON.stringify(otherThread.body));
  await starVerb(OTHER, "Prism", "unstar", id2);
  const firstAfterOther = await threadStarred(ACCOUNT, "Prism");
  check("isolation: other account unstar leaves first account alone", JSON.stringify(firstAfterOther.body?.starred) === JSON.stringify([id2]), JSON.stringify(firstAfterOther.body));
  const crossAccount = await starVerb(ACCOUNT, "Prism", "star", otherId);
  check("isolation: starring another account's message is 404", crossAccount.status === 404 && crossAccount.body?.error === "message not found", `${crossAccount.status} ${JSON.stringify(crossAccount.body)}`);
  const crossThread = await starVerb(ACCOUNT, "Mabel", "star", id2);
  check("isolation: starring a message under the wrong Face is 404", crossThread.status === 404 && crossThread.body?.error === "message not found", `${crossThread.status} ${JSON.stringify(crossThread.body)}`);

  // Validation
  const missingMsg = await starVerb(ACCOUNT, "Prism", "star", 999999);
  check("missing message: star is 404 message not found", missingMsg.status === 404 && missingMsg.body?.error === "message not found", `${missingMsg.status} ${JSON.stringify(missingMsg.body)}`);
  const badId = await starVerb(ACCOUNT, "Prism", "star", "abc");
  check("bad messageId: star is 400 messageId required", badId.status === 400 && badId.body?.error === "messageId required", `${badId.status} ${JSON.stringify(badId.body)}`);
  const noId = await starVerb(ACCOUNT, "Prism", "star", undefined);
  check("missing messageId: star is 400 messageId required", noId.status === 400 && noId.body?.error === "messageId required", `${noId.status} ${JSON.stringify(noId.body)}`);
  const unknownStar = await starVerb(ACCOUNT, "Nobody", "star", id2);
  check("unknown name: star is 400 unknown photon", unknownStar.status === 400 && unknownStar.body?.error === "unknown photon", `${unknownStar.status} ${JSON.stringify(unknownStar.body)}`);
  const unknownUnstar = await starVerb(ACCOUNT, "Nobody", "unstar", id2);
  check("unknown name: unstar is 400 unknown photon", unknownUnstar.status === 400 && unknownUnstar.body?.error === "unknown photon", `${unknownUnstar.status} ${JSON.stringify(unknownUnstar.body)}`);
  const unknownList = await threadStarred(ACCOUNT, "Nobody");
  check("unknown name: per-thread list is 400 unknown photon", unknownList.status === 400 && unknownList.body?.error === "unknown photon", `${unknownList.status} ${JSON.stringify(unknownList.body)}`);
  const noAccStar = await starVerb(null, "Prism", "star", id2);
  check("missing account: star is 400 accountId required", noAccStar.status === 400 && noAccStar.body?.error === "accountId required", `${noAccStar.status} ${JSON.stringify(noAccStar.body)}`);
  const noAccUnstar = await starVerb(null, "Prism", "unstar", id2);
  check("missing account: unstar is 400 accountId required", noAccUnstar.status === 400 && noAccUnstar.body?.error === "accountId required", `${noAccUnstar.status} ${JSON.stringify(noAccUnstar.body)}`);
  const noAccGlobal = await starredList(null);
  check("missing account: global list is 400 accountId required", noAccGlobal.status === 400 && noAccGlobal.body?.error === "accountId required", `${noAccGlobal.status} ${JSON.stringify(noAccGlobal.body)}`);
  const noAccThread = await threadStarred(null, "Prism");
  check("missing account: per-thread list is 400 accountId required", noAccThread.status === 400 && noAccThread.body?.error === "accountId required", `${noAccThread.status} ${JSON.stringify(noAccThread.body)}`);

  // Deleting a conversation clears its stars
  const delRes = await fetch(`http://localhost:${APP_PORT}/api/threads/Prism/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: ACCOUNT }),
  });
  const delBody: any = await delRes.json().catch(() => null);
  check("delete: conversation deletes", delRes.status === 200 && delBody?.ok === true, `${delRes.status} ${JSON.stringify(delBody)}`);
  const afterDeleteThread = await threadStarred(ACCOUNT, "Prism");
  check("delete: per-thread stars cleared", afterDeleteThread.status === 200 && (afterDeleteThread.body?.starred || []).length === 0, JSON.stringify(afterDeleteThread.body));
  const afterDeleteGlobal = await starredList(ACCOUNT);
  const remaining = afterDeleteGlobal.body?.starred || [];
  check("delete: global view keeps only the other Face's star", remaining.length === 1 && remaining[0].photon === "Mabel" && remaining[0].message_id === id3, JSON.stringify(remaining));
} finally {
  proc.kill();
  await proc.exited.catch(() => {});
}

// --- Client and server wiring ---
{
  const main = readFileSync(join(ROOT, "client", "main.ts"), "utf8");
  check("client: thread carries a Star/Unstar control per message", main.includes('"star-message"') && main.includes('"unstar-message"') && main.includes("isStarredMessage(m.id)"));
  check("client: Starred view renders on the Chat front", main.includes("<h3>Starred</h3>") && main.includes("starredMessagesList") && main.includes("loadStarredMessagesList"));
  check("client: starred ids are loaded with the thread", main.includes("loadThreadStarred(name)") || main.includes("loadThreadStarred"));
  const apiClient = readFileSync(join(ROOT, "client", "api.ts"), "utf8");
  check("client: api carries starred endpoints", apiClient.includes("/api/starred") && apiClient.includes("starMessage") && apiClient.includes("unstarMessage") && apiClient.includes("threadStarred"));
  const server = readFileSync(join(ROOT, "src", "server.ts"), "utf8");
  check("server: starred routes are mounted", server.includes('"/api/starred"') && server.includes("starMessage") && server.includes("listStarredMessages"));
  const db = readFileSync(join(ROOT, "src", "server", "db.ts"), "utf8");
  check("db: starred_messages table and helpers exist", db.includes("starred_messages") && db.includes("starMessage") && db.includes("unstarMessage") && db.includes("listStarredMessages"));
  check("db: deleting a conversation clears its stars", db.includes("DELETE FROM starred_messages WHERE account_id = ? AND photon = ?"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
