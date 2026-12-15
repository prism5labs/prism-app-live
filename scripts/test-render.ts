// Client render smoke test (jsdom). Loads the real built bundle against the
// running server and checks Faces · Store · You, then drives buying gates, redeem and chat.
// Usage: bun scripts/test-render.ts (server must be running on :3100)
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The redeem code under test. Read from the environment only: no code value
// lives in this repo. Run with FREE_CODE set to the current code, and the
// server on :3100 started with the same value.
const FREE_CODE = process.env.FREE_CODE || "";
if (!FREE_CODE) {
  console.log("FREE_CODE is not set. Re-run with FREE_CODE set to the current code.");
  process.exit(1);
}

const BASE = "http://localhost:3100";
const ROOT = join(import.meta.dir, "..");

const html = readFileSync(join(ROOT, "public", "index.html"), "utf8");
const js = readFileSync(join(ROOT, "public", "main.js"), "utf8");

const dom = new JSDOM(html, {
  url: BASE + "/",
  runScripts: "outside-only",
  pretendToBeVisual: true,
});
const { window } = dom;

// jsdom has no matchMedia; boot checks it (same stub as
// scripts/test-auth.ts — without it the bundle throws before render).
(window as any).matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

// Route the client's relative fetches to the running server. The
// signal is dropped: the bundle's AbortSignal comes from the jsdom
// realm, and Node's fetch rejects it ("signal is not of type
// AbortSignal"). In a real browser both come from the same realm, so
// this is a harness-only difference.
const realFetch = fetch;
(window as any).fetch = (input: any, init: any) => {
  const url = String(input);
  const abs = url.startsWith("http") ? url : BASE + url;
  const { signal, ...rest } = init || {};
  return realFetch(abs, rest);
};

// Capture console errors from the app.
const errors: string[] = [];
window.console.error = (...args: any[]) => {
  errors.push(args.map(String).join(" "));
};

(window as any).eval(js);

function text(sel: string): string {
  const el = window.document.querySelector(sel);
  return el ? (el.textContent || "") : "";
}

async function waitFor(fn: () => boolean, timeoutMs = 8000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}

function check(name: string, cond: boolean, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!cond) process.exitCode = 1;
}

const q = (sel: string) => window.document.querySelector(sel) as HTMLElement | null;
const qa = (sel: string) => [...window.document.querySelectorAll(sel)] as HTMLElement[];
const click = (sel: string) => { const el = q(sel); if (!el) throw new Error("missing " + sel); el.click(); };
const tab = (label: string) => { const el = qa("#nav .nav-btn").find((b) => b.textContent === label); if (!el) throw new Error("missing tab " + label); el.click(); };
const pause = (ms = 150) => new Promise((r) => setTimeout(r, ms));

check("nav renders 3 tabs", await waitFor(() => qa("#nav .nav-btn").length === 3), `found ${qa("#nav .nav-btn").length}`);
check("tabs are Faces, Store, You", qa("#nav .nav-btn").map((b) => b.textContent).join("|") === "Faces|Store|You");
check("new person stands in the doorway", !!q("#face-stage") && !!q(".stage-label h1"));
click('[data-action="faces-all"]'); await pause();
check("All Faces holds the 12 Faces", qa("#view .face-tile").length === 12, `found ${qa("#view .face-tile").length}`);
click('[data-action="faces-close-at-hand"]'); await pause();
check("Faces has one overflow", qa('[data-action="faces-more-toggle"]').length === 1);
check("conversation tools start closed", !q(".faces-more")?.classList.contains("open"));
check("no side toggle on Faces", !q('#view [data-action="side-pick"]'));
check("no machine or DISPENSE", !q(".machine") && !text("#view").includes("DISPENSE"));

tab("Store"); await pause();
check("Store wall has 12 Faces", qa("#view .face-tile").length === 12);
// 2 side + 12 faces + shelf + pricing + 2 footer + 3 nav (spec §1).
check("Store front tappables", qa('#view button, #view a, #nav button').length === 21, `found ${qa('#view button, #view a, #nav button').length}`);
check("Store front renders no price/checkout/poster", !/\$\d|15%|buy\.stripe\.com|poster-supernova|poster-satellite/.test(q("#view")?.innerHTML || ""));
check("Store has no redeem, one side switch", !q("#redeem-form") && qa('#view [data-action="side-pick"]').length === 2 && !q('[data-action="variant"]'));
click('[data-action="photon-info"][data-photon="Prism"]'); await pause();
check("Face page renders no pricing pre-gate", !/\$\d|15%|buy\.stripe\.com/.test(q("#card-modal")?.innerHTML || ""));
click('#card-modal [data-action="pricing-open"]'); await pause(300);
check("explanation comes before first $", text("#card-modal").indexOf("How paying works") < text("#card-modal").indexOf("$"));
check("named checkout hint preserved", decodeURIComponent((q('#card-modal a[href*="buy.stripe.com"]') as HTMLAnchorElement)?.href || "").includes(":Supernova-Prism"));
click('#card-modal .card-close-btn'); await pause(450);

click('[data-action="store-shelf-toggle"]'); await pause();
check("quiet shelf keeps tiers, Sparks and Plugs", text("#view").includes("Satellite") && text("#view").includes("Upkeep") && text("#view").includes("Morning Briefing") && text("#view").includes("Personality Builder") && text("#view").includes("Start My Day"));
check("shelf front renders no price", !/\$\d|buy\.stripe\.com/.test(q("#view")?.innerHTML || ""));
click('[data-action="pricing-open"][data-kind="generic"]'); await pause(300);
check("full pricing explanation reachable", text("#card-modal").includes("First, what are these things?"));
click('#card-modal .card-close-btn'); await pause(450);

tab("You"); await pause();
check("You is plain rows", qa("#view .plain-row").length === 9, `found ${qa("#view .plain-row").length}`);
click('[data-action="you-open"][data-view="connections"]');
await waitFor(() => text("#view").includes("Google"));
check("Connections puts Google first with rows", text("#view").indexOf("Google") < text("#view").indexOf("More connections") && qa("#view .plain-row").length === 7);
click('[data-action="connection-open"][data-view="more"]'); await pause();
check("more connections keeps Outlook, other mail and Page", /Outlook/.test(text("#view")) && /Other mail/.test(text("#view")) && /Facebook Page/.test(text("#view")));
// One help line may name IMAP for people who need it (spec §5).
check("mechanism words off connections", !/OAuth|access token|webhook|ElevenLabs/.test(text("#view")) && (text("#view").match(/IMAP/g) || []).length === 1);
click('[data-action="connection-back"]'); click('[data-action="you-back"]');
click('[data-action="you-open"][data-view="account"]');
await waitFor(() => text("#view").includes("0 of 300 chats used this month"));
check("account keeps meter, name and one side choice", text("#view").includes("Make it yours") && qa('#view [data-action="side-pick"]').length === 2);
click('[data-action="you-back"]');
click('[data-action="you-open"][data-view="own"]'); await pause();
check("redeem lives in You", !!q("#redeem-form"));
(q("#redeem-input") as HTMLInputElement).value = FREE_CODE;
q("#redeem-form")?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => text("#toast").includes("Everything's yours now"), 8000);
check("redeem unlocks", text("#toast").includes("Everything's yours now"));

tab("Faces"); await pause();
check("owned Faces stand in the doorway", !!q("#face-stage"));
check("Start My Day is one quiet card", qa('[data-action="day-start"]').length === 1);
click('.stage-text-btn'); await pause();
check("All Faces holds everyone owned", qa('#view [data-action="open-face"]').length === 24, `found ${qa('#view [data-action="open-face"]').length}`);
click('[data-action="open-face"][data-photon="Mabel"]');
await waitFor(() => !!q("#chat-form"));
check("one tap opens the thread", !!q("#chat-form") && text("#view").includes("Mabel"));
check("the room stands above the paper", !!q(".thread-scene .thread-figure") && !!q(".thread-paper"));
const input = q("#chat-input") as HTMLInputElement;
input.value = "Hello from the render test";
q("#chat-form")?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => text("#view").includes("Mock reply"), 8000);
check("chat reply renders", text("#view").includes("Mock reply"));
check("no visible star on messages", qa(".star-btn, [data-action='star-message']").length === 0);
check("messages carry long-press action", qa(".message-actionable[data-message-id]").length > 0);
const msg = q(".message-actionable[data-message-id]");
msg?.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
await waitFor(() => text("#toast").includes("Message starred"), 8000);
check("long-press path stars a message", text("#toast").includes("Message starred"));

// A fresh boot stays on Faces; no thread auto-opens.
const accountId = window.localStorage.getItem("prism5.accountId") || "";
const dom2 = new JSDOM(html, { url: BASE + "/", runScripts: "outside-only", pretendToBeVisual: true });
const window2 = dom2.window as any;
window2.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
window2.fetch = (window as any).fetch;
window2.localStorage.setItem("prism5.accountId", accountId);
window2.eval(js);
await waitFor(() => !!window2.document.querySelector("#face-stage"), 8000);
check("boot lands on Faces", !!window2.document.querySelector("#face-stage") && !window2.document.querySelector("#chat-form"));

check("no console errors from the app", errors.length === 0, errors.join(" | ").slice(0, 500));
console.log("done");
process.exit(process.exitCode || 0);
