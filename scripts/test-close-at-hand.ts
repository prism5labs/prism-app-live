// Close at hand (Dec 13, 2026): an owner of several builds keeps
// the Faces they use most on the Faces wall itself.
//
// This runs the real server against a throwaway database with every
// AI key blanked, exercises the account-scoped routes, proves the
// sign-in migration carries the shortlist, and then boots the built
// client in jsdom against that same server to walk the wall: empty
// shortlist, All Faces, keep, remove, and the Faces tab landing
// close at hand again.
//
// Run: bun run build:client && bun scripts/test-close-at-hand.ts

import { Database } from "bun:sqlite";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const ROOT = join(import.meta.dir, "..");
const PORT = 3164;
const BASE = `http://localhost:${PORT}`;
const DIR = "/tmp/prism-close-at-hand-test";
const MINE = "acc_closeathandmine0123";
const OTHER = "acc_closeathandother012";
const WALL = "acc_closeathandwall0123";

let pass = 0;
let fail = 0;
function expect(name: string, cond: boolean, detail = "") {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? "  ok  " : "  FAIL"} ${name}${cond || !detail ? "" : ` — ${detail}`}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(BASE + path, init);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const listFor = (id: string) => call(`/api/close-at-hand?accountId=${id}`);
function verb(id: string | null, name: string, v: string) {
  return call(`/api/threads/${name}/${v}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(id ? { accountId: id } : {}),
  });
}
function dbRun(sql: string, ...args: any[]) {
  const db = new Database(join(DIR, "app.db"));
  db.query(sql).run(...args);
  db.close();
}
const grant = (id: string, kind: string, ref: string) =>
  dbRun(
    "INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, ?, ?, ?)",
    id, kind, ref, new Date().toISOString(),
  );

rmSync(DIR, { recursive: true, force: true });
const server = Bun.spawn(["bun", "src/server.ts"], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), DATA_DIR: DIR,
    ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "",
    ELEVENLABS_API_KEY: "", BRAVE_SEARCH_API_KEY: "",
  },
  stdout: "ignore", stderr: "pipe",
});

try {
  let up = false;
  for (let i = 0; i < 75 && !up; i++) {
    try { up = (await fetch(`${BASE}/healthz`)).ok; } catch { await sleep(200); }
  }
  expect("server comes up with AI keys blanked", up);

  for (const id of [MINE, OTHER, WALL]) await call(`/api/state?accountId=${id}`);
  grant(MINE, "photon", "Prism");
  grant(MINE, "photon", "Juniper");
  grant(MINE, "atom", "Mabel");

  // ---- Routes ----
  const empty = await listFor(MINE);
  expect("list starts empty", empty.status === 200 && same(empty.body.closeAtHand, []));

  const unowned = await verb(MINE, "Encore", "keep-close");
  expect("an unowned Face cannot be kept", unowned.status === 403 && unowned.body.error === "not_owned",
    `${unowned.status} ${JSON.stringify(unowned.body)}`);
  expect("the refused keep stored nothing", same((await listFor(MINE)).body.closeAtHand, []));

  const k1 = await verb(MINE, "Prism", "keep-close");
  expect("keeping a Supernova answers kept", k1.status === 200 && k1.body.closeAtHand === true && same(k1.body.closeAtHandFaces, ["Prism"]));
  const k2 = await verb(MINE, "Mabel", "keep-close");
  expect("keeping a Nova joins the same shortlist", k2.status === 200 && same(k2.body.closeAtHandFaces, ["Prism", "Mabel"]));
  const again = await verb(MINE, "Prism", "keep-close");
  expect("keeping twice neither duplicates nor reorders", same(again.body.closeAtHandFaces, ["Prism", "Mabel"]));

  for (const v of ["keep-close", "remove-close"]) {
    const r = await verb(MINE, "Nobody", v);
    expect(`unknown name is a 400 on ${v}`, r.status === 400 && r.body.error === "unknown photon");
  }
  expect("missing account is a 400 on the list", (await call("/api/close-at-hand")).status === 400);
  expect("missing account is a 400 on keep", (await verb(null, "Prism", "keep-close")).status === 400);
  expect("missing account is a 400 on remove", (await verb(null, "Prism", "remove-close")).status === 400);

  expect("another account sees an empty shortlist", same((await listFor(OTHER)).body.closeAtHand, []));
  await verb(OTHER, "Prism", "remove-close");
  expect("another account's remove touches nothing here",
    same((await listFor(MINE)).body.closeAtHand, ["Prism", "Mabel"]));
  grant(OTHER, "photon", "Juniper");
  await verb(OTHER, "Juniper", "keep-close");
  expect("each account keeps its own Faces",
    same((await listFor(OTHER)).body.closeAtHand, ["Juniper"]) &&
    same((await listFor(MINE)).body.closeAtHand, ["Prism", "Mabel"]));

  const byHeader = await call("/api/close-at-hand", { headers: { "x-account-id": MINE } });
  expect("the account id also arrives by header", same(byHeader.body.closeAtHand, ["Prism", "Mabel"]));

  const exported = await call(`/api/account/export?accountId=${MINE}`);
  expect("the account export carries the shortlist",
    same(exported.body.closeAtHandFaces, ["Prism", "Mabel"]), JSON.stringify(exported.body.closeAtHandFaces));
  const otherExport = await call(`/api/account/export?accountId=${OTHER}`);
  expect("the export never carries another account's Faces",
    same(otherExport.body.closeAtHandFaces, ["Juniper"]));

  // Deleting a conversation is not un-keeping the Face.
  const now = new Date().toISOString();
  dbRun("INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, 'Prism', 'assistant', 'A word.', ?)", MINE, now);
  dbRun("INSERT OR IGNORE INTO threads (account_id, photon, created_at, updated_at) VALUES (?, 'Prism', ?, ?)", MINE, now, now);
  await verb(MINE, "Prism", "delete");
  expect("deleting the conversation leaves the Face close at hand",
    same((await listFor(MINE)).body.closeAtHand, ["Prism", "Mabel"]));

  const removed = await verb(MINE, "Prism", "remove-close");
  expect("removing answers not kept", removed.body.closeAtHand === false && same(removed.body.closeAtHandFaces, ["Mabel"]));
  const removedAgain = await verb(MINE, "Prism", "remove-close");
  expect("removing again is a clean no-op", removedAgain.status === 200 && same(removedAgain.body.closeAtHandFaces, ["Mabel"]));

  // ---- Sign-in migration, in a child process on its own database ----
  const migDir = "/tmp/prism-close-at-hand-migration";
  rmSync(migDir, { recursive: true, force: true });
  const mig = Bun.spawnSync(["bun", "-e", `
    const db = await import(${JSON.stringify(join(ROOT, "src/server/db.ts"))});
    const auth = await import(${JSON.stringify(join(ROOT, "src/server/auth.ts"))});
    db.getOrCreateAccount("acc_closefrom0123456789");
    db.getOrCreateAccount("acc_closeto012345678901");
    db.keepFaceCloseAtHand("acc_closefrom0123456789", "Prism");
    db.keepFaceCloseAtHand("acc_closefrom0123456789", "Mabel");
    db.keepFaceCloseAtHand("acc_closeto012345678901", "Mabel");
    auth.migrateAccount("acc_closefrom0123456789", "acc_closeto012345678901");
    console.log(JSON.stringify({
      to: db.listCloseAtHandFaces("acc_closeto012345678901").sort(),
      from: db.listCloseAtHandFaces("acc_closefrom0123456789"),
    }));
  `], { cwd: ROOT, env: { ...process.env, DATA_DIR: migDir, ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "" } });
  const migOut = mig.stdout.toString().trim().split("\n").pop() || "";
  let migBody: any = null;
  try { migBody = JSON.parse(migOut); } catch {}
  expect("sign-in migration carries the shortlist, clashes merged",
    mig.exitCode === 0 && same(migBody?.to, ["Mabel", "Prism"]) && same(migBody?.from, []),
    `${mig.exitCode} ${migOut} ${mig.stderr.toString().slice(0, 200)}`);

  // ---- The wall itself, built client against this server ----
  grant(WALL, "photon", "Prism");
  grant(WALL, "photon", "Juniper");
  grant(WALL, "atom", "Mabel");
  // Juniper pinned; Mabel talked with most recently, Prism earlier;
  // one unread word from Mabel, so badge and list must survive.
  await verb(WALL, "Juniper", "pin");
  dbRun("INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, 'Prism', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z')", WALL);
  dbRun("INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, 'Mabel', '2026-12-12T00:00:00.000Z', '2026-12-12T00:00:00.000Z')", WALL);
  dbRun("INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, 'Mabel', 'assistant', 'While you were away.', '2026-12-12T00:00:00.000Z')", WALL);

  const dom = new JSDOM(readFileSync(join(ROOT, "public/index.html"), "utf8"), {
    url: `${BASE}/`, runScripts: "outside-only", pretendToBeVisual: true,
  });
  const w: any = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  w.scrollTo = () => {};
  w.fetch = (input: any, init: any = {}) => {
    const { signal, ...rest } = init; // jsdom realm signal, Bun fetch
    return fetch(new URL(String(input), BASE), rest);
  };
  w.localStorage.setItem("prism5.accountId", WALL);
  w.eval(readFileSync(join(ROOT, "public/main.js"), "utf8"));
  await sleep(900);

  const q = (s: string) => w.document.querySelector(s);
  const qa = (s: string) => [...w.document.querySelectorAll(s)];
  const tiles = () => qa("#view .face-tile").map((e: any) => e.dataset.photon);
  const tap = async (s: string) => {
    const el = q(s);
    if (!el) throw new Error(`nothing to tap: ${s}`);
    el.click();
    await sleep(350);
  };

  expect("three tabs, Faces Store You",
    same(qa("#nav .nav-btn").map((b: any) => b.textContent.trim()), ["Faces", "Store", "You"]));
  expect("empty shortlist: the current wall, pinned first then recent",
    same(tiles(), ["Juniper", "Mabel", "Prism"]), tiles().join(","));
  expect("empty shortlist: no section word, no pills on the wall",
    !q("#view .faces-section-title") && !q("#view .close-at-hand-btn"));
  expect("empty shortlist: one plain Close at hand row under the wall",
    (q('#view [data-action="faces-all"]')?.textContent || "").includes("Close at hand"));
  expect("the unread badge stands", !!q("#view .face-tile-unread"));
  expect("the unread list stands in the overflow",
    (q("#unread-conversations")?.textContent || "").includes("While you were away."));
  expect("no price anywhere on the wall", !/\$\d/.test(q("#view").textContent));

  await tap('#view [data-action="faces-all"]');
  expect("All Faces shows the entire owned lot in wall order",
    same(tiles(), ["Juniper", "Mabel", "Prism"]) &&
    (q("#view .faces-section-title")?.textContent || "") === "All Faces", tiles().join(","));
  expect("every owned Face carries one keep pill, outside its tile",
    qa('#view [data-action="keep-close-face"]').length === 3 &&
    qa("#view .face-tile .close-at-hand-btn").length === 0);
  expect("portraits in All Faces still talk directly",
    qa('#view .face-tile[data-action="open-face"]').length === 3);

  await tap('#view [data-action="keep-close-face"][data-photon="Prism"]');
  await tap('#view [data-action="keep-close-face"][data-photon="Juniper"]');
  expect("kept Faces offer removal, the rest still offer keeping",
    qa('#view [data-action="remove-close-face"]').length === 2 &&
    qa('#view [data-action="keep-close-face"]').length === 1);
  expect("keeping persisted on the server",
    same((await listFor(WALL)).body.closeAtHand, ["Prism", "Juniper"]));

  // Leave and come back by the tab: only the kept portraits.
  await tap('#nav [data-tab="store"]');
  await tap('#nav [data-tab="chat"]');
  await sleep(400);
  expect("the Faces tab opens only the kept portraits, pinned first",
    same(tiles(), ["Juniper", "Prism"]), tiles().join(","));
  expect("the shortlist says its name and offers plain All Faces",
    (q("#view .faces-section-title")?.textContent || "") === "Close at hand" &&
    (q('#view [data-action="faces-all"]')?.textContent || "").includes("All Faces"));
  expect("no pills on the shortlist wall", !q("#view .close-at-hand-btn"));
  expect("the unread list still stands while Mabel is off the wall",
    (q("#unread-conversations")?.textContent || "").includes("While you were away."));

  await tap('#view [data-action="faces-all"]');
  expect("All Faces again holds everyone owned", same(tiles(), ["Juniper", "Mabel", "Prism"]));
  expect("Mabel's unread badge is back with her portrait", !!q("#view .face-tile-unread"));
  await tap('#view [data-action="remove-close-face"][data-photon="Prism"]');
  await tap('#view [data-action="faces-close-at-hand"]');
  expect("removing one leaves the other close at hand", same(tiles(), ["Juniper"]), tiles().join(","));

  // One tap from the shortlist wall talks (Mabel, a Nova, needs no
  // first-time customizing; keep her, then tap her portrait).
  await tap('#view [data-action="faces-all"]');
  await tap('#view [data-action="keep-close-face"][data-photon="Mabel"]');
  await tap('#view [data-action="faces-close-at-hand"]');
  await tap('#view .face-tile[data-photon="Mabel"]');
  await sleep(400);
  expect("one tap on a kept portrait opens the conversation", !!q("#chat-form"));

  // Emptying the shortlist restores the wall as it was.
  await verb(WALL, "Juniper", "remove-close");
  await verb(WALL, "Mabel", "remove-close");
  await tap('#nav [data-tab="chat"]');
  await sleep(400);
  expect("an emptied shortlist is the current wall again",
    same(tiles(), ["Juniper", "Mabel", "Prism"]) && !q("#view .faces-section-title"), tiles().join(","));

  // A name no longer owned cannot hold the wall hostage.
  dbRun("INSERT OR IGNORE INTO close_at_hand_faces (account_id, photon, created_at) VALUES (?, 'Encore', ?)",
    WALL, new Date().toISOString());
  await tap('#nav [data-tab="store"]');
  await tap('#nav [data-tab="chat"]');
  await sleep(400);
  expect("a shortlist of only unowned names leaves the wall unchanged",
    same(tiles(), ["Juniper", "Mabel", "Prism"]), tiles().join(","));

  // ---- Wiring that a render cannot show ----
  const main = readFileSync(join(ROOT, "client/main.ts"), "utf8");
  const css = readFileSync(join(ROOT, "public/styles.css"), "utf8");
  expect("no polling for the shortlist", !/setInterval/.test(main));
  expect("rounded pill, full touch target",
    css.includes(".close-at-hand-btn") && css.includes("border-radius: 999px"));
  expect("SW bumped one step to v112",
    readFileSync(join(ROOT, "public/sw.js"), "utf8").includes('const CACHE = "prism5-v112";'));
  expect("nothing of the other house here", !/loremaster/i.test(main.slice(main.indexOf("Close at hand (Dec 13"), main.indexOf("Close at hand (Dec 13") + 4000)));
} finally {
  server.kill();
  await server.exited.catch(() => {});
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
