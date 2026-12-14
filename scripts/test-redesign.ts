// Three-tab redesign test (Dec 10, 2026; phases3-4-spec §6). Self-contained:
// the real built bundle in jsdom against mocked state — no server, no code
// values. Prices must not be RENDERED (not merely collapsed) before a
// pricing tap; the sheet explains first, then that one item's exact hint.
// Run: bun run build:client && bun scripts/test-redesign.ts
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCTS } from "../src/shared/catalog";
import { PHOTONS } from "../src/shared/photons";

const ROOT = join(import.meta.dir, "..");
const html = readFileSync(join(ROOT, "public", "index.html"), "utf8");
const js = readFileSync(join(ROOT, "public", "main.js"), "utf8");
const mainTs = readFileSync(join(ROOT, "client", "main.ts"), "utf8");
const css = readFileSync(join(ROOT, "public", "styles.css"), "utf8");
const sw = readFileSync(join(ROOT, "public", "sw.js"), "utf8");
const ACCT = "acc_redesign0123456789ab";
let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond || !detail ? "" : " — " + detail}`);
  cond ? passed++ : failed++;
}
// No product figure, discount, checkout, or price-carrying poster.
const gated = (h: string) => !/\$\d|15%|buy\.stripe\.com|poster-supernova|poster-satellite|WELCOME15/.test(h);

function baseState(over: any = {}) {
  const ownedSupernovas: string[] = over.ownedSupernovas || [];
  return {
    ok: true, accountId: ACCT, displayName: "Prism 5", customName: null,
    ownedSupernovas, ownedNovas: [], ownedProducts: [], side: "business",
    meter: { used: 0, limit: 300, unlimited: false }, upkeep: false, freeCode: false,
    brain: true, googleConfigured: true, microsoftConfigured: false,
    auth: { signedIn: true, email: "test@example.com", name: "Test Person", since: new Date().toISOString() },
    perk: { code: "WELCOME15", percent: 15, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 9 * 86400000).toISOString(), usedAt: null, active: true },
    backstories: {}, customizations: {},
    supernovas: PHOTONS.map((p) => ({ name: p.name, pronoun: p.pronoun, tagline: p.tagline, focus: p.focus, owned: ownedSupernovas.includes(p.name) })),
    ...over,
  };
}
async function boot(state: any, url = "/") {
  const dom = new JSDOM(html, { url: "http://localhost:3100" + url, runScripts: "outside-only", pretendToBeVisual: true });
  const { window } = dom as any;
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.fetch = async (input: any) => {
    const u = String(input);
    const json = (o: any) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
    if (u.includes("/api/state")) return json(state);
    if (u.includes("/api/stripe/status")) return json({ ok: true, configured: true });
    if (u === "/api/voice") return json({ ok: false, error: "needs_upkeep" });
    if (u.includes("/api/invites")) return json({ ok: true, invites: [], referrals: [], reward: { balanceCents: 1000 }, referralLink: "https://x/?ref=PRISM-T", referralCode: "PRISM-T" });
    if (u.includes("/api/threads/") && !/(note|title|tags|starred|pin)/.test(u)) return json({ ok: true, messages: [] });
    return json({ ok: true });
  };
  window.localStorage.setItem("prism5.accountId", ACCT);
  window.localStorage.setItem("prism.side.v1", state.side || "business");
  window.eval(js);
  await new Promise((r) => setTimeout(r, 500));
  const q = (s: string) => window.document.querySelector(s);
  const qa = (s: string) => [...window.document.querySelectorAll(s)];
  const tap = async (s: string) => { const el = q(s); if (!el) throw new Error("missing " + s); el.click(); await new Promise((r) => setTimeout(r, 200)); };
  const view = () => q("#view")?.innerHTML || "";
  const modal = () => q("#card-modal")?.innerHTML || "";
  const hints = () => qa('#card-modal a[href*="buy.stripe.com"]').map((a: any) => decodeURIComponent(a.getAttribute("href")).split("client_reference_id=")[1]?.split("&")[0]);
  return { window, q, qa, tap, view, modal, hints };
}

// ---- Code assertions: machine, film, timer ----
check("no machine/DISPENSE in client or CSS", !/machine|DISPENSE|dispense/.test(mainTs + css));
check("no opening video/splash in client, HTML or CSS", !/opening-splash|opening-film|<video/.test(mainTs + html + css));
const shell = sw.match(/const SHELL = \[([^\]]*)\]/)?.[1] || "";
check("SW precache has no film/poster", !!shell && !/mp4|webm|splash|poster|opening/.test(shell), shell);
check("SW cache is prism5-v113", sw.includes('const CACHE = "prism5-v113"'));
check("Android download in You About, truthful", mainTs.includes('About this app') && mainTs.includes('/api/download/android') && mainTs.includes("simple shell") && mainTs.includes("not been tested on Fire") && mainTs.includes("stock Amazon Fire"));
check("SW never caches auth", sw.includes('startsWith("/auth/")'));
// Background changes on place change only: no interval anywhere in the
// client, and the old swap machinery is gone (a simulated minute in jsdom
// would prove less than the absence of the timer).
check("rounded atomic minimalism", css.includes("ROUNDED ATOMIC MINIMALISM") && css.includes("border-radius: 32px") && css.includes(".nav::before { display: none; }") && css.includes("min-height: 52px"));
check("background has no timer", !/setInterval|BG_SWAP|startBgInterval|bgIntervalTimer/.test(mainTs) && mainTs.includes("syncAppBackground"));

// ---- New person, Business ----
{
  const w = await boot(baseState());
  check("3 tabs Faces|Store|You", w.qa("#nav .nav-btn").map((b: any) => b.textContent).join("|") === "Faces|Store|You");
  check("boot: no splash/video, Faces wall of 12", !w.q("#opening-splash, video") && w.qa("#view .face-tile").length === 12);
  check("Faces pre-gate clean", gated(w.view()));
  const bg0 = w.q("#app-bg")?.innerHTML;
  await w.tap('#nav [data-tab="store"]');
  check("background changes on tab change", w.q("#app-bg")?.innerHTML !== bg0);
  check("Store wall 12, no machine/codes/redeem", w.qa("#view .face-tile").length === 12 && !w.q(".machine, #redeem-form") && !/\b[AB][1-6]\b|DISPENSE|See all/.test(w.q("#view").textContent));
  check("initial Store pre-gate clean (offer line only)", gated(w.view()) && w.view().includes("Your welcome offer is ready"), w.view().match(/\$\d[^<]*|15%|buy\.stripe[^"]*/)?.[0] || "");
  // Face page -> pricing sheet
  await w.tap('[data-action="photon-info"][data-photon="Prism"]');
  check("Face page pre-gate clean, one pricing door", gated(w.modal()) && w.qa('#card-modal [data-action="pricing-open"]').length === 1);
  await w.tap('#card-modal [data-action="pricing-open"]');
  const t = w.q("#card-modal").textContent;
  check("explanation precedes first $", t.indexOf("First, what are these things?") > -1 && t.indexOf("How paying works") < t.indexOf("$") && t.indexOf("Questions? Please ask.") < t.indexOf("$"));
  check("named Supernova: exact hint only, no generic monthly", JSON.stringify(w.hints()) === JSON.stringify([`${ACCT}:Supernova-Prism`]), JSON.stringify(w.hints()));
  check("sheet carries 15% + code + prefill", t.includes("15% off") && t.includes("WELCOME15") && w.modal().includes("prefilled_promo_code=WELCOME15"));
  await w.tap('#card-modal [data-action="pricing-back"]');
  check("pricing-back re-gates to Face page", gated(w.modal()) && w.modal().includes("Supernova Prism"));
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  check("closing re-gates (sheet emptied)", (w.q("#card-modal")?.innerHTML || "") === "");
  // Shelf: every slug + Personality Builder + business tiers
  await w.tap('[data-action="store-shelf-toggle"]');
  const slugs = w.qa('#view [data-action="product-info"]').map((e: any) => e.dataset.slug);
  check("shelf has all 24 slugs + Personality Builder", PRODUCTS.length === 24 && PRODUCTS.every((p) => slugs.includes(p.slug)) && slugs.includes("personality-builder"), `${slugs.length} rows`);
  check("business tier rows", JSON.stringify(w.qa('#view [data-action="tier-info"]').map((e: any) => e.dataset.tier)) === JSON.stringify(["supernova", "satellite", "upkeep"]));
  check("open shelf still pre-gate clean", gated(w.view()));
  check("Upkeep row keeps store-upkeep id", !!w.q("#store-upkeep"));
  // Generic Supernova hints (all four), product both variants
  await w.tap('[data-action="tier-info"][data-tier="supernova"]');
  check("tier page pre-gate clean", gated(w.modal()));
  await w.tap('#card-modal [data-action="pricing-open"]');
  check("generic Supernova exact hints", JSON.stringify(w.hints()) === JSON.stringify(["supernova", "supernova-monthly", "supernova-two-year", "supernova-annual"].map((h) => `${ACCT}:${h}`)), JSON.stringify(w.hints()));
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  await w.tap('[data-action="product-info"][data-slug="morning-briefing"]');
  check("product page pre-gate clean", gated(w.modal()));
  await w.tap('#card-modal [data-action="pricing-open"]');
  check("product hints: business first, personal kept", JSON.stringify(w.hints()) === JSON.stringify([`${ACCT}:morning-briefing-business`, `${ACCT}:morning-briefing-personal`]), JSON.stringify(w.hints()));
  const pt = w.q("#card-modal").textContent;
  check("product prices correctly labelled", pt.indexOf("Business:") < pt.indexOf("Personal:") && /\$25/.test(pt) && /\$19/.test(pt));
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  await w.tap('[data-action="product-info"][data-slug="personality-builder"]');
  await w.tap('#card-modal [data-action="pricing-open"]');
  check("Personality Builder: range + contact, no invented checkout", w.q("#card-modal").textContent.includes("$19–$25") && w.hints().length === 0 && w.modal().includes("prism5labscontact@gmail.com"));
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  // Personal side
  await w.tap('[data-action="side-pick"][data-side="personal"]');
  check("personal wall 12 Novas, clean", w.qa("#view .face-tile").length === 12 && gated(w.view()));
  check("personal tier rows", JSON.stringify(w.qa('#view [data-action="tier-info"]').map((e: any) => e.dataset.tier)) === JSON.stringify(["nova", "personal-upkeep"]));
  await w.tap('[data-action="tier-info"][data-tier="nova"]');
  await w.tap('#card-modal [data-action="pricing-open"]');
  check("generic Nova exact hints", JSON.stringify(w.hints()) === JSON.stringify([`${ACCT}:nova-personal`, `${ACCT}:nova-monthly`]), JSON.stringify(w.hints()));
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  // Generic pricing door: explanation first, summary, no buy links
  await w.tap('[data-action="pricing-open"][data-kind="generic"]');
  const gt = w.q("#card-modal").textContent;
  check("generic sheet explains first, no checkout links", gt.indexOf("How paying works") < gt.indexOf("$") && w.hints().length === 0);
  await w.tap("#card-modal .card-close-btn"); await new Promise((r) => setTimeout(r, 450));
  // You: clean everywhere except Invite's own referral credit
  await w.tap('#nav [data-tab="you"]');
  check("You rows clean", w.qa("#view .plain-row").length === 9 && gated(w.view()));
  await w.tap('[data-action="you-open"][data-view="account"]');
  check("Account clean (no $9/$29/code)", gated(w.view()), w.view().match(/\$\d[^<]*/)?.[0] || "");
  await w.tap('[data-action="you-back"]');
  await w.tap('[data-action="you-open"][data-view="own"]');
  check("redeem lives in You > What you own, clean", !!w.q("#redeem-form") && gated(w.view()));
  await w.tap('[data-action="you-back"]');
  await w.tap('[data-action="you-open"][data-view="invite"]');
  check("Invite alone shows referral $10/balance", w.view().includes("$10 of referral credit") && w.view().includes("$10.00") && !/buy\.stripe|15%/.test(w.view()));
}

// ---- Owned Face: one tap from page, blocked call -> Upkeep sheet ----
{
  const done = { faceName: null, voice: "house", tuning: null, lookSet: null, portrait: null, step: 3, done: true };
  const w = await boot(baseState({ ownedSupernovas: ["Prism"], customizations: { Prism: done }, perk: null }));
  check("owned Face is home, direct", w.qa('#view [data-action="open-face"]').length === 1);
  await w.tap('#nav [data-tab="store"]');
  await w.tap('[data-action="photon-info"][data-photon="Prism"]');
  check("owned page: Yours + Start chatting, no pricing door", w.modal().includes("Yours") && !!w.q('#card-modal [data-action="card-chat"]') && !w.q('#card-modal [data-action="pricing-open"]') && gated(w.modal()));
  await w.tap('#card-modal [data-action="card-chat"]');
  await new Promise((r) => setTimeout(r, 300));
  check("one tap from owned page opens thread", !!w.q("#chat-form"));
  check("Call · Upkeep kept", !!w.q('[data-action="call"]') && w.view().includes("Call · Upkeep"));
  await w.tap('[data-action="call"]');
  await new Promise((r) => setTimeout(r, 300));
  check("blocked call: plain line, no figure", w.view().includes("Live voice comes with Upkeep") && gated(w.view()));
  await w.tap('.call-blocked-actions [data-action="tier-info"][data-tier="upkeep"]');
  check("blocked call lands on visible Upkeep sheet", w.modal().includes("Upkeep") && gated(w.modal()) && !!w.q('#card-modal [data-action="pricing-open"]'));
  await w.tap('#card-modal [data-action="pricing-open"]');
  check("Upkeep exact hint", JSON.stringify(w.hints()) === JSON.stringify([`${ACCT}:upkeep`]), JSON.stringify(w.hints()));
}

// ---- Generic Nova owner: every Nova Yours ----
{
  const w = await boot(baseState({ side: "personal", ownedProducts: ["nova"], perk: null }));
  check("generic Nova: 12 direct Faces home", w.qa('#view [data-action="open-face"]').length === 12, String(w.qa('#view [data-action="open-face"]').length));
  await w.tap('#nav [data-tab="store"]');
  check("generic Nova: every tile Yours", w.qa("#view .face-tile").every((e: any) => e.textContent.includes("Yours")));
  await w.tap('[data-action="atom-info"][data-atom="Mabel"]');
  check("Nova page owned, chats, no pricing", !!w.q('#card-modal [data-action="card-chat-atom"]') && !w.q('#card-modal [data-action="pricing-open"]') && gated(w.modal()));
  await w.tap('#card-modal [data-action="card-chat-atom"]');
  await new Promise((r) => setTimeout(r, 300));
  check("owned Nova thread opens", !!w.q("#chat-form"));
}

// ---- Old deep links land in the three tabs ----
for (const [url, needle] of [["/?tab=connected", "More connections"], ["/?tab=inboxes", "More connections"], ["/?tab=purchases", "Redeem a code"], ["/?tab=you&gmail=error", "Gmail sign-in didn't finish"], ["/?tab=you&google=error", "Calendar and Drive sign-in didn't finish"]] as const) {
  const w = await boot(baseState({ perk: null }), url);
  check(`deep link ${url}`, w.view().includes(needle), w.q("#view")?.textContent?.slice(0, 120) || "");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
