// Thread titles test: a user can give a Photon or Atom conversation
// a custom title, view/edit/clear it, scoped by account.
//
//   1. Initially empty, set then get, edit overwrites.
//   2. Trim + 80-char cap; empty title clears back to the Face name.
//   3. Account isolation both ways.
//   4. Unknown name 400, missing account 400 on get and set.
//   5. Deleting a conversation clears its custom title.
//   6. Client wiring: title API path and Rename control.
//   7. The titles view across Faces: GET /api/threads/titles lists
//      every titled conversation for the account only, most recently
//      updated first; cleared and deleted conversations leave it.
//
// Run: bun scripts/test-thread-titles.ts (spawns the real server on
// :3141 against a throwaway DATA_DIR; no network, no brain needed).

import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const APP_PORT = 3141;
const DATA_DIR = "/tmp/prism-thread-titles-test";
const ACCOUNT = "acc_titletest0123456";
const OTHER = "acc_titleother012345";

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

async function getTitle(accountId: string | null, name: string, byHeader = false): Promise<any> {
  const headers: Record<string, string> = {};
  let url = `http://localhost:${APP_PORT}/api/threads/${name}/title`;
  if (accountId) {
    if (byHeader) headers["x-account-id"] = accountId;
    else url += `?accountId=${accountId}`;
  }
  const res = await fetch(url, { headers });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function setTitle(accountId: string | null, name: string, title: string, byHeader = false): Promise<any> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const body: Record<string, string> = { title };
  if (accountId) {
    if (byHeader) headers["x-account-id"] = accountId;
    else body.accountId = accountId;
  }
  const res = await fetch(`http://localhost:${APP_PORT}/api/threads/${name}/title`, {
    method: "POST", headers, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function seedMessage(accountId: string, photon: string, content: string) {
  const db = new Database(join(DATA_DIR, "app.db"));
  const now = new Date().toISOString();
  db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`).run(accountId, photon, "user", content, now);
  db.query(`INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`).run(accountId, photon, now, now);
  db.close();
}

async function listTitles(accountId: string | null): Promise<any> {
  const url = accountId
    ? `http://localhost:${APP_PORT}/api/threads/titles?accountId=${accountId}`
    : `http://localhost:${APP_PORT}/api/threads/titles`;
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => null) };
}

await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp();
try {
  const st = await fetch(`http://localhost:${APP_PORT}/api/state?accountId=${ACCOUNT}`);
  check("seed: account state loads", st.ok);

  const empty = await getTitle(ACCOUNT, "Prism");
  check("get: initially empty title", empty.status === 200 && empty.body?.ok === true && empty.body?.name === "Prism" && empty.body?.title === "", `${empty.status} ${JSON.stringify(empty.body)}`);

  const set1 = await setTitle(ACCOUNT, "Prism", "Spring launch project");
  check("set: returns stored title", set1.status === 200 && set1.body?.ok === true && set1.body?.name === "Prism" && set1.body?.title === "Spring launch project", `${set1.status} ${JSON.stringify(set1.body)}`);
  const got1 = await getTitle(ACCOUNT, "Prism");
  check("get: set title reads back", got1.status === 200 && got1.body?.title === "Spring launch project", JSON.stringify(got1.body));

  const set2 = await setTitle(ACCOUNT, "Prism", "Spring launch — revised");
  const got2 = await getTitle(ACCOUNT, "Prism");
  check("edit: overwrites previous title", set2.status === 200 && got2.body?.title === "Spring launch — revised", JSON.stringify(got2.body));

  const setAtom = await setTitle(ACCOUNT, "Mabel", "Garden project");
  check("set: Atom Mabel title works", setAtom.status === 200 && setAtom.body?.title === "Garden project", JSON.stringify(setAtom.body));

  const padded = await setTitle(ACCOUNT, "Prism", "  hello title  ");
  check("set: title is trimmed", padded.status === 200 && padded.body?.title === "hello title", JSON.stringify(padded.body));
  const long = "x".repeat(120);
  const capped = await setTitle(ACCOUNT, "Prism", long);
  check("set: title capped at 80 chars", capped.status === 200 && capped.body?.title?.length === 80, `${capped.body?.title?.length}`);
  const gotCap = await getTitle(ACCOUNT, "Prism");
  check("get: capped title reads back at 80", gotCap.body?.title?.length === 80);

  const cleared = await setTitle(ACCOUNT, "Prism", "   ");
  check("clear: empty/whitespace title clears", cleared.status === 200 && cleared.body?.title === "", JSON.stringify(cleared.body));
  const gotCleared = await getTitle(ACCOUNT, "Prism");
  check("clear: get after clear is empty", gotCleared.body?.title === "");

  await setTitle(ACCOUNT, "Prism", "Account A title");
  const otherEmpty = await getTitle(OTHER, "Prism");
  check("isolation: other account gets empty title for same Face", otherEmpty.status === 200 && otherEmpty.body?.title === "", JSON.stringify(otherEmpty.body));
  await setTitle(OTHER, "Prism", "Account B title");
  const aAfter = await getTitle(ACCOUNT, "Prism");
  const bAfter = await getTitle(OTHER, "Prism");
  check("isolation: each account keeps its own title", aAfter.body?.title === "Account A title" && bAfter.body?.title === "Account B title", `${JSON.stringify(aAfter.body)} ${JSON.stringify(bAfter.body)}`);
  await setTitle(OTHER, "Prism", "");
  const aAfterClear = await getTitle(ACCOUNT, "Prism");
  check("isolation: other account clearing does not clear first", aAfterClear.body?.title === "Account A title");

  const byHeader = await getTitle(ACCOUNT, "Prism", true);
  check("get: x-account-id header accepted", byHeader.status === 200 && byHeader.body?.title === "Account A title", JSON.stringify(byHeader.body));

  const unknownGet = await getTitle(ACCOUNT, "Nobody");
  check("unknown name: get is 400 unknown photon", unknownGet.status === 400 && unknownGet.body?.error === "unknown photon", `${unknownGet.status} ${JSON.stringify(unknownGet.body)}`);
  const unknownSet = await setTitle(ACCOUNT, "Nobody", "hi");
  check("unknown name: set is 400 unknown photon", unknownSet.status === 400 && unknownSet.body?.error === "unknown photon", `${unknownSet.status} ${JSON.stringify(unknownSet.body)}`);

  const noAccGet = await getTitle(null, "Prism");
  check("missing account: get is 400 accountId required", noAccGet.status === 400 && noAccGet.body?.error === "accountId required", `${noAccGet.status} ${JSON.stringify(noAccGet.body)}`);
  const noAccSet = await setTitle(null, "Prism", "hi");
  check("missing account: set is 400 accountId required", noAccSet.status === 400 && noAccSet.body?.error === "accountId required", `${noAccSet.status} ${JSON.stringify(noAccSet.body)}`);

  // --- Titles view across Faces ---
  const emptyList = await listTitles(OTHER);
  check("titles view: account with no titles gets an empty list", emptyList.status === 200 && emptyList.body?.ok === true && Array.isArray(emptyList.body?.titles) && emptyList.body.titles.length === 0, `${emptyList.status} ${JSON.stringify(emptyList.body)}`);
  const list1 = await listTitles(ACCOUNT);
  const list1Titles = list1.body?.titles || [];
  check("titles view: lists every titled conversation with its title", list1.status === 200 && list1Titles.length === 2 && list1Titles.some((n: any) => n.name === "Prism" && n.title === "Account A title") && list1Titles.some((n: any) => n.name === "Mabel" && n.title === "Garden project"), JSON.stringify(list1Titles));
  check("titles view: entries carry name, title, updated_at", list1Titles.length === 2 && list1Titles.every((n: any) => typeof n.name === "string" && typeof n.title === "string" && n.title.length > 0 && typeof n.updated_at === "string"), JSON.stringify(list1Titles));
  await Bun.sleep(10);
  await setTitle(ACCOUNT, "Mabel", "Garden project");
  const list2 = await listTitles(ACCOUNT);
  const list2Titles = list2.body?.titles || [];
  check("titles view: most recently updated first", list2Titles.length === 2 && list2Titles[0].name === "Mabel", JSON.stringify(list2Titles));
  const noAccList = await listTitles(null);
  check("titles view: missing account is 400 accountId required", noAccList.status === 400 && noAccList.body?.error === "accountId required", `${noAccList.status} ${JSON.stringify(noAccList.body)}`);

  // Deleting a conversation clears its title
  seedMessage(ACCOUNT, "Prism", "A message to delete");
  const delRes = await fetch(`http://localhost:${APP_PORT}/api/threads/Prism/delete`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: ACCOUNT }),
  });
  const delBody: any = await delRes.json().catch(() => null);
  check("delete: conversation deletes", delRes.status === 200 && delBody?.ok === true, `${delRes.status} ${JSON.stringify(delBody)}`);
  const afterDelete = await getTitle(ACCOUNT, "Prism");
  check("delete: title is cleared with conversation", afterDelete.status === 200 && afterDelete.body?.title === "", JSON.stringify(afterDelete.body));
  const listAfterDelete = await listTitles(ACCOUNT);
  check("delete: conversation leaves the titles view", !(listAfterDelete.body?.titles || []).some((n: any) => n.name === "Prism"), JSON.stringify(listAfterDelete.body?.titles));
  const mabelAfter = await getTitle(ACCOUNT, "Mabel");
  check("delete: other Face title untouched", mabelAfter.body?.title === "Garden project", JSON.stringify(mabelAfter.body));
} finally {
  proc.kill();
  await proc.exited.catch(() => {});
}

// --- Client and server wiring ---
{
  const main = readFileSync(join(ROOT, "client", "main.ts"), "utf8");
  check("client: thread head carries a Rename control", main.includes('"edit-thread-title"') && main.includes(">Rename</button>"));
  check("client: thread head shows custom title when set", main.includes("threadTitle") && main.includes("thread-custom-title"));
  check("client: thread head shows Face name alongside custom title", main.includes("threadTitle ?") && main.includes("esc(face)"));
  check("client: title is loaded with the thread", main.includes("loadThreadTitle(name)") || main.includes("loadThreadTitle"));
  check("client: Chat front shows custom titles in its lists", main.includes("displayTitleForName") && main.includes("threadTitlesList") && main.includes("loadThreadTitlesList"));
  const apiClient = readFileSync(join(ROOT, "client", "api.ts"), "utf8");
  check("client: api carries thread title endpoints", apiClient.includes("/title") && apiClient.includes("setThreadTitle") && apiClient.includes("threadTitle"));
  check("client: api carries the titles list endpoint", apiClient.includes("threadTitles") && apiClient.includes("/api/threads/titles"));
  const server = readFileSync(join(ROOT, "src", "server.ts"), "utf8");
  check("server: thread title routes are mounted", server.includes("/title") && server.includes("getThreadTitle") && server.includes("setThreadTitle"));
  check("server: titles list route is mounted", server.includes('"/api/threads/titles"') && server.includes("listThreadTitles"));
  const db = readFileSync(join(ROOT, "src", "server", "db.ts"), "utf8");
  check("db: thread_titles table and helpers exist", db.includes("thread_titles") && db.includes("getThreadTitle") && db.includes("setThreadTitle") && db.includes("deleteThreadTitle"));
  check("db: title list helper exists", db.includes("listThreadTitles"));
  check("db: deleting a conversation clears its title", db.includes("DELETE FROM thread_titles WHERE account_id = ? AND name = ?"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
