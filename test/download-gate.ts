// Prism Android download gate (Dec 13, 2026): her real WebView shell
// is served only at GET /api/download/android to a signed-in Prism
// account (HttpOnly cookie, or the one-time token after Google
// sign-in). Signed out gets Google sign-in and no bytes; forged and
// anonymous tokens are refused; static/traversal paths never reach
// downloads/; Nova/Supernova old slugs redirect bare to their own
// homes; the retired non-Labs slug is 410; the Android OAuth
// hand-back is path-scoped and its code is spent only by the client.
// Boots the real server on a temp DATA_DIR with dummy Google settings
// and blank AI keys. Run: bun test/download-gate.ts

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const PORT = 4731;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), "prism-dl-gate-"));
let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, extra = "") {
  checks++;
  console.log(`${ok ? "ok" : "FAIL"}: ${name}${extra ? ` (${extra})` : ""}`);
  if (!ok) failures++;
}
const isApk = (r: Response, b: Uint8Array) =>
  (b[0] === 0x50 && b[1] === 0x4b) ||
  (r.headers.get("content-type") || "").includes("android.package-archive");

const seed = Bun.spawnSync(
  ["bun", "-e", `
    const auth = await import(${JSON.stringify(join(process.cwd(), "src/server/auth.ts"))});
    const linked = auth.linkGoogleIdentity("dlseedlinked1", { sub: "sub-dl-test", email: "buyer@example.com", name: "Buyer" }, null);
    console.log(JSON.stringify({
      tokenLinked: auth.createSigninSession(linked.accountId, false),
      tokenAnon: auth.createSigninSession("dlseedanon123", false),
      accountId: linked.accountId,
    }));`],
  { env: { ...process.env, DATA_DIR: dataDir }, stdout: "pipe", stderr: "pipe" },
);
if (seed.exitCode !== 0) { console.error(seed.stderr.toString()); process.exit(1); }
const { tokenLinked, tokenAnon, accountId } = JSON.parse(seed.stdout.toString().trim().split("\n").pop()!);

const server = Bun.spawn(["bun", "src/server.ts"], {
  env: {
    ...process.env, DATA_DIR: dataDir, PORT: String(PORT),
    GOOGLE_CLIENT_ID: "dummy-client-id", GOOGLE_CLIENT_SECRET: "dummy",
    GOOGLE_REDIRECT_URI: `${BASE}/api/oauth/google/callback`, APP_URL: BASE,
    ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "",
  },
  stdout: "pipe", stderr: "pipe",
});
async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).status === 200) return true; } catch {}
    await Bun.sleep(200);
  }
  return false;
}

try {
  check("server boots", await waitUp());
  const want = readFileSync(join(process.cwd(), "downloads", "prism.apk"));
  const wantHash = createHash("sha256").update(want).digest("hex");

  // Signed out: Prism's own Google sign-in, no bytes.
  let r = await fetch(`${BASE}/api/download/android`, { redirect: "manual" });
  let b = new Uint8Array(await r.arrayBuffer());
  check("signed out goes to Google", r.status === 302 && (r.headers.get("location") || "").includes("accounts.google.com"), `status ${r.status}`);
  check("signed out gets no APK bytes", !isApk(r, b));
  check("sign-in state is Prism sign-in", decodeURIComponent(r.headers.get("location") || "").includes(":signin"));

  // Forged cookie is just signed out; forged/anonymous tokens refused.
  r = await fetch(`${BASE}/api/download/android`, { redirect: "manual", headers: { cookie: "prism5_account=forgedaccount123" } });
  b = new Uint8Array(await r.arrayBuffer());
  check("forged cookie gets no bytes", r.status === 302 && !isApk(r, b));
  for (const [name, tok] of [["forged token", "nope"], ["anonymous token", tokenAnon]] as const) {
    r = await fetch(`${BASE}/api/download/android?session=${tok}`, { redirect: "manual" });
    b = new Uint8Array(await r.arrayBuffer());
    check(`${name} refused 401`, r.status === 401 && !isApk(r, b), `status ${r.status}`);
  }

  // One-time linked token: exact bytes, then spent.
  r = await fetch(`${BASE}/api/download/android?session=${tokenLinked}`, { redirect: "manual" });
  b = new Uint8Array(await r.arrayBuffer());
  check("linked token downloads", r.status === 200, `status ${r.status}`);
  check("bytes byte-for-byte", createHash("sha256").update(b).digest("hex") === wantHash && b.length === want.length, `${b.length} bytes`);
  check("APK content type", (r.headers.get("content-type") || "").includes("application/vnd.android.package-archive"));
  check("versioned attachment name", (r.headers.get("content-disposition") || "").includes("prism-v2.apk"));
  check("no-store + nosniff", (r.headers.get("cache-control") || "").includes("no-store") && r.headers.get("x-content-type-options") === "nosniff");
  r = await fetch(`${BASE}/api/download/android?session=${tokenLinked}`, { redirect: "manual" });
  check("token one-time", r.status === 401);

  // Signed-in cookie (the in-app You > About tap): exact bytes.
  r = await fetch(`${BASE}/api/download/android`, { redirect: "manual", headers: { cookie: `prism5_account=${accountId}` } });
  b = new Uint8Array(await r.arrayBuffer());
  check("signed-in cookie downloads exact bytes", r.status === 200 && createHash("sha256").update(b).digest("hex") === wantHash);

  // Fixed bare redirects; stale queries never forwarded.
  const routes: [string, string][] = [
    ["/api/download/prism?session=stale", `${BASE}/api/download/android`],
    ["/api/download/start?app=prism", `${BASE}/api/download/android`],
    ["/api/download/nova?session=stale", "https://nova.prism5labs.com/api/download/android"],
    ["/api/download/start?app=nova", "https://nova.prism5labs.com/api/download/android"],
    ["/api/download/supernova?session=stale", "https://supernova.prism5labs.com/api/download/android"],
    ["/api/download/start?app=supernova", "https://supernova.prism5labs.com/api/download/android"],
  ];
  for (const [path, dest] of routes) {
    r = await fetch(`${BASE}${path}`, { redirect: "manual" });
    b = new Uint8Array(await r.arrayBuffer());
    check(`${path} -> bare fixed home`, r.status === 302 && r.headers.get("location") === dest && !isApk(r, b), `${r.status} ${r.headers.get("location")}`);
  }
  for (const path of ["/api/download/loremaster", "/api/download/start?app=loremaster"]) {
    r = await fetch(`${BASE}${path}`, { redirect: "manual" });
    check(`${path} gone`, r.status === 410);
  }
  r = await fetch(`${BASE}/api/download/start?app=https://evil.example`, { redirect: "manual" });
  check("redirect URL as app refused", r.status === 400);

  // Static and traversal never reach downloads/, signed in or out.
  for (const path of ["/downloads/prism.apk", "/api/download/..%2fprism.apk", "/api/download/%2e%2e%2fdownloads%2fprism.apk", "/%2e%2e/downloads/prism.apk", "/public/../downloads/prism.apk"]) {
    for (const headers of [{}, { cookie: `prism5_account=${accountId}` }] as Record<string,string>[]) {
      r = await fetch(`${BASE}${path}`, { redirect: "manual", headers });
      b = new Uint8Array(await r.arrayBuffer());
      check(`no bytes via ${path} (${headers.cookie ? "in" : "out"})`, r.status !== 200 || !isApk(r, b), `status ${r.status}`);
    }
  }

  // Asset links name only Prism's package and release certificate.
  // (Path scope itself is in the APK manifest: /auth/app-return only.)
  const links = await (await fetch(`${BASE}/.well-known/assetlinks.json`)).json();
  check("assetlinks Prism package", links?.[0]?.target?.package_name === "com.prism5labs.prism" && links.length === 1);
  check("assetlinks release cert", links?.[0]?.target?.sha256_cert_fingerprints?.[0]?.startsWith("29:8D:91:FB"));

  // Android OAuth hand-back: fallback page keeps the code unspent,
  // exchange hands it to the normal client, missing code is an error.
  r = await fetch(`${BASE}/auth/app-return?code=abc123`);
  const page = await r.text();
  check("app-return fallback tap", r.status === 200 && page.includes("/auth/app-return?code=abc123") && page.includes("Return to Prism 5"));
  r = await fetch(`${BASE}/auth/exchange?code=abc123`, { redirect: "manual" });
  check("exchange to client session", r.status === 302 && r.headers.get("location") === `${BASE}/?tab=you&signin=ok&session=abc123`);
  r = await fetch(`${BASE}/auth/exchange`, { redirect: "manual" });
  check("exchange without code errors", (r.headers.get("location") || "").includes("signin=error"));

  // App start is recorded server-side: a failed callback returns to
  // the fixed app-return path, and the intent is spent once.
  const acct = "acc_apptest0123456789";
  r = await fetch(`${BASE}/api/oauth/google/start-signin?accountId=${acct}&app=1&next=https://evil.example`, { redirect: "manual" });
  check("app start to Google", r.status === 302 && (r.headers.get("location") || "").includes("accounts.google.com"));
  r = await fetch(`${BASE}/api/oauth/google/callback?code=fake&state=${acct}%3Asignin`, { redirect: "manual" });
  check("app callback fixed return, no open redirect", r.headers.get("location") === `${BASE}/auth/app-return?status=error`, `${r.headers.get("location")}`);
} finally {
  server.kill();
}
console.log(failures === 0 ? `DOWNLOAD GATE PASS (${checks} checks)` : `DOWNLOAD GATE FAIL (${failures}/${checks})`);
process.exit(failures === 0 ? 0 : 1);
