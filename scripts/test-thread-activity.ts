// Recent-activity ordering test: the Faces wall puts pinned Faces
// first, then the most recently active, with never-talked-with
// Faces keeping their roster place.
//
//   1. GET /api/threads/activity is empty for a fresh account and
//      400 with no account id.
//   2. Conversations order by their newest message in either
//      direction (a Face that wrote first rises too), by message
//      id when timestamps tie, with counts and the newest time —
//      and no message words in the answer.
//   3. A stored name that is no longer a Face is left out; another
//      account's activity never surfaces; deleting a conversation
//      takes it out of the order; the account data export carries
//      the same activity list.
//   4. The client's own byPinThenActivity, lifted from main.ts and
//      run for real: pinned first, recent inside each group,
//      never-talked-with last in roster order.
//   5. Wiring: the API call, the wall using the sort, activity
//      reloaded with state, on returning to Faces and on switching
//      to the Faces tab, no polling, SW cache v106.
//
// Run: bun scripts/test-thread-activity.ts (spawns the real server
// on :3153 against a throwaway DATA_DIR; no network, no brain).

import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const APP_PORT = 3153;
const DATA_DIR = "/tmp/prism-thread-activity-test";
const ACCOUNT = "acc_activitytest012345";
const OTHER = "acc_activityother01234";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? " — " + detail : ""}`); }
}
async function startApp() {
  const proc = Bun.spawn(["bun", "src/server.ts"], {
    cwd: ROOT, env: { ...process.env, PORT: String(APP_PORT), DATA_DIR },
    stdout: "ignore", stderr: "pipe",
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://localhost:${APP_PORT}/healthz`); if (r.ok) return proc; } catch {}
    await Bun.sleep(200);
  }
  throw new Error(`app did not come up: ${await new Response(proc.stderr as any).text().catch(() => "")}`);
}
function seed(accountId: string, photon: string, role: string, content: string, at: string) {
  const db = new Database(join(DATA_DIR, "app.db"));
  db.query(`INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?,?,?,?,?)`)
    .run(accountId, photon, role, content, at);
  db.query(`INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?,?,?,?) ON CONFLICT(account_id, photon) DO UPDATE SET updated_at=excluded.updated_at`)
    .run(accountId, photon, at, at);
  db.close();
}
async function activity(accountId: string | null): Promise<any> {
  const url = `http://localhost:${APP_PORT}/api/threads/activity${accountId ? `?accountId=${accountId}` : ""}`;
  const res = await fetch(url);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const names = (r: any) => (r.body?.activity || []).map((x: any) => x.name);

await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp();
try {
  const st = await fetch(`http://localhost:${APP_PORT}/api/state?accountId=${ACCOUNT}`);
  check("seed: account state loads", st.ok);
  const empty = await activity(ACCOUNT);
  check("empty: fresh account, no activity", empty.status === 200 && empty.body?.ok && empty.body.activity.length === 0, JSON.stringify(empty));
  check("missing account: 400", (await activity(null)).status === 400);

  seed(ACCOUNT, "Prism", "user", "secret-prism-words", "2026-12-10T10:00:00.000Z");
  seed(ACCOUNT, "Mabel", "assistant", "secret-mabel-words", "2026-12-11T10:00:00.000Z");
  seed(ACCOUNT, "Juniper", "user", "secret-juniper-words", "2026-12-11T10:00:00.000Z"); // same instant, landed later
  let r = await activity(ACCOUNT);
  check("order: newest first, id breaks a timestamp tie",
    JSON.stringify(names(r)) === JSON.stringify(["Juniper", "Mabel", "Prism"]), JSON.stringify(r.body));
  check("no message words leave through activity", !JSON.stringify(r.body).includes("secret-"));

  // A Face writing first (proactive) rises; counts and time follow.
  seed(ACCOUNT, "Prism", "assistant", "secret-proactive", "2026-12-12T01:00:00.000Z");
  r = await activity(ACCOUNT);
  check("proactive: assistant message raises the Face", names(r)[0] === "Prism", JSON.stringify(r.body));
  check("count and last_at are the newest message's",
    r.body.activity[0].messageCount === 2 && r.body.activity[0].last_at === "2026-12-12T01:00:00.000Z", JSON.stringify(r.body.activity[0]));

  seed(ACCOUNT, "NotAFace", "user", "secret-gone", "2026-12-12T02:00:00.000Z");
  seed(OTHER, "Hazel", "user", "secret-other", "2026-12-12T03:00:00.000Z");
  r = await activity(ACCOUNT);
  check("unknown stored name left out", !names(r).includes("NotAFace"));
  check("isolation: other account absent here", !names(r).includes("Hazel"));
  check("isolation: other account sees only its own",
    JSON.stringify(names(await activity(OTHER))) === JSON.stringify(["Hazel"]));

  const exp = await (await fetch(`http://localhost:${APP_PORT}/api/account/export?accountId=${ACCOUNT}`)).json() as any;
  check("export carries threadActivity in the same order",
    JSON.stringify((exp.threadActivity || []).map((x: any) => x.name)) === JSON.stringify(names(r)), JSON.stringify(exp.threadActivity));

  const del = await fetch(`http://localhost:${APP_PORT}/api/threads/Prism/delete`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: ACCOUNT }),
  });
  check("delete conversation answers ok", del.ok, String(del.status));
  check("deleted conversation leaves the order", !names(await activity(ACCOUNT)).includes("Prism"));

  // The client's real sort, lifted from main.ts and run.
  const main = readFileSync(join(ROOT, "client/main.ts"), "utf8");
  const api = readFileSync(join(ROOT, "client/api.ts"), "utf8");
  const sw = readFileSync(join(ROOT, "public/sw.js"), "utf8");
  const start = main.indexOf("function byPinThenActivity");
  const fn = main.slice(start, main.indexOf("\n}\n", start) + 3);
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(
    `let threadActivityNames = ["Mabel","Prism","Juniper"];\nconst isPinnedFace = (n) => n === "Juniper" || n === "Willa";\n${fn}\nglobalThis.__sort = byPinThenActivity;`).toString();
  eval(js);
  const roster = ["Prism", "Juniper", "Encore", "Mabel", "Hazel", "Willa"].map((name) => ({ name }));
  const sorted = (globalThis as any).__sort(roster).map((x: any) => x.name);
  check("sort: pinned first (recent before never), then recent, then roster",
    JSON.stringify(sorted) === JSON.stringify(["Juniper", "Willa", "Mabel", "Prism", "Encore", "Hazel"]), JSON.stringify(sorted));
  check("sort: input roster not mutated", roster[0].name === "Prism" && roster[3].name === "Mabel");

  check("wiring: api.threadActivity", api.includes("/api/threads/activity?accountId="));
  check("wiring: wall uses the sort", main.includes("byPinThenActivity(chatableFaces())"));
  check("wiring: activity loads with state", /await loadPinnedFaces\(\);\s*\n\s*await loadThreadActivity\(\);/.test(main));
  check("wiring: returning to Faces reloads before wall settles",
    main.split('action === "back-to-front"')[1]?.slice(0, 600).includes("loadThreadActivity()") === true);
  check("wiring: Faces tab switch reloads", main.includes('if (tab === "chat")\n        loadThreadActivity()'));
  check("wiring: re-render only while still at the wall",
    (main.match(/if \(tab === "chat" && !activePhoton\) render\(\);/g) || []).length >= 2);
  check("wiring: no activity polling", !/setInterval\([^)]*loadThreadActivity/.test(main));
  check("wiring: nothing new drawn on a tile", !main.includes("face-tile-activity") && !main.includes("last_at"));
  check("SW cache v106", sw.includes('const CACHE = "prism5-v106";'));
} finally {
  proc.kill();
}
console.log(`\nthread-activity: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
