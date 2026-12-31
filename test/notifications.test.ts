// In-app notifications (Dec 22, 2026).
//
// HTTP-level harness, following test/thread-unread.test.ts: the
// actual server, spawned on a loopback port it picks itself, against
// a throwaway DATA_DIR, with every AI, payment, mail and messaging
// key blanked in its environment. A due reminder is the finding a
// check cycle can surface with no provider configured: the cycle
// must record it in the notifications feed exactly once (the
// seen_state diff gates the recording, like the push), the feed must
// list it unread, and the read endpoints must move the count —
// account-scoped throughout. Source-wiring checks for the bell, the
// screen, the api methods and the service-worker bump ride along at
// the end (the house pattern for client wiring).

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-notifications-"));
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
const ACC = "testacct-notif0001";
const OTHER = "testacct-notif0002";
const past = new Date(Date.now() - 60_000).toISOString();

async function call(method: string, path: string, payload?: Record<string, unknown>) {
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
const getFeed = (acc = ACC) => call("GET", `/api/notifications?accountId=${acc}`);
const checkNow = (acc = ACC) => call("POST", "/api/proactive/check", { accountId: acc });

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
});

afterAll(() => {
  server?.kill();
});

describe("notifications feed over HTTP", () => {
  test("a fresh account's feed is empty with zero unread", async () => {
    const feed = await getFeed();
    expect(feed.status).toBe(200);
    expect(feed.body).toMatchObject({ ok: true, notifications: [], unread: 0 });
  });

  test("a due reminder surfaced by a check cycle is recorded exactly once", async () => {
    const created = await call("POST", "/api/reminders", {
      accountId: ACC,
      text: "Water the greenhouse",
      remind_at: past,
    });
    expect(created.status).toBe(201);

    const first = await checkNow();
    expect(first.status).toBe(200);
    expect(first.body.newTotal).toBe(1);

    let feed = await getFeed();
    expect(feed.body.unread).toBe(1);
    expect(feed.body.notifications).toHaveLength(1);
    const row = feed.body.notifications[0];
    expect(row.kind).toBe("reminder");
    expect(row.channel).toBe("reminder");
    expect(row.title).toBe("Water the greenhouse");
    expect(row.read_at).toBeNull();

    // A second cycle brings nothing new: the feed must not grow.
    const second = await checkNow();
    expect(second.body.newTotal).toBe(0);
    feed = await getFeed();
    expect(feed.body.notifications).toHaveLength(1);
    expect(feed.body.unread).toBe(1);
  });

  test("marking one read moves the count; the row keeps its read time", async () => {
    const feed = await getFeed();
    const id = feed.body.notifications[0].id;
    const marked = await call("POST", "/api/notifications/read", { accountId: ACC, id });
    expect(marked.status).toBe(200);
    expect(marked.body).toMatchObject({ ok: true, unread: 0 });
    const after = await getFeed();
    expect(after.body.unread).toBe(0);
    expect(after.body.notifications[0].read_at).not.toBeNull();
  });

  test("mark-all clears what a later cycle adds", async () => {
    const created = await call("POST", "/api/reminders", {
      accountId: ACC,
      text: "Book the farrier",
      remind_at: past,
    });
    expect(created.status).toBe(201);
    await checkNow();
    let feed = await getFeed();
    expect(feed.body.notifications).toHaveLength(2);
    expect(feed.body.unread).toBe(1);

    const cleared = await call("POST", "/api/notifications/read", { accountId: ACC, all: true });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ ok: true, cleared: 1, unread: 0 });
    feed = await getFeed();
    expect(feed.body.unread).toBe(0);
    expect(feed.body.notifications.every((n: any) => n.read_at !== null)).toBe(true);
  });

  test("the undo restores exactly the named rows' badges, account-scoped", async () => {
    const created = await call("POST", "/api/reminders", {
      accountId: ACC,
      text: "Undo test reminder",
      remind_at: past,
    });
    expect(created.status).toBe(201);
    await checkNow();
    let feed = await getFeed();
    expect(feed.body.unread).toBe(1);
    const target = feed.body.notifications.find((n: any) => n.read_at === null);
    expect(target).toBeTruthy();

    const cleared = await call("POST", "/api/notifications/read", { accountId: ACC, all: true });
    expect(cleared.body).toMatchObject({ ok: true, unread: 0 });

    // Another account naming the row restores nothing.
    const stolen = await call("POST", "/api/notifications/read", {
      accountId: OTHER,
      unread: true,
      ids: [target.id],
    });
    expect(stolen.status).toBe(200);
    expect(stolen.body).toMatchObject({ ok: true, restored: 0, unread: 0 });

    const restored = await call("POST", "/api/notifications/read", {
      accountId: ACC,
      unread: true,
      ids: [target.id],
    });
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({ ok: true, restored: 1, unread: 1 });
    feed = await getFeed();
    expect(feed.body.unread).toBe(1);
    const row = feed.body.notifications.find((n: any) => n.id === target.id);
    expect(row.read_at).toBeNull();
    // Rows that were read before the clear stay read.
    expect(feed.body.notifications.filter((n: any) => n.read_at === null)).toHaveLength(1);
  });

  test("a reminder that has not come due is not stored", async () => {
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const created = await call("POST", "/api/reminders", {
      accountId: ACC,
      text: "Not yet due",
      remind_at: future,
    });
    expect(created.status).toBe(201);
    const before = await getFeed();
    const cycle = await checkNow();
    expect(cycle.body.newTotal).toBe(0);
    const after = await getFeed();
    expect(after.body.notifications).toHaveLength(before.body.notifications.length);
    expect(after.body.notifications.some((n: any) => n.title === "Not yet due")).toBe(false);
  });

  test("the feed is account-scoped: another account sees nothing and can mark nothing", async () => {
    const feed = await getFeed(OTHER);
    expect(feed.body).toMatchObject({ ok: true, notifications: [], unread: 0 });
    const mine = await getFeed();
    const id = mine.body.notifications[0].id;
    const stolen = await call("POST", "/api/notifications/read", { accountId: OTHER, id });
    expect(stolen.status).toBe(404);
  });

  test("a missing or malformed account id is refused", async () => {
    const noAcc = await call("GET", "/api/notifications");
    expect(noAcc.status).toBe(400);
    const badRead = await call("POST", "/api/notifications/read", { accountId: ACC });
    expect(badRead.status).toBe(400);
  });
});

describe("notifications: source wiring", () => {
  const root = join(import.meta.dir, "..");
  test("endpoints, feed functions, api methods, bell, screen and cache bump are present", () => {
    const proactiveSrc = readFileSync(join(root, "src/server/proactive.ts"), "utf8");
    const apiSrc = readFileSync(join(root, "client/api.ts"), "utf8");
    const mainSrc = readFileSync(join(root, "client/main.ts"), "utf8");
    const indexSrc = readFileSync(join(root, "public/index.html"), "utf8");
    const swSrc = readFileSync(join(root, "public/sw.js"), "utf8");
    expect(proactiveSrc).toContain("CREATE TABLE IF NOT EXISTS notifications");
    expect(proactiveSrc).toContain("export function recordNotifications");
    // Decision-only storage (Neil's ruling, Dec 30, 2026): the feed
    // stores only findings that need the owner, judged by the one
    // structural signal the pipeline carries — a reminder that has
    // come due — never every email or notice a check surfaces.
    expect(proactiveSrc).toContain("export function isDecisionItem");
    expect(proactiveSrc).toContain("items.filter(isDecisionItem)");
    expect(proactiveSrc).toContain('item.channel === "reminder"');
    expect(proactiveSrc).toContain("export function listNotifications");
    expect(proactiveSrc).toContain('path === "/api/notifications"');
    expect(proactiveSrc).toContain('path === "/api/notifications/read"');
    expect(apiSrc).toContain("notifications: ()");
    expect(apiSrc).toContain("notificationRead: (id: number)");
    expect(apiSrc).toContain("notificationsReadAll: ()");
    // The single-tap mark-all-read and its Undo (v140).
    expect(proactiveSrc).toContain("export function markNotificationsUnread");
    expect(apiSrc).toContain("notificationsUnread: (ids: number[])");
    expect(mainSrc).toContain('data-action="notifications-read-all"');
    expect(mainSrc).toContain('data-action="notifications-read-undo"');
    expect(mainSrc).not.toContain("notifications-read-all-arm");
    expect(indexSrc).toContain('id="notifications-bell"');
    expect(indexSrc).toContain('data-action="notifications-open"');
    expect(mainSrc).toContain("function renderNotifications()");
    expect(mainSrc).toContain("function notificationsBadgeCount()");
    expect(mainSrc).toContain('data-action="notification-open"');
    // The permission ask is contextual: it rides the existing
    // push-toggle tap inside the screen, never a load-time prompt.
    expect(mainSrc).toContain("Turn phone taps on");
    // One shared capability helper judges this device for the
    // screen, the Checks & reminders card, and the toggle itself;
    // a viewer with no Push API gets the working route (open in
    // Chrome, or install), never the old dead-end toast.
    expect(mainSrc).toContain("function phoneTapsCapable()");
    expect(mainSrc).toContain("Open this app in Chrome, or install it from Chrome");
    expect(mainSrc).not.toContain("This phone can't do phone taps.");
    expect(swSrc).toContain('const CACHE = "prism5-v149"');
  });
});
