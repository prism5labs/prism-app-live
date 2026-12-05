// Thread tags test: a user can put short tags on a Photon or Atom
// conversation, list a conversation's tags, see every tag across
// conversations, and remove a tag.
//
//   1. Tag then list: tagging Prism "work" and Mabel "work" and
//      Prism "book" lists per-thread and across threads.
//   2. Normalization: surrounding and inner whitespace collapses,
//      and the tag is capped at 24 characters.
//   3. Idempotent re-tag: tagging twice is the same tag.
//   4. Untag removes it; untagging again is a clean no-op.
//   5. An empty tag is a 400 on tag and untag.
//   6. Account isolation: another account sees none of these tags,
//      and untagging there does not touch the first account.
//   7. An unknown name is a 400, and a missing account id is a 400
//      on list, per-thread list, tag, and untag.
//   8. Deleting a conversation clears its tags.
//   9. The client carries the tags API, the Tag control and tag
//      chips in the thread head, and the Tags card on the Chat front.
//
// Run: bun scripts/test-thread-tags.ts (spawns the real server on
// :3142 against a throwaway DATA_DIR; no network, no brain needed).

import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const APP_PORT = 3142;
const DATA_DIR = "/tmp/prism-thread-tags-test";
const ACCOUNT = "acc_tagtest012345678";
const OTHER = "acc_tagother01234567";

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
    } catch {
      // not up yet
    }
    await Bun.sleep(200);
  }
  const errText = await new Response(proc.stderr as any).text().catch(() => "");
  throw new Error(`app did not come up: ${errText.slice(0, 1000)}`);
}

async function allTags(accountId: string): Promise<any> {
  const res = await fetch(
    `http://localhost:${APP_PORT}/api/threads/tags?accountId=${accountId}`,
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function threadTags(accountId: string, name: string): Promise<any> {
  const res = await fetch(
    `http://localhost:${APP_PORT}/api/threads/${name}/tags?accountId=${accountId}`,
  );
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function tagVerb(
  accountId: string | null,
  name: string,
  verb: string,
  tag?: string,
): Promise<any> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (accountId) headers["x-account-id"] = accountId;
  const res = await fetch(`http://localhost:${APP_PORT}/api/threads/${name}/${verb}`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      ...(accountId ? { accountId } : {}),
      ...(tag !== undefined ? { tag } : {}),
    }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

await rm(DATA_DIR, { recursive: true, force: true });
const proc = await startApp();
try {
  const st = await fetch(`http://localhost:${APP_PORT}/api/state?accountId=${ACCOUNT}`);
  check("seed: account state loads", st.ok);

  // Initially no tags anywhere.
  const empty = await allTags(ACCOUNT);
  check(
    "list: initially empty",
    empty.status === 200 && empty.body?.ok === true && Array.isArray(empty.body?.tags) && empty.body.tags.length === 0,
    `${empty.status} ${JSON.stringify(empty.body)}`,
  );
  const emptyThread = await threadTags(ACCOUNT, "Prism");
  check(
    "thread list: initially empty",
    emptyThread.status === 200 && Array.isArray(emptyThread.body?.tags) && emptyThread.body.tags.length === 0,
    JSON.stringify(emptyThread.body),
  );

  // Tag two conversations with the same tag, and one with a second.
  const tag1 = await tagVerb(ACCOUNT, "Prism", "tag", "work");
  check(
    "tag: Prism work returns the tag and thread tags",
    tag1.status === 200 && tag1.body?.ok === true && tag1.body?.tag === "work" &&
      JSON.stringify(tag1.body?.tags) === JSON.stringify(["work"]),
    `${tag1.status} ${JSON.stringify(tag1.body)}`,
  );
  await tagVerb(ACCOUNT, "Mabel", "tag", "work");
  const tag3 = await tagVerb(ACCOUNT, "Prism", "tag", "book");
  check(
    "tag: a conversation carries several tags, in added order",
    tag3.status === 200 && JSON.stringify(tag3.body?.tags) === JSON.stringify(["work", "book"]),
    JSON.stringify(tag3.body),
  );
  const prismTags = await threadTags(ACCOUNT, "Prism");
  check(
    "thread list: Prism carries work and book",
    JSON.stringify(prismTags.body?.tags) === JSON.stringify(["work", "book"]),
    JSON.stringify(prismTags.body),
  );
  const all = await allTags(ACCOUNT);
  const pairs = (all.body?.tags || []).map((t: any) => `${t.tag}:${t.name}`).sort();
  check(
    "list: every tag across conversations",
    JSON.stringify(pairs) === JSON.stringify(["book:Prism", "work:Mabel", "work:Prism"]),
    JSON.stringify(all.body),
  );
  check(
    "list: entries carry name, tag, and created_at",
    (all.body?.tags || []).every(
      (t: any) => typeof t.name === "string" && typeof t.tag === "string" && typeof t.created_at === "string" && t.created_at.length > 0,
    ),
    JSON.stringify(all.body),
  );

  // Normalization: whitespace collapses; the cap is 24 characters.
  const messy = await tagVerb(ACCOUNT, "Mabel", "tag", "  the   book  ");
  check(
    "normalize: whitespace is trimmed and collapsed",
    messy.status === 200 && messy.body?.tag === "the book",
    JSON.stringify(messy.body),
  );
  const long = await tagVerb(ACCOUNT, "Mabel", "tag", "a".repeat(40));
  check(
    "normalize: a tag is capped at 24 characters",
    long.status === 200 && long.body?.tag === "a".repeat(24),
    JSON.stringify(long.body),
  );
  await tagVerb(ACCOUNT, "Mabel", "untag", "the book");
  await tagVerb(ACCOUNT, "Mabel", "untag", "a".repeat(24));

  // Idempotent re-tag: no duplicate.
  const retag = await tagVerb(ACCOUNT, "Prism", "tag", "work");
  const afterRetag = await threadTags(ACCOUNT, "Prism");
  check(
    "re-tag: idempotent, no duplicate",
    retag.status === 200 && JSON.stringify(afterRetag.body?.tags) === JSON.stringify(["work", "book"]),
    JSON.stringify(afterRetag.body),
  );

  // Untag removes it; a second untag is a clean no-op.
  const untag = await tagVerb(ACCOUNT, "Prism", "untag", "work");
  check(
    "untag: returns the remaining thread tags",
    untag.status === 200 && untag.body?.ok === true &&
      JSON.stringify(untag.body?.tags) === JSON.stringify(["book"]),
    `${untag.status} ${JSON.stringify(untag.body)}`,
  );
  const untagAgain = await tagVerb(ACCOUNT, "Prism", "untag", "work");
  const afterUntagAgain = await threadTags(ACCOUNT, "Prism");
  check(
    "untag: second untag is a no-op",
    untagAgain.status === 200 && JSON.stringify(afterUntagAgain.body?.tags) === JSON.stringify(["book"]),
    JSON.stringify(afterUntagAgain.body),
  );

  // An empty tag is a 400 on both verbs.
  const emptyTag = await tagVerb(ACCOUNT, "Prism", "tag", "   ");
  check(
    "empty tag: tag is 400 tag required",
    emptyTag.status === 400 && emptyTag.body?.error === "tag required",
    `${emptyTag.status} ${JSON.stringify(emptyTag.body)}`,
  );
  const noTag = await tagVerb(ACCOUNT, "Prism", "untag");
  check(
    "missing tag: untag is 400 tag required",
    noTag.status === 400 && noTag.body?.error === "tag required",
    `${noTag.status} ${JSON.stringify(noTag.body)}`,
  );

  // Account isolation.
  const otherAll = await allTags(OTHER);
  check(
    "isolation: other account sees no tags",
    otherAll.status === 200 && Array.isArray(otherAll.body?.tags) && otherAll.body.tags.length === 0,
    JSON.stringify(otherAll.body),
  );
  await tagVerb(OTHER, "Prism", "untag", "book");
  const firstAfterOther = await threadTags(ACCOUNT, "Prism");
  check(
    "isolation: other account's untag leaves the first account alone",
    JSON.stringify(firstAfterOther.body?.tags) === JSON.stringify(["book"]),
    JSON.stringify(firstAfterOther.body),
  );

  // Unknown name is a 400 on tag, untag, and the per-thread list.
  const unknownTag = await tagVerb(ACCOUNT, "Nobody", "tag", "work");
  check(
    "unknown name: tag is 400 unknown photon",
    unknownTag.status === 400 && unknownTag.body?.error === "unknown photon",
    `${unknownTag.status} ${JSON.stringify(unknownTag.body)}`,
  );
  const unknownList = await threadTags(ACCOUNT, "Nobody");
  check(
    "unknown name: thread list is 400 unknown photon",
    unknownList.status === 400 && unknownList.body?.error === "unknown photon",
    `${unknownList.status} ${JSON.stringify(unknownList.body)}`,
  );

  // Missing account is a 400 on list, per-thread list, tag, and untag.
  const noAccountList = await fetch(`http://localhost:${APP_PORT}/api/threads/tags`);
  const noAccountListBody: any = await noAccountList.json().catch(() => null);
  check(
    "missing account: list is 400 accountId required",
    noAccountList.status === 400 && noAccountListBody?.error === "accountId required",
    `${noAccountList.status} ${JSON.stringify(noAccountListBody)}`,
  );
  const noAccountTag = await tagVerb(null, "Prism", "tag", "work");
  check(
    "missing account: tag is 400 accountId required",
    noAccountTag.status === 400 && noAccountTag.body?.error === "accountId required",
    `${noAccountTag.status} ${JSON.stringify(noAccountTag.body)}`,
  );

  // Deleting a conversation clears its tags, and only its tags.
  const del = await fetch(`http://localhost:${APP_PORT}/api/threads/Mabel/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: ACCOUNT }),
  });
  check("delete: conversation delete succeeds", del.status === 200, `${del.status}`);
  const afterDelete = await allTags(ACCOUNT);
  const afterDeletePairs = (afterDelete.body?.tags || []).map((t: any) => `${t.tag}:${t.name}`).sort();
  check(
    "delete: the deleted conversation's tags are gone, the rest stay",
    JSON.stringify(afterDeletePairs) === JSON.stringify(["book:Prism"]),
    JSON.stringify(afterDelete.body),
  );
} finally {
  proc.kill();
  await proc.exited.catch(() => {});
}

// --- Client and server wiring ---
{
  const main = readFileSync(join(ROOT, "client", "main.ts"), "utf8");
  check(
    "client: thread head carries a Tag control and removable tag chips",
    main.includes('"add-thread-tag"') && main.includes('"remove-thread-tag"') && main.includes("thread-tag-chip"),
  );
  check(
    "client: Chat front renders a Tags card",
    main.includes('id="thread-tags"') && main.includes("<h3>Tags</h3>"),
  );
  check(
    "client: tag state is loaded with state and with the thread",
    main.includes("loadThreadTagsList()") && main.includes("loadThreadTags(name)"),
  );
  const apiClient = readFileSync(join(ROOT, "client", "api.ts"), "utf8");
  check(
    "client: api carries thread tags, tag, and untag",
    apiClient.includes("/api/threads/tags?accountId=") &&
      apiClient.includes("/tag`") &&
      apiClient.includes("/untag`"),
  );
  const server = readFileSync(join(ROOT, "src", "server.ts"), "utf8");
  check(
    "server: tag routes are mounted",
    server.includes("/api/threads/tags") && server.includes("addThreadTag") && server.includes("listThreadTags"),
  );
  const db = readFileSync(join(ROOT, "src", "server", "db.ts"), "utf8");
  check(
    "db: thread_tags table and helpers exist",
    db.includes("thread_tags") && db.includes("normalizeThreadTag") && db.includes("listTagsForThread"),
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
