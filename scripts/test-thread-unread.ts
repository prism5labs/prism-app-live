// Unread-conversations test: assistant messages the owner has not
// seen count per Face, opening a conversation marks it read, and
// history that predates the feature never arrives as unread.
//
//   1. Counts: only assistant messages count, newest activity first,
//      with a total; the owner's own messages never add a badge.
//   2. Mark read: clears that Face only, is idempotent, an empty
//      conversation is a clean no-op, and a later assistant message
//      counts again from one.
//   3. Isolation and errors: another account's counts and markers
//      never touch this one's, a stale unknown name never appears,
//      a missing account is a 400 on both routes, an unknown name
//      is a 400, and the account id also arrives by header.
//   4. The account export carries the markers, and deleting a
//      conversation clears its marker with its messages.
//   5. Upgrade: a database holding messages but no thread_reads
//      table boots with everything read, and only a message that
//      lands afterwards counts.
//   6. The client carries the API, the Faces-wall badge with its
//      spoken label, marking seen on open and after a reply, and
//      the marker table rides account migration.
//
// Run: bun scripts/test-thread-unread.ts (spawns the real server on
// :3151 and :3152 against throwaway DATA_DIRs; no network, no brain).

import { mkdir, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const ACCOUNT = "acc_unreadtest0123456";
const OTHER = "acc_unreadother012345";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`);
  }
}

async function startApp(port: number, dataDir: string) {
  const proc = Bun.spawn(["bun", "src/server.ts"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdout: "ignore",
    stderr: "pipe",
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://localhost:${port}/healthz`);
      if (r.ok) return proc;
    } catch {
      // not up yet
    }
    await Bun.sleep(200);
  }
  const errText = await new Response(proc.stderr as any).text().catch(() => "");
  throw new Error(`app did not come up: ${errText.slice(0, 1000)}`);
}

function seedMessage(dataDir: string, accountId: string, photon: string, role: string, content: string): number {
  const db = new Database(join(dataDir, "app.db"));
  const now = new Date().toISOString();
  const info = db
    .query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(accountId, photon, role, content, now);
  db.query(
    `INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(accountId, photon, now, now);
  db.close();
  return Number(info.lastInsertRowid);
}

async function unread(port: number, accountId: string | null): Promise<any> {
  const res = await fetch(
    `http://localhost:${port}/api/threads/unread${accountId ? `?accountId=${accountId}` : ""}`,
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function markRead(port: number, accountId: string | null, name: string, byHeader = false): Promise<any> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  let body: Record<string, string> = {};
  if (accountId) {
    if (byHeader) headers["x-account-id"] = accountId;
    else body = { accountId };
  }
  const res = await fetch(`http://localhost:${port}/api/threads/${name}/read`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const PORT = 3151;
const DATA_DIR = "/tmp/prism-thread-unread-test";
await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp(PORT, DATA_DIR);
try {
  const st = await fetch(`http://localhost:${PORT}/api/state?accountId=${ACCOUNT}`);
  check("seed: account state loads", st.ok);
  const stOther = await fetch(`http://localhost:${PORT}/api/state?accountId=${OTHER}`);
  check("seed: other account state loads", stOther.ok);

  const empty = await unread(PORT, ACCOUNT);
  check(
    "list: initially empty with total zero",
    empty.status === 200 && empty.body?.ok === true && empty.body.unread.length === 0 && empty.body.total === 0,
    JSON.stringify(empty.body),
  );

  seedMessage(DATA_DIR, ACCOUNT, "Prism", "user", "Anything for me?");
  seedMessage(DATA_DIR, ACCOUNT, "Prism", "assistant", "While you were away: one.");
  const prismNewest = seedMessage(DATA_DIR, ACCOUNT, "Prism", "assistant", "While you were away: two.");
  seedMessage(DATA_DIR, ACCOUNT, "Mabel", "assistant", "A quiet check-in.");
  seedMessage(DATA_DIR, OTHER, "Prism", "assistant", "Nobody else's briefing.");
  seedMessage(DATA_DIR, ACCOUNT, "Ghost", "assistant", "A stale name the chat no longer knows.");

  const list = await unread(PORT, ACCOUNT);
  check(
    "list: assistant messages only, newest activity first, stale name filtered",
    list.status === 200 &&
      JSON.stringify(list.body.unread) === JSON.stringify([{ name: "Mabel", count: 1 }, { name: "Prism", count: 2 }]),
    JSON.stringify(list.body),
  );
  check("list: total is three", list.body.total === 3, JSON.stringify(list.body));

  seedMessage(DATA_DIR, ACCOUNT, "Prism", "user", "My own words never badge.");
  const afterUser = await unread(PORT, ACCOUNT);
  check(
    "list: the owner's own message adds nothing",
    afterUser.body.total === 3 && afterUser.body.unread.find((x: any) => x.name === "Prism")?.count === 2,
    JSON.stringify(afterUser.body),
  );

  const other = await unread(PORT, OTHER);
  check(
    "isolation: the other account sees only its own one",
    JSON.stringify(other.body.unread) === JSON.stringify([{ name: "Prism", count: 1 }]),
    JSON.stringify(other.body),
  );
  await markRead(PORT, OTHER, "Prism");
  const stillMine = await unread(PORT, ACCOUNT);
  check("isolation: the other account marking read clears nothing here", stillMine.body.total === 3, JSON.stringify(stillMine.body));

  const marked = await markRead(PORT, ACCOUNT, "Prism");
  check(
    "read: clears that Face only and reports the marker past its newest assistant message",
    marked.status === 200 && marked.body.ok === true && marked.body.lastReadMessageId > prismNewest &&
      JSON.stringify(marked.body.unread) === JSON.stringify([{ name: "Mabel", count: 1 }]),
    JSON.stringify(marked.body),
  );
  const again = await markRead(PORT, ACCOUNT, "Prism");
  check(
    "read: marking again is the same marker",
    again.status === 200 && again.body.lastReadMessageId === marked.body.lastReadMessageId,
    JSON.stringify(again.body),
  );

  seedMessage(DATA_DIR, ACCOUNT, "Prism", "assistant", "One more, after the marker.");
  const recount = await unread(PORT, ACCOUNT);
  check(
    "read: a later assistant message counts again from one",
    recount.body.unread.find((x: any) => x.name === "Prism")?.count === 1 && recount.body.total === 2,
    JSON.stringify(recount.body),
  );

  const emptyThread = await markRead(PORT, ACCOUNT, "Ruby");
  check(
    "read: an empty conversation is a clean no-op",
    emptyThread.status === 200 && emptyThread.body.lastReadMessageId === 0,
    JSON.stringify(emptyThread.body),
  );
  const byHeader = await markRead(PORT, ACCOUNT, "Mabel", true);
  check(
    "read: the account id also arrives by header",
    byHeader.status === 200 && !byHeader.body.unread.some((x: any) => x.name === "Mabel"),
    JSON.stringify(byHeader.body),
  );

  check("errors: missing account on list is a 400", (await unread(PORT, null)).status === 400);
  check("errors: missing account on read is a 400", (await markRead(PORT, null, "Prism")).status === 400);
  const unknown = await markRead(PORT, ACCOUNT, "Nobody");
  check("errors: an unknown name is a 400", unknown.status === 400, JSON.stringify(unknown.body));
  const afterErrors = await unread(PORT, ACCOUNT);
  check("errors: nothing changed", afterErrors.body.total === 1, JSON.stringify(afterErrors.body));

  const expRes = await fetch(`http://localhost:${PORT}/api/account/export?accountId=${ACCOUNT}`);
  const exp = await expRes.json();
  check(
    "export: the markers ride the account data export",
    expRes.ok && Array.isArray(exp.threadReads) &&
      exp.threadReads.some((x: any) => x.name === "Prism" && x.last_read_message_id === marked.body.lastReadMessageId) &&
      exp.threadReads.some((x: any) => x.name === "Mabel"),
    JSON.stringify(exp.threadReads),
  );

  const del = await fetch(`http://localhost:${PORT}/api/threads/Prism/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: ACCOUNT }),
  });
  check("delete: conversation deletes", del.ok);
  const afterDelete = await unread(PORT, ACCOUNT);
  check("delete: its unread is gone", afterDelete.body.total === 0, JSON.stringify(afterDelete.body));
  const exp2 = await (await fetch(`http://localhost:${PORT}/api/account/export?accountId=${ACCOUNT}`)).json();
  check(
    "delete: its marker is cleared, the other Face's stays",
    !exp2.threadReads.some((x: any) => x.name === "Prism") && exp2.threadReads.some((x: any) => x.name === "Mabel"),
    JSON.stringify(exp2.threadReads),
  );
} finally {
  proc.kill();
}

// Upgrade: messages on disk, no thread_reads table yet.
const UPORT = 3152;
const UDIR = "/tmp/prism-thread-unread-upgrade-test";
await rm(UDIR, { recursive: true, force: true });
await mkdir(UDIR, { recursive: true });
{
  const db = new Database(join(UDIR, "app.db"));
  db.exec(`CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id TEXT NOT NULL, photon TEXT NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE threads (account_id TEXT NOT NULL, photon TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (account_id, photon));`);
  const now = new Date().toISOString();
  for (const [role, content] of [["user", "old"], ["assistant", "old reply"], ["assistant", "older briefing"]] as const)
    db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`).run(ACCOUNT, "Prism", role, content, now);
  db.close();
}
const uproc = await startApp(UPORT, UDIR);
try {
  const booted = await unread(UPORT, ACCOUNT);
  check(
    "upgrade: pre-feature history boots read, no wall of badges",
    booted.status === 200 && booted.body.total === 0 && booted.body.unread.length === 0,
    JSON.stringify(booted.body),
  );
  seedMessage(UDIR, ACCOUNT, "Prism", "assistant", "The first briefing after the feature.");
  const after = await unread(UPORT, ACCOUNT);
  check(
    "upgrade: only the message that lands afterwards counts",
    JSON.stringify(after.body.unread) === JSON.stringify([{ name: "Prism", count: 1 }]),
    JSON.stringify(after.body),
  );
} finally {
  uproc.kill();
}

const api = readFileSync(join(ROOT, "client/api.ts"), "utf8");
const main = readFileSync(join(ROOT, "client/main.ts"), "utf8");
const css = readFileSync(join(ROOT, "public/styles.css"), "utf8");
const auth = readFileSync(join(ROOT, "src/server/auth.ts"), "utf8");
check("client: api carries both routes", api.includes("/api/threads/unread") && api.includes("/read`"));
check("client: the Faces tile carries the badge", main.includes('class="face-tile-unread"') && main.includes("unreadForName(name)"));
check("client: the badge is spoken in the tile label", main.includes('unread ${unread === 1 ? "message" : "messages"}'));
check("client: opening a conversation marks it seen", main.includes("if (r && r.ok && activePhoton === name) await markThreadSeen(name);"));
check("client: a reply in front of the owner is seen", main.includes("The reply landed in front of the owner"));
check("client: counts load with state and on return to Faces", main.includes("await loadThreadUnread();") && main.includes("loadThreadUnread().then"));
check("client: the badge is styled", css.includes(".face-tile-unread {"));
check("server: markers ride account migration", auth.includes('"thread_reads",'));

console.log(`\n${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
