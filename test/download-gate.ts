// Download gate test (Nov 28, 2026; Nova moved home Dec 13, 2026):
// the APK download left here requires a Google-linked account,
// Nova's old routes redirect to Nova's own download with no bytes
// and no Prism sign-in, and the retired Prism/Supernova slugs
// answer 410. Boots the real server against a
// temp DATA_DIR with dummy Google credentials (the sign-in START only
// builds a URL; no Google call happens), seeds one Google-linked
// account and one anonymous account through the server's own auth
// module, and checks the routes end to end.
//
// Run: bun test/download-gate.ts  (prints DOWNLOAD GATE PASS)

import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 4731;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), "prism-dl-gate-"));

let failures = 0;
function check(name: string, ok: boolean, extra = "") {
  console.log(`${ok ? "ok" : "FAIL"}: ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
}

// --- Seed: one Google-linked account + session, one anonymous
// account + session, written by the server's own auth module in a
// short-lived process so the DB file is free before the server boots.
const seed = Bun.spawnSync(
  [
    "bun",
    "-e",
    `
    const auth = await import(${JSON.stringify(join(process.cwd(), "src/server/auth.ts"))});
    const linked = auth.linkGoogleIdentity(
      "dlseedlinked1",
      { sub: "sub-dl-test", email: "buyer@example.com", name: "Buyer" },
      null,
    );
    const tokenLinked = auth.createSigninSession(linked.accountId, false);
    const tokenAnon = auth.createSigninSession("dlseedanon123", false);
    console.log(JSON.stringify({ tokenLinked, tokenAnon }));
    `,
  ],
  { env: { ...process.env, DATA_DIR: dataDir }, stdout: "pipe", stderr: "pipe" },
);
if (seed.exitCode !== 0) {
  console.error("seed failed:", seed.stderr.toString());
  process.exit(1);
}
const { tokenLinked, tokenAnon } = JSON.parse(seed.stdout.toString().trim().split("\n").pop()!);

// --- Boot the real server.
const server = Bun.spawn(["bun", "src/server.ts"], {
  env: {
    ...process.env,
    DATA_DIR: dataDir,
    PORT: String(PORT),
    GOOGLE_CLIENT_ID: "dummy-client-id",
    GOOGLE_CLIENT_SECRET: "dummy-client-secret",
    GOOGLE_REDIRECT_URI: `${BASE}/api/oauth/google/callback`,
    APP_URL: BASE,
  },
  stdout: "pipe",
  stderr: "pipe",
});

async function waitUp(): Promise<boolean> {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/healthz`, { redirect: "manual" });
      if (r.status === 200) return true;
    } catch {}
    await Bun.sleep(200);
  }
  return false;
}

try {
  check("server boots", await waitUp());

  // Nova moved home (Dec 13, 2026): both old Prism routes 302 to
  // Nova's own download — no Google sign-in here, no APK bytes.
  const NOVA_URL = "https://nova.prism5labs.com/api/download/android";
  for (const [name, path] of [
    ["start", "/api/download/start?app=nova"],
    ["file", "/api/download/nova"],
    ["file, garbage session", "/api/download/nova?session=nope"],
  ] as const) {
    const r = await fetch(`${BASE}${path}`, { redirect: "manual" });
    const bytes = new Uint8Array(await r.arrayBuffer());
    check(
      `nova ${name} redirects to Nova`,
      r.status === 302 && r.headers.get("location") === NOVA_URL,
      `status ${r.status}, location ${r.headers.get("location")}`,
    );
    check(
      `nova ${name} serves no APK bytes`,
      !(bytes[0] === 0x50 && bytes[1] === 0x4b) &&
        !(r.headers.get("content-type") || "").includes("android.package-archive"),
    );
  }

  // A stale old link carrying a live Prism session token: the token
  // is neither forwarded to Nova nor spent here (the gated download
  // below still spends it).
  const stale = await fetch(`${BASE}/api/download/nova?session=${tokenLinked}`, {
    redirect: "manual",
  });
  check(
    "nova stale session link redirects bare",
    stale.status === 302 && stale.headers.get("location") === NOVA_URL,
    `status ${stale.status}, location ${stale.headers.get("location")}`,
  );

  // The gated flow, unchanged, on the slug left in DOWNLOAD_APPS.
  // Start route: a valid app rides to Google sign-in.
  const start = await fetch(`${BASE}/api/download/start?app=loremaster`, { redirect: "manual" });
  const loc = start.headers.get("location") || "";
  check("start redirects to Google", start.status === 302 && loc.includes("accounts.google.com"), `status ${start.status}`);
  check("start state is a sign-in state", decodeURIComponent(loc).includes(":signin"));

  // Start route: unknown app refused.
  const bogus = await fetch(`${BASE}/api/download/start?app=bogus`, { redirect: "manual" });
  check("start refuses unknown app", bogus.status === 400, `status ${bogus.status}`);

  // File route: no session -> sign-in page, no bytes.
  const bare = await fetch(`${BASE}/api/download/loremaster`, { redirect: "manual" });
  const bareBody = await bare.text();
  check("bare download refused", bare.status === 401 && bareBody.includes("Sign in"), `status ${bare.status}`);

  // File route: garbage session -> refused.
  const garbage = await fetch(`${BASE}/api/download/loremaster?session=nope`, { redirect: "manual" });
  check("garbage session refused", garbage.status === 401, `status ${garbage.status}`);

  // File route: a session for an account with NO Google identity -> refused.
  const anon = await fetch(`${BASE}/api/download/loremaster?session=${tokenAnon}`, { redirect: "manual" });
  check("anonymous account refused", anon.status === 401, `status ${anon.status}`);

  // File route: a session for a Google-linked account -> the APK.
  const good = await fetch(`${BASE}/api/download/loremaster?session=${tokenLinked}`, { redirect: "manual" });
  const bytes = new Uint8Array(await good.arrayBuffer());
  const want = statSync(join(process.cwd(), "downloads", "loremaster.apk")).size;
  check("linked account downloads", good.status === 200, `status ${good.status}`);
  check(
    "served bytes are the APK",
    bytes.length === want && bytes[0] === 0x50 && bytes[1] === 0x4b,
    `${bytes.length} of ${want} bytes`,
  );
  check(
    "content type is the APK type",
    (good.headers.get("content-type") || "").includes("application/vnd.android.package-archive"),
  );

  // The token is one-time: reuse is refused.
  const reuse = await fetch(`${BASE}/api/download/loremaster?session=${tokenLinked}`, { redirect: "manual" });
  check("session token is one-time", reuse.status === 401, `status ${reuse.status}`);
  // Retired Chrome-dependent TWAs: no bytes, honest web-app page.
  for (const app of ["prism", "supernova"]) {
    const r = await fetch(`${BASE}/api/download/${app}`, { redirect: "manual" });
    const body = await r.text();
    check(`${app} download retired`, r.status === 410 && body.includes("web app") && body.includes("Silk"), `status ${r.status}`);
    const st = await fetch(`${BASE}/api/download/start?app=${app}`, { redirect: "manual" });
    check(`${app} start retired`, st.status === 410, `status ${st.status}`);
  }
  const links = await fetch(`${BASE}/.well-known/assetlinks.json`);
  check("assetlinks delegates nothing", links.status === 200 && (await links.text()).trim() === "[]");
} finally {
  server.kill();
}

console.log(failures === 0 ? "DOWNLOAD GATE PASS" : `DOWNLOAD GATE FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
