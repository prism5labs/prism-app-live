// Probe: Prism v94 keyboard yield — "When the keyboard comes up you
// lose almost your entire view to clutter" (Neil, Nov 28, 2026).
// Against the LIVE app (https://app.prism5labs.com/) with /api/*
// stubbed to a test account whose Prism thread holds a full
// conversation. States:
//   A closed          — full furniture, hero ~180px.
//   B focus only      — chat input focused at full height: on a touch
//                       device kb-open must yield the furniture.
//   C restored        — blur: furniture returns.
//   D measured shrink — input NOT focused, viewport resized 844->504
//                       (resizes-content keyboard): the visualViewport
//                       measure alone must set kb-open; messages must
//                       own the clear majority of the 504 remaining,
//                       composer reachable, latest message readable.
//   E restored        — back to 844: furniture returns.
const PORT = process.env.CDP_PORT || "9231";
const URL = "https://app.prism5labs.com/";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MSGS: any[] = [];
const LINES = [
  "Can you pull together the numbers from last week and tell me what actually needs my attention first?",
  "Of course. Three things stand out: the invoice from the print shop is still open, the calendar has a conflict on Thursday afternoon, and your sister's message from Tuesday never got an answer. Everything else is routine and already filed.",
  "Start with the invoice. What is it for and when is it due?",
  "It is the restock order — paper, toner and the large-format rolls — $412.60, due Friday. I have the itemised copy in your files if you want to see it before you approve anything.",
  "Approve it. And move Thursday's conflict to Friday morning.",
  "Done on both. The invoice is approved for Friday and the site visit now sits at 9:30 Friday morning, with a note to the other party explaining the move. Thursday afternoon is clear.",
  "Good. Draft the reply to my sister while you are at it — short and warm.",
  "Drafted and waiting in your outbox for a look: it thanks her for the photos, says Sunday still works, and asks whether she wants us to bring anything. Nothing sent — it goes when you say so.",
  "Perfect. That is everything for now.",
  "Then I will keep watch quietly. The moment anything urgent lands — family, money, or a deadline — you will hear it from me first, in one short line, with the rest filed behind it.",
];
for (let i = 0; i < LINES.length; i++) {
  MSGS.push({ role: i % 2 === 0 ? "user" : "assistant", content: LINES[i] });
}

const PRELOAD = `
try {
  localStorage.setItem("prism5.accountId", "acc_testcomposer01");
  localStorage.setItem("prism5.opening.v1", JSON.stringify({ play: false }));
} catch (e) {}
(function () {
  var PHOTONS = ["Prism","Juniper","Encore","Zero","Proof","Barnstormer","Blueprint","Calendra","Shopbell","Keystone","Vesper","Goldstar"];
  var PRONOUN = { Prism: "she/her", Juniper: "she/her", Encore: "she/her", Zero: "they/them", Proof: "she/her", Barnstormer: "they/them", Blueprint: "she/her", Calendra: "she/her", Shopbell: "he/him", Keystone: "they/them", Vesper: "they/them", Goldstar: "he/him" };
  var STATE = { ok: true, side: "business", accountId: "acc_testcomposer01", displayName: "Prism 5", customName: "", ownedPhotons: ["Prism"], ownedProducts: [], meter: { used: 0, limit: 300, unlimited: false }, upkeep: false, freeCode: false, brain: false, googleConfigured: false, microsoftConfigured: false, auth: {}, perk: null, backstories: {}, customizations: { Prism: { faceName: null, voice: "house", tuning: null, lookSet: null, portrait: null, step: 0, done: true } }, photons: PHOTONS.map(function (n) { return { name: n, pronoun: PRONOUN[n], tagline: n === "Prism" ? "For anyone who wants one assistant that does it all and becomes a second you." : "", focus: n === "Prism" ? "Your front desk, your memory, and your voice." : "", owned: n === "Prism" }; }) };
  STATE.supernovas = STATE.photons;
  var MSGS = ${JSON.stringify(MSGS)};
  var realFetch = window.fetch.bind(window);
  window.fetch = function (u2, opts) {
    var u = String(u2);
    if (u.indexOf("/api/state") !== -1) return Promise.resolve(new Response(JSON.stringify(STATE), { headers: { "content-type": "application/json" } }));
    if (u.indexOf("/api/pinned") !== -1) return Promise.resolve(new Response(JSON.stringify({ ok: true, pinned: ["Prism"] }), { headers: { "content-type": "application/json" } }));
    if (u.indexOf("/api/threads/notes") !== -1) return Promise.resolve(new Response(JSON.stringify({ ok: true, notes: [] }), { headers: { "content-type": "application/json" } }));
    if (u.indexOf("/api/threads/") !== -1) return Promise.resolve(new Response(JSON.stringify({ ok: true, photon: "Prism", owned: true, messages: MSGS }), { headers: { "content-type": "application/json" } }));
    if (u.indexOf("/api/") !== -1) return Promise.resolve(new Response(JSON.stringify({ ok: false, error: "stubbed" }), { headers: { "content-type": "application/json" } }));
    return realFetch(u2, opts);
  };
})();
`;

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t: any) => t.type === "page");
  if (!page) throw new Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = (e) => rej(e); });
  let id = 0;
  const pending = new Map<number, { res: (v: any) => void; rej: (e: any) => void }>();
  const errors: string[] = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id)!; pending.delete(msg.id);
      if (msg.error) p.rej(new Error(JSON.stringify(msg.error))); else p.res(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      errors.push("exception: " + JSON.stringify(msg.params.exceptionDetails).slice(0, 200));
    }
  };
  const send = (method: string, params: any = {}) =>
    new Promise<any>((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
  const evalJs = async (expr: string) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result?.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  // Headless Chrome swallows focus events without this: a real
  // .focus() sets activeElement but never fires focusin, which
  // would leave the kb-chat / kb-open focus path unexercised.
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PRELOAD });
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.navigate", { url: URL });
  await sleep(3500);
  await send("Page.reload", { ignoreCache: false });
  await sleep(3500);

  const geom = () => evalJs(`(() => {
    const q = (s) => document.querySelector(s);
    const r = (el) => el ? { h: Math.round(el.getBoundingClientRect().height), top: Math.round(el.getBoundingClientRect().top), bottom: Math.round(el.getBoundingClientRect().bottom), disp: getComputedStyle(el).display, vis: getComputedStyle(el).visibility, op: Number(getComputedStyle(el).opacity) } : null;
    const msgs = q("#messages");
    const lastMsg = msgs ? msgs.querySelector(".msg:last-child") : null;
    const mr = msgs ? msgs.getBoundingClientRect() : null;
    const lr = lastMsg ? lastMsg.getBoundingClientRect() : null;
    return {
      sw: (navigator.serviceWorker && navigator.serviceWorker.controller) ? "controlled" : "none",
      coarse: matchMedia("(pointer: coarse)").matches,
      kbOpen: document.documentElement.classList.contains("kb-open"),
      kbChat: document.documentElement.classList.contains("kb-chat"),
      vvH: Math.round(window.visualViewport ? window.visualViewport.height : -1),
      innerH: window.innerHeight,
      bodyH: Math.round(document.body.getBoundingClientRect().height),
      hero: r(q(".thread-hero")),
      head: r(q(".thread-head")),
      exportBtn: r(q('.thread-head > a.btn')),
      messages: msgs ? { h: Math.round(mr.height), top: Math.round(mr.top), bottom: Math.round(mr.bottom), clientH: msgs.clientHeight, scrollTop: Math.round(msgs.scrollTop), scrollH: msgs.scrollHeight } : null,
      composer: r(q(".composer-dock")),
      lastMsgVisible: (mr && lr) ? (lr.bottom <= mr.bottom + 2 && lr.top >= mr.top - 2) : null,
      lastEndDelta: (mr && lr) ? Math.round(lr.bottom - mr.bottom) : null,
      activeId: document.activeElement ? document.activeElement.id : null,
      lastMsgText: lastMsg ? lastMsg.innerText.slice(0, 40) : null,
    };
  })()`);

  console.log("coarse pointer:", await evalJs(`matchMedia("(pointer: coarse)").matches`));
  const has = await evalJs(`!!document.querySelector('[data-action="open-photon"][data-photon="Prism"]')`);
  console.log("opener present:", has);
  if (!has) { console.log("PAGE TEXT:", await evalJs(`document.getElementById("view").innerText.slice(0, 300)`)); process.exit(1); }
  await evalJs(`document.querySelector('[data-action="open-photon"][data-photon="Prism"]').click()`);
  await sleep(2500);
  // Pin to the latest message, as a reader in the thread would be.
  await evalJs(`var m = document.getElementById("messages"); if (m) m.scrollTop = m.scrollHeight;`);
  await sleep(200);
  console.log("A closed:        ", JSON.stringify(await geom()));

  // B: focus the composer at full height (touch device: keyboard
  // coming). A late re-render can steal the first focus — retry
  // until the input actually holds it.
  for (let i = 0; i < 4; i++) {
    await evalJs(`document.getElementById("chat-input").focus()`);
    await sleep(400);
    const held = await evalJs(`document.activeElement && document.activeElement.id === "chat-input" && document.documentElement.classList.contains("kb-chat")`);
    if (held) break;
    if (i === 3) console.log("B focus never held");
  }
  await sleep(500);
  console.log("B focus:         ", JSON.stringify(await geom()));

  // D1: the keyboard lands while focused — viewport shrinks to 504
  // (resizes-content). Composer row only (research row already
  // hidden by kb-chat); messages must own the remaining height.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 504, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await sleep(900);
  await evalJs(`var m = document.getElementById("messages"); if (m) m.scrollTop = m.scrollHeight;`);
  await sleep(200);
  console.log("D1 kb+focus:     ", JSON.stringify(await geom()));
  const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  await Bun.write("/tmp/kb-open-v96.jpg", Buffer.from(shot.data, "base64"));

  // D2: blur at the shrunk height — the measured viewport shrink
  // alone must keep kb-open (the furniture stays yielded while the
  // keyboard is up, whichever input holds it).
  await evalJs(`document.getElementById("chat-input").blur()`);
  await sleep(700);
  console.log("D2 kb measured:  ", JSON.stringify(await geom()));

  // E: keyboard closes — full height back, furniture returns.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await sleep(900);
  console.log("E restored:      ", JSON.stringify(await geom()));
  console.log("page errors:", errors.length ? errors.join(" ;; ") : "none");
  process.exit(0);
}
main().catch((e) => { console.error("PROBE FAILED:", e.message || e); process.exit(1); });
