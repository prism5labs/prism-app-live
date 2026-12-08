// Client render smoke test (jsdom). Loads the real built bundle against the
// running server and checks the five tabs render, then drives the redeem box.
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

// jsdom has no matchMedia; the splash checks it on boot (same stub as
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

const ok = await waitFor(() => window.document.querySelectorAll("#nav .nav-btn").length === 5);
check("nav renders 5 tabs", ok, `found ${window.document.querySelectorAll("#nav .nav-btn").length}`);
check(
  "nav tabs are Connected, Store, Chat, Purchases, You — Chat in the middle",
  [...window.document.querySelectorAll("#nav .nav-btn")].map((b) => b.textContent).join("|") === "Connected|Store|Chat|Purchases|You",
  [...window.document.querySelectorAll("#nav .nav-btn")].map((b) => b.textContent).join("|"),
);
check("front page greeting", text("#view").includes("Howdy, neighbor!"));
check("front page empty panel", text("#view").includes("Nothing to talk to yet."));
// Redesign: the home screen is the assistant and the day only — the
// hero, the name form, the meter and the upsell left it.
check("front page has no hero banner", !window.document.querySelector("#view .sputnik-hero img"));
check("front page has no name form", !text("#view").includes("Make it yours"));
check("front page has no meter line", !text("#view").includes("0 of 300 chats used this month"));
check("front page has no upsell line", !text("#view").includes("Upkeep is $29 a month"));

// Switch to the Store tab.
const storeBtn = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "Store",
) as HTMLElement;
storeBtn.click();
await waitFor(() => text("#view").includes("Supernova"));
check("store shows Supernova", text("#view").includes("Supernova"));
check("store shows Satellite", text("#view").includes("Satellite"));
check("store shows a Spark", text("#view").includes("Morning Briefing"));
check("store shows Upkeep card", text("#view").includes("Upkeep"));
check("store has buy links", (window.document.querySelectorAll('#view a[href*="buy.stripe.com"]').length || 0) >= 40, `found ${window.document.querySelectorAll('#view a[href*="buy.stripe.com"]').length}`);
check("store shows Supernova roster", text("#view").includes("Meet the Supernovas"));
check("store toggle present", !!window.document.querySelector('[data-action="variant"]'));
check("store shows redeem box", !!window.document.querySelector("#redeem-form"));

// Toggle to Business and confirm a Business price appears.
const bizBtn = window.document.querySelector('[data-variant="business"]') as HTMLElement;
bizBtn.click();
await new Promise((r) => setTimeout(r, 200));
check("business toggle shows $25.00", text("#view").includes("$25.00"));

// Switch to You and check the meter and the name form live there now
// (redesign: settings and account, nothing for sale).
const youBtn = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "You",
) as HTMLElement;
youBtn.click();
await waitFor(() => text("#view").includes("0 of 300 chats used this month"));
check("you shows meter", text("#view").includes("0 of 300 chats used this month"));
check("you shows make-it-yours", text("#view").includes("Make it yours"));
check("you shows no store button", !text("#view").includes("Go to the Store"));

// Back to the Store and redeem the free code through the UI.
const storeBtn2 = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "Store",
) as HTMLElement;
storeBtn2.click();
await waitFor(() => !!window.document.querySelector("#redeem-form"));
check("store shows redeem box", !!window.document.querySelector("#redeem-form"));
const input = window.document.querySelector("#redeem-input") as HTMLInputElement;
input.value = FREE_CODE;
const form = window.document.querySelector("#redeem-form") as HTMLFormElement;
form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
// The meter lives on You now: check the unlock there, not in the Store.
// Re-query the tab button: every render rebuilds the nav, so the
// element captured earlier is detached by now.
await waitFor(() => text("#toast").includes("Everything's yours now"), 8000);
const youBtn2 = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "You",
) as HTMLElement;
youBtn2.click();
await waitFor(
  () => window.document.querySelector(".meter-line")?.textContent === "Unlimited chat",
  8000,
);
check("redeem unlocks unlimited chat", window.document.querySelector(".meter-line")?.textContent === "Unlimited chat");
check("redeem shows owned list", text("#view").includes("Supernova Prism"));

// My Purchases: the new tab lists what the account owns, plainly by
// name, with no prices — and a Face's Chat button there moves to
// the Chat tab and opens that Face (the customization steps are
// offered first, as everywhere else).
const purchasesBtn = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "Purchases",
) as HTMLElement;
purchasesBtn.click();
await waitFor(() => text("#view").includes("My Purchases"));
check("purchases shows the My Purchases title", text("#view").includes("My Purchases"));
check("purchases lists an owned Supernova", text("#view").includes("Supernova Prism"));
check("purchases lists an owned Nova", text("#view").includes("Nova Mabel"));
check("purchases lists an owned product", text("#view").includes("Satellite"));
check("purchases shows no prices", !text("#view").includes("$"));
const purchasesChatBtn = window.document.querySelector('[data-action="purchases-chat"][data-photon="Prism"]') as HTMLElement;
check("purchases gives a Face a Chat button", !!purchasesChatBtn);
purchasesChatBtn.click();
await waitFor(() => !!window.document.querySelector('[data-action="custom-skip-all"]'));
const skipAllFromPurchases = window.document.querySelector('[data-action="custom-skip-all"]') as HTMLElement;
skipAllFromPurchases.click();
await waitFor(() => !!window.document.querySelector("#chat-form"));
check("purchases Chat button opens the thread", !!window.document.querySelector("#chat-form"));

// Back to Chat: the ruled homepage (Neil, Nov 28, 2026, shipped in
// v89 and still the design in v92) carries NO roster. The vending
// machines that paraded every owned Photon and Atom on the front are
// gone; an owner gets one plain "Your Faces" card pointing at the
// Store, where each Face is presented one by one. Chatting now starts
// from there: Store machine -> the Face's character card -> its
// "Start chatting" button.
const chatBtn = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "Chat",
) as HTMLElement;
chatBtn.click();
await waitFor(() => text("#view").includes("Your Faces"));
check("chat front shows the Your Faces card", text("#view").includes("Your Faces"));
check(
  "chat front points at the Store presentation",
  text("#view").includes("Each Nova and Supernova is presented in the Store, one by one."),
);
check("chat front lists no Photon cards", window.document.querySelectorAll("#view .photon-card").length === 0, `found ${window.document.querySelectorAll("#view .photon-card").length}`);
check("chat front has no roster machines", window.document.querySelectorAll("#view .machine").length === 0, `found ${window.document.querySelectorAll("#view .machine").length}`);
check("chat front has no Your Supernovas shelf", !text("#view").includes("Your Supernovas"));
check("chat front has no Your Novas shelf", !text("#view").includes("Your Novas"));
const meetBtn = [...window.document.querySelectorAll("#view button")].find(
  (b) => b.textContent === "Meet them in the Store",
) as HTMLElement;
check("chat front has the Meet them in the Store button", !!meetBtn);
meetBtn.click();
await waitFor(() => text("#view").includes("Meet the Supernovas"));
check("meet button lands in the Store", text("#view").includes("Meet the Supernovas"));
check(
  "store machine presents all 12 Supernovas",
  window.document.querySelectorAll('#view .machine[data-machine="store-supernovas"] .machine-panel').length === 12,
  `found ${window.document.querySelectorAll('#view .machine[data-machine="store-supernovas"] .machine-panel').length}`,
);

// Open an Atom thread and send a message, by the ruled route: switch
// the Store to the Personal side, open Mabel's character card from
// the Novas machine's tray, and use its Start chatting button. The
// thread is the same view a Photon uses, with the Atom's own intro,
// and no customization detour.
const personalBtn = window.document.querySelector('#view [data-action="side-pick"][data-side="personal"]') as HTMLElement;
personalBtn.click();
await waitFor(() => text("#view").includes("Meet the Novas"));
check("store personal side shows the Novas roster", text("#view").includes("Meet the Novas"));
check(
  "store machine presents all 12 Novas",
  window.document.querySelectorAll('#view .machine[data-machine="store-novas"] .machine-panel').length === 12,
  `found ${window.document.querySelectorAll('#view .machine[data-machine="store-novas"] .machine-panel').length}`,
);
const mabelPortrait = window.document.querySelector('#view [data-action="atom-info"][data-atom="Mabel"]') as HTMLElement;
mabelPortrait.click();
await waitFor(() => (window.document.querySelector("#card-modal")?.textContent || "").includes("Start chatting"));
check("atom character card offers Start chatting", (window.document.querySelector("#card-modal")?.textContent || "").includes("Start chatting"));
const atomChatBtn = window.document.querySelector('#card-modal [data-action="card-chat-atom"][data-atom="Mabel"]') as HTMLElement;
atomChatBtn.click();
await waitFor(() => !!window.document.querySelector("#chat-form"));
check("atom thread view opens", !!window.document.querySelector("#chat-form"));
check("atom thread shows the Atom intro", text("#view").includes("I keep your inbox sorted"));
// The Face switch (Dec 8, 2026): the thread head's dropdown lists
// every Face this account can chat with — all 24 after the redeem —
// set to the Face whose thread is open. Picking another Face moves
// the conversation to it; picking Mabel again moves back.
const faceSwitch = window.document.querySelector("#face-switch") as HTMLSelectElement;
check("thread head has the Face switch", !!faceSwitch);
check(
  "face switch lists all 24 Faces",
  faceSwitch ? faceSwitch.options.length === 24 : false,
  `found ${faceSwitch ? faceSwitch.options.length : 0}`,
);
check("face switch is set to the open Face", faceSwitch ? faceSwitch.value === "Mabel" : false, faceSwitch ? faceSwitch.value : "");
faceSwitch.value = "Hazel";
faceSwitch.dispatchEvent(new window.Event("change", { bubbles: true }));
await waitFor(
  () => (window.document.querySelector("#chat-input") as HTMLInputElement)?.placeholder === "Ask Nova Hazel anything…",
);
check(
  "face switch moves the conversation to Hazel",
  (window.document.querySelector("#chat-input") as HTMLInputElement)?.placeholder === "Ask Nova Hazel anything…",
);
const faceSwitch2 = window.document.querySelector("#face-switch") as HTMLSelectElement;
faceSwitch2.value = "Mabel";
faceSwitch2.dispatchEvent(new window.Event("change", { bubbles: true }));
await waitFor(
  () => (window.document.querySelector("#chat-input") as HTMLInputElement)?.placeholder === "Ask Nova Mabel anything…",
);
check(
  "face switch moves back to Mabel",
  (window.document.querySelector("#chat-input") as HTMLInputElement)?.placeholder === "Ask Nova Mabel anything…",
);
const atomInput = window.document.querySelector("#chat-input") as HTMLInputElement;
atomInput.value = "Hello from the render test";
const atomForm = window.document.querySelector("#chat-form") as HTMLFormElement;
atomForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => text("#view").includes("Mock reply"), 8000);
check("atom chat reply renders in thread", text("#view").includes("Mock reply"));
const backBtn = window.document.querySelector('[data-action="back-to-front"]') as HTMLElement;
backBtn.click();
await waitFor(() => text("#view").includes("Your Faces"));
check("back from a thread returns to the roster-free front", text("#view").includes("Your Faces") && window.document.querySelectorAll("#view .photon-card").length === 0);

// Open a Photon thread and send a message (mock brain is running),
// by the same ruled route: Meet them in the Store, back to the
// Business side, Prism's character card, Start chatting.
const meetBtn2 = [...window.document.querySelectorAll("#view button")].find(
  (b) => b.textContent === "Meet them in the Store",
) as HTMLElement;
meetBtn2.click();
await waitFor(() => text("#view").includes("Meet the Novas") || text("#view").includes("Meet the Supernovas"));
const businessBtn = window.document.querySelector('#view [data-action="side-pick"][data-side="business"]') as HTMLElement;
businessBtn.click();
await waitFor(() => text("#view").includes("Meet the Supernovas"));
const prismPortrait = window.document.querySelector('#view [data-action="photon-info"][data-photon="Prism"]') as HTMLElement;
prismPortrait.click();
await waitFor(() => (window.document.querySelector("#card-modal")?.textContent || "").includes("Start chatting"));
check("photon character card offers Start chatting", (window.document.querySelector("#card-modal")?.textContent || "").includes("Start chatting"));
const prismChatBtn = window.document.querySelector('#card-modal [data-action="card-chat"][data-photon="Prism"]') as HTMLElement;
prismChatBtn.click();
// First time with a Photon, the app offers the customization steps
// before chat: skip them all, then the thread opens.
await waitFor(() => !!window.document.querySelector('[data-action="custom-skip-all"]'));
const skipAll = window.document.querySelector('[data-action="custom-skip-all"]') as HTMLElement;
if (skipAll) skipAll.click();
await waitFor(() => !!window.document.querySelector("#chat-form"));
check("thread view opens", !!window.document.querySelector("#chat-form"));
check("thread has Call button", text("#view").includes("Call · Upkeep"));
const chatInput = window.document.querySelector("#chat-input") as HTMLInputElement;
chatInput.value = "Hello from the render test";
const chatForm = window.document.querySelector("#chat-form") as HTMLFormElement;
chatForm.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => text("#view").includes("Mock reply"), 8000);
check("chat reply renders in thread", text("#view").includes("Mock reply"));
// The thread itself never shows the meter — it lives on You. After a
// chat, it must still read Unlimited there.
const youBtn3 = [...window.document.querySelectorAll("#nav .nav-btn")].find(
  (b) => b.textContent === "You",
) as HTMLElement;
youBtn3.click();
await waitFor(
  () => window.document.querySelector(".meter-line")?.textContent === "Unlimited chat",
  8000,
);
check("meter still unlimited after a chat", window.document.querySelector(".meter-line")?.textContent === "Unlimited chat");

// Chat first (Dec 8, 2026): a fresh boot for an account that owns
// Faces lands in the conversation itself, not on the front page —
// the first Face's thread (Prism, the first Supernova) is already
// open with its composer ready, and the Face switch at its head is
// set to that Face. A second window stands in for the fresh boot,
// seeded with the same account id.
const accountId = window.localStorage.getItem("prism5.accountId") || "";
const dom2 = new JSDOM(html, {
  url: BASE + "/",
  runScripts: "outside-only",
  pretendToBeVisual: true,
});
const window2 = dom2.window as any;
window2.matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});
window2.fetch = (window as any).fetch;
window2.localStorage.setItem("prism5.accountId", accountId);
window2.eval(js);
const landed = await waitFor(() => !!window2.document.querySelector("#chat-form"), 8000);
check("boot lands in a conversation", landed);
check(
  "boot thread is the first Face",
  window2.document.querySelector("#face-switch")?.value === "Prism",
  window2.document.querySelector("#face-switch")?.value || "",
);

check("no console errors from the app", errors.length === 0, errors.join(" | ").slice(0, 500));
console.log("done");
// Exit explicitly: the app bundle's own timers (kept alive inside the
// jsdom window) would otherwise hold this process open after "done",
// so a passing run never returned. The exit code still carries every
// check() failure above.
process.exit(process.exitCode || 0);
