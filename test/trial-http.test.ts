// The instant 14-day free trial over real HTTP (Jan 1, 2027).
//
// HTTP-level harness, following test/message-edit-http.test.ts: the
// actual server, spawned on a loopback port it picks itself, against
// a throwaway DATA_DIR, with every AI, payment, mail and messaging
// key blanked in its environment. A signed-in account is made the
// way the server sees one: a google_identities row seeded straight
// into the throwaway database (the OAuth round trip itself is the
// auth suite's ground, not this one's). With no brain key set, a
// chat that PASSES the ownership gate answers brain_not_connected —
// that answer, not a reply, is the observable proof the gate opened;
// a chat the gate refuses answers not_owned (or trial_expired, once
// the trial's 14 days have run). Time travel is done by restamping
// trial_started_at in the database, never by waiting.

import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-trial-http-"));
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
const GUEST = "testacct-trialguest";
const ACC = "testacct-trialmain1";
const ATOM_ACC = "testacct-trialatom1";
const now = new Date().toISOString();
const DAY = 24 * 60 * 60 * 1000;
const REMINDER_TEXT = "Your free trial ends in 3 days — it stops on day 14 unless you say go";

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
const getState = (acc: string) => call("GET", `/api/state?accountId=${acc}`);
const startTrial = (acc: string, photon: string) =>
  call("POST", "/api/trial/start", { accountId: acc, photon });
const chat = (acc: string, photon: string) =>
  call("POST", "/api/chat", { accountId: acc, photon, message: "Hello — is anyone there?" });

function seedIdentity(acc: string, sub: string): void {
  db.query(
    `INSERT INTO google_identities (google_sub, account_id, email, name, refresh_token, created_at, last_signin_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`,
  ).run(sub, acc, `${acc}@example.test`, "Trial Tester", now, now);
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
  db = new Database(join(dataDir, "app.db"));
  // Create the account rows the way a first state read does, then
  // link two of them to Google identities.
  await getState(GUEST);
  await getState(ACC);
  await getState(ATOM_ACC);
  seedIdentity(ACC, "sub-trial-main");
  seedIdentity(ATOM_ACC, "sub-trial-atom");
});

afterAll(() => {
  server?.kill();
});

describe("trial start gate", () => {
  test("a guest cannot start a trial", async () => {
    const r = await startTrial(GUEST, "Prism");
    expect(r.status).toBe(403);
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toBe("signin_required");
    const s = await getState(GUEST);
    expect(s.body.trial.started).toBe(false);
  });

  test("an unknown assistant is refused", async () => {
    const r = await startTrial(ACC, "Nobody");
    expect(r.status).toBe(400);
    const s = await getState(ACC);
    expect(s.body.trial.started).toBe(false);
  });
});

describe("trial lifecycle", () => {
  let startedAtMs = 0;

  test("start: one tap on a signed-in account starts the trial", async () => {
    const before = Date.now();
    const r = await startTrial(ACC, "Prism");
    const after = Date.now();
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.trial.started).toBe(true);
    expect(r.body.trial.photon).toBe("Prism");
    expect(r.body.trial.active).toBe(true);
    expect(r.body.trial.daysLeft).toBe(14);
    startedAtMs = Date.parse(r.body.trial.startedAt);
    expect(startedAtMs).toBeGreaterThanOrEqual(before - 1000);
    expect(startedAtMs).toBeLessThanOrEqual(after + 1000);
    // The end is exactly 14 days after the start.
    expect(Date.parse(r.body.trial.endsAt) - startedAtMs).toBe(14 * DAY);
    // The standard meter stands: a trial is not Upkeep.
    expect(r.body.trial.active).toBe(true);
    expect(r.body.upkeep).toBe(false);
    expect(r.body.freeCode).toBe(false);
    expect(r.body.meter.unlimited).toBe(false);
    expect(r.body.meter.limit).toBe(300);
  });

  test("the day-11 reminder is written at start, in-app only", async () => {
    const rows = db
      .query(`SELECT text, remind_at, done FROM reminders WHERE account_id = ?`)
      .all(ACC) as { text: string; remind_at: string; done: number }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe(REMINDER_TEXT);
    expect(rows[0].done).toBe(0);
    const remindMs = Date.parse(rows[0].remind_at);
    expect(remindMs - startedAtMs).toBeGreaterThanOrEqual(11 * DAY - 60_000);
    expect(remindMs - startedAtMs).toBeLessThanOrEqual(11 * DAY + 60_000);
  });

  test("the reminder surfaces in the notifications feed when due", async () => {
    db.query(`UPDATE reminders SET remind_at = ? WHERE account_id = ?`)
      .run(new Date(Date.now() - 60_000).toISOString(), ACC);
    const check = await call("POST", "/api/proactive/check", { accountId: ACC });
    expect(check.status).toBe(200);
    const feed = await call("GET", `/api/notifications?accountId=${ACC}`);
    const titles = (feed.body.notifications || []).map((n: any) => n.title);
    expect(titles).toContain(REMINDER_TEXT);
  });

  test("active access: the trial assistant chats, others stay shut", async () => {
    const own = await chat(ACC, "Prism");
    expect(own.body.error).toBe("brain_not_connected");
    const other = await chat(ACC, "Juniper");
    expect(other.body.error).toBe("not_owned");
    const guest = await chat(GUEST, "Prism");
    expect(guest.body.error).toBe("not_owned");
    // The thread read agrees the trial assistant is the owned one.
    const thread = await call("GET", `/api/threads/Prism?accountId=${ACC}`);
    expect(thread.body.owned).toBe(true);
  });

  test("a second trial is refused, on any assistant", async () => {
    const r = await startTrial(ACC, "Juniper");
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toBe("trial_used");
    const s = await getState(ACC);
    expect(s.body.trial.photon).toBe("Prism");
  });

  test("day 14: the trial stops, with the approved words, and nothing is deleted", async () => {
    db.query(`UPDATE accounts SET trial_started_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 15 * DAY).toISOString(), ACC);
    const s = await getState(ACC);
    expect(s.body.trial.started).toBe(true);
    expect(s.body.trial.active).toBe(false);
    expect(s.body.trial.daysLeft).toBe(0);
    expect(s.body.trial.photon).toBe("Prism");
    const r = await chat(ACC, "Prism");
    expect(r.body.error).toBe("trial_expired");
    expect(r.body.message).toBe(
      "Your 14 days are up — Prism has stopped, and everything from your trial is still here. Keep Prism from the Store whenever you're ready.",
    );
    // A fresh start is still refused after expiry: one trial, ever.
    const again = await startTrial(ACC, "Prism");
    expect(again.body.error).toBe("trial_used");
  });

  test("buying the assistant after the trial unlocks it for good", async () => {
    db.query(
      `INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, 'photon', 'Prism', ?)`,
    ).run(ACC, now);
    const r = await chat(ACC, "Prism");
    expect(r.body.error).toBe("brain_not_connected");
    const thread = await call("GET", `/api/threads/Prism?accountId=${ACC}`);
    expect(thread.body.owned).toBe(true);
  });
});

describe("trial on a Nova (Atom)", () => {
  test("the trial covers one Atom the same way", async () => {
    const r = await startTrial(ATOM_ACC, "Mabel");
    expect(r.body.ok).toBe(true);
    expect(r.body.trial.photon).toBe("Mabel");
    const own = await chat(ATOM_ACC, "Mabel");
    expect(own.body.error).toBe("brain_not_connected");
    const other = await chat(ATOM_ACC, "Prism");
    expect(other.body.error).toBe("not_owned");
  });
});

describe("trial client wiring", () => {
  const mainSrc = readFileSync(join(import.meta.dir, "..", "client", "main.ts"), "utf8");
  const apiSrc = readFileSync(join(import.meta.dir, "..", "client", "api.ts"), "utf8");
  const builtSrc = readFileSync(join(import.meta.dir, "..", "public", "main.js"), "utf8");

  test("the old leave-the-app trial link is gone", () => {
    expect(mainSrc).not.toContain("TRIAL_URL");
    expect(mainSrc).not.toContain("prism5labs.com/contact.html");
  });

  test("the start flow is wired: link, chooser, park, api", () => {
    expect(mainSrc).toContain('data-action="trial-start"');
    expect(mainSrc).toContain('data-action="trial-pick"');
    expect(mainSrc).toContain("prism5.trialIntent");
    expect(mainSrc).toContain("beginTrialStart");
    expect(apiSrc).toContain("/api/trial/start");
    expect(builtSrc).toContain("/api/trial/start");
  });

  test("the day-14 words are the approved ones, in client and server alike", () => {
    const serverSrc = readFileSync(join(import.meta.dir, "..", "src", "server.ts"), "utf8");
    const line = "Your 14 days are up —";
    expect(mainSrc).toContain(line);
    expect(serverSrc).toContain(line);
    expect(mainSrc).toContain("everything from your trial is still here");
    expect(serverSrc).toContain("everything from your trial is still here");
  });
});
