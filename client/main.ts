// Prism 5 — standalone client. Three places (Dec 10, 2026): Faces
// (your people first, and where the app opens), Store (a portrait
// gallery and a quiet shelf; prices only after a pricing tap), and
// You (account, connections, memory, and how the app behaves).
// No provider or model names appear anywhere in the visible copy.

import { api, getAccountId, setAccountId, clearAccountId } from "./api";
import { copyMessageText, hasCopyableText, writeTextToClipboard } from "./messageCopy";
import { canEditMessage, isEditedMessage, normalizeEditedText } from "./messageEdit";
import { portraitHtml } from "./ui";
import { soundsEnabled, setSoundsEnabled, playClick, playToggle, playSwoosh } from "./sounds";
import { SUPERNOVA, SATELLITE, UPKEEP, NOVA, PERSONAL_UPKEEP, PRODUCTS, CATEGORIES } from "../src/shared/catalog";
import { UPKEEP_COPY } from "../src/shared/tiers";
import { PERSONAL_FEATURES, BUSINESS_FEATURES } from "../src/shared/features";
import { PHOTONS } from "../src/shared/photons";
import { ATOMS } from "../src/shared/atoms";
import { VOICES, TUNING_QUESTIONS, LOOK_SETS, voiceById, lookSetById, tuningStyle } from "../src/shared/voices";

// Set the moment this bundle runs.
(window as any).__prismMainLoaded = true;

type Tab = "chat" | "store" | "you";
// Small places inside the three tabs (Dec 10, 2026). Empty means the
// tab's own front; a name means the one quiet screen the owner tapped.
let youView = "";
let connectionView = "";

// Per-Photon customization, saved on the server (state.customizations).
// Null row means the owner has not started customizing that Photon yet.
type Customization = {
  faceName: string | null;
  voice: string;
  tuning: Record<string, boolean> | null;
  lookSet: string | null;
  portrait: string | null;
  step: number;
  done: boolean;
};

function customFor(photon: string): Customization {
  const c = (state as any)?.customizations?.[photon];
  return c || { faceName: null, voice: "house", tuning: null, lookSet: null, portrait: null, step: 0, done: false };
}

function faceNameOf(p: any): string {
  return customFor(p.name).faceName || p.name;
}

// Display labels (Nov 25, 2026): an assistant is presented as its tier
// word plus its name — "Supernova Prism", "Nova Mabel". An owner's own
// chosen name for their Supernova stands alone, as they gave it.
function superLabel(p: any): string {
  return customFor(p.name).faceName || "Supernova " + p.name;
}
function novaLabel(a: any): string {
  return "Nova " + a.name;
}
function labelForName(name: string): string {
  const p = PHOTONS.find((x) => x.name === name);
  if (p) return superLabel(p);
  if (ATOMS.some((x) => x.name === name)) return "Nova " + name;
  return name;
}

function portraitNameOf(p: any): string {
  return customFor(p.name).portrait || p.name;
}

function voiceNameOf(photon: string): string {
  return voiceById(customFor(photon).voice).name;
}

let state: any = null;
// The last state load failed (server unreachable, timed out): the app
// has no state to show, and the account card must say that plainly
// instead of claiming "not signed in" or sitting on a loading line.
let stateFailed = false;
// Set when boot (or a return from the browser) adopted the linked
// account for this device through sign-in recovery, so the welcome
// toast can say the sign-in landed.
let authRecovered = false;
let tab: Tab = "chat";
let activePhoton: string | null = null;
// Which door the owner came through: Business or Personal (the
// first-open chooser, Nov 19, 2026). Saved on this device, in
// localStorage, under one key — the same pattern as the reading and
// opening settings. "" means never chosen: the app shows the business
// side until a door is picked, because the app was business-first,
// and the chooser still shows on the next open until a door is picked.
type Side = "business" | "personal";
const SIDE_KEY = "prism.side.v1";
function loadSide(): Side | "" {
  try {
    const v = localStorage.getItem(SIDE_KEY) || "";
    return v === "personal" || v === "business" ? v : "";
  } catch {
    return "";
  }
}
let side: Side | "" = loadSide();
function sideOrDefault(): Side {
  return side || "business";
}
function setSide(s: Side): void {
  side = s;
  try {
    localStorage.setItem(SIDE_KEY, s);
  } catch {
    // Private mode: the choice lasts for this session only.
  }
  // And the account follows too: the side lives on the account profile
  // (POST /api/profile), so the website reads it from GET /api/state
  // and a signed-in owner lands on their chosen door everywhere. The
  // save runs in the background — a failure leaves the local choice
  // standing, and the next state load pushes it again.
  api.profileSave({ side: s }).catch(() => {});
}
let storeShelfOpen = false;
let stripeStatusData: any = null;
let threadMessages: any[] = [];
let threadLoading = false;
let pinnedFaces: string[] = [];

function isPinnedFace(name: string): boolean {
  return pinnedFaces.includes(name);
}

async function loadPinnedFaces(): Promise<void> {
  const r = await api.pinned();
  if (r && r.ok && Array.isArray(r.pinned)) pinnedFaces = r.pinned;
}
// Close at hand (Dec 13, 2026): the owned Faces the owner keeps on
// the wall itself. Empty means the wall stands as it always has;
// once a Face is kept, the Faces tab opens on those portraits only,
// and the plain All Faces row shows the entire owned lot, where
// Faces are kept or removed. Faces-tab taps always land on the
// shortlist, never on All Faces left open last time.
let closeAtHandFaces: string[] = [];
let facesShowAll = false;

function isCloseAtHandFace(name: string): boolean {
  return closeAtHandFaces.includes(name);
}

async function loadCloseAtHandFaces(): Promise<void> {
  const r = await api.closeAtHand();
  if (r && r.ok && Array.isArray(r.closeAtHand)) closeAtHandFaces = r.closeAtHand;
}
// Recent activity: the names of this account's conversations, most
// recently active first. It only orders the Faces wall — nothing
// new is drawn on a tile (Dec 10, 2026 declutter: one portrait, one
// name, one line).
let threadActivityNames: string[] = [];

async function loadThreadActivity(): Promise<void> {
  const r = await api.threadActivity();
  if (r && r.ok && Array.isArray(r.activity))
    threadActivityNames = r.activity.map((x: any) => String(x.name || "")).filter(Boolean);
}
// Pinned Faces first, as before; inside each group the most
// recently active first; a Face never talked with keeps its roster
// place after the ones with a conversation. The sort is stable, so
// equal Faces never shuffle between renders.
function byPinThenActivity<T extends { name: string }>(faces: T[]): T[] {
  const rank = new Map(threadActivityNames.map((n, i) => [n, i]));
  return [...faces].sort((a, b) => {
    const pin = Number(isPinnedFace(b.name)) - Number(isPinnedFace(a.name));
    if (pin) return pin;
    const ra = rank.get(a.name), rb = rank.get(b.name);
    if (ra === undefined && rb === undefined) return 0;
    if (ra === undefined) return 1;
    if (rb === undefined) return -1;
    return ra - rb;
  });
}
// Unread counts per Face, for the badges on the Faces wall: only
// conversations holding assistant messages the owner has not seen.
let threadUnreadList: { name: string; count: number }[] = [];
// The same conversations with their newest unseen line, for the
// unread list inside the Faces overflow. One request fills both.
let unreadConversations: { name: string; count: number; snippet: string; created_at: string }[] = [];
let markAllReadArmed = false;
let facesMoreOpen = false;
// The Faces overflow disclosure's contents are built only on its
// first open (v140): until then the collapsed disclosure stands
// empty in the DOM instead of carrying the unread list, search,
// notes, starred, tags and recently-deleted around on every render.
let facesMoreBuilt = false;

function unreadForName(name: string): number {
  return threadUnreadList.find((x) => x.name === name)?.count || 0;
}

async function loadThreadUnread(): Promise<void> {
  const r = await api.threadUnreadList();
  if (r && r.ok && Array.isArray(r.conversations)) {
    unreadConversations = r.conversations;
    threadUnreadList = r.conversations.map((x: any) => ({ name: x.name, count: x.count }));
    if (!unreadConversations.length) markAllReadArmed = false;
  }
}

// Opening (or finishing a reply in) a conversation is seeing it:
// the server moves the marker and answers with what is still unread.
async function markThreadSeen(name: string): Promise<void> {
  const r = await api.markThreadRead(name);
  if (r && r.ok && Array.isArray(r.unread)) {
    threadUnreadList = r.unread;
    unreadConversations = unreadConversations.filter((x) => x.name !== name);
  }
}

// The notifications feed (Dec 22, 2026): what the checks found —
// email, texts, calendar items, reminders come due — stored on the
// server with read state, behind the header bell and the You tab's
// Notifications screen. New replies are not stored here; they ride
// unreadConversations above, and the screen lists the two together.
let notificationsList: { id: number; kind: string; channel: string; title: string; body: string; created_at: string; read_at: string | null }[] = [];
let notificationsUnread = 0;
let notificationsLoaded = false;
// The mark-all-read Undo (v140): mark-all-read is a single tap now,
// so the clear keeps what it cleared — the notification ids that
// were unread and the thread markers as they stood — for a few
// seconds, and the screen offers the badges back. The timer drops
// the snapshot; after that the clear simply stands.
let notificationsUndo: {
  notificationIds: number[];
  threadMarkers: { name: string; last_read_message_id: number | null }[];
} | null = null;
let notificationsUndoTimer: number | null = null;
// The stored-findings list renders its first 30 rows until the
// owner asks for the rest (v140) — a badge change used to rebuild
// every stored row's DOM on a mid-range phone.
let notificationsShowAll = false;
const NOTIFICATIONS_RENDER_CAP = 30;

async function loadNotifications(): Promise<void> {
  const r = await api.notifications();
  if (r && r.ok && Array.isArray(r.notifications)) {
    notificationsList = r.notifications;
    notificationsUnread = typeof r.unread === "number" ? r.unread : 0;
    notificationsLoaded = true;
  }
}

// The bell's number: every stored finding still unread, plus every
// unseen Face message — one count for everything that needs the owner.
function notificationsBadgeCount(): number {
  return notificationsUnread + unreadConversations.reduce((n, x) => n + x.count, 0);
}

// Marking a conversation unread again, from its overflow menu: the
// server moves the marker back and answers with what is now unread.
async function markThreadUnseen(name: string): Promise<any> {
  const r = await api.markThreadUnread(name);
  if (r && r.ok && Array.isArray(r.unread)) {
    threadUnreadList = r.unread;
    await loadThreadUnread();
  }
  return r;
}
let threadNote = "";

async function loadThreadNote(name: string): Promise<void> {
  const r = await api.threadNote(name);
  threadNote = r && r.ok && typeof r.note === "string" ? r.note : "";
}
let threadTitle = "";

async function loadThreadTitle(name: string): Promise<void> {
  const r = await api.threadTitle(name);
  threadTitle = r && r.ok && typeof r.title === "string" ? r.title : "";
  if (threadTitle) threadTitlesList = [{ name, title: threadTitle, updated_at: new Date().toISOString() }, ...threadTitlesList.filter((t) => t.name !== name)];
  else threadTitlesList = threadTitlesList.filter((t) => t.name !== name);
}
// Every conversation carrying a custom title for this account, most
// recently titled first — so the Chat front can show a conversation
// under its custom title instead of only the Face name.
let threadTitlesList: { name: string; title: string; updated_at: string }[] = [];

async function loadThreadTitlesList(): Promise<void> {
  const r = await api.threadTitles();
  if (r && r.ok && Array.isArray(r.titles)) threadTitlesList = r.titles;
}

function titleForName(name: string): string {
  const entry = threadTitlesList.find((t) => t.name === name);
  return entry && entry.title ? entry.title : "";
}

function displayTitleForName(name: string): string {
  return titleForName(name) || labelForName(name);
}

// The Faces this account can chat with, in the order the chat
// presents them: owned Supernovas first, then owned Novas. The
// ownership rule is the server's own (ownsChatName in src/server.ts):
// a Supernova chats on its own owned row or the free code; a Nova
// chats on its own owned row, the Nova product (which opens every
// Nova), or the free code — and since Jan 1, 2027, the one assistant
// on a live free trial chats exactly as an owned one does, for
// either roster. The client only mirrors that gate for presentation
// — the server still refuses a chat it does not own.
function chatableFaces(): { name: string; label: string; isAtom: boolean }[] {
  const faces: { name: string; label: string; isAtom: boolean }[] = [];
  const allOwned = state?.freeCode === true;
  for (const p of (state?.supernovas || []) as any[]) {
    if (allOwned || p.owned || trialActiveFor(p.name)) faces.push({ name: p.name, label: superLabel(p), isAtom: false });
  }
  const ownsEveryAtom = allOwned || (state?.ownedProducts || []).includes("nova");
  for (const a of ATOMS) {
    if (ownsEveryAtom || trialActiveFor(a.name) || (state?.ownedNovas || []).includes(a.name))
      faces.push({ name: a.name, label: novaLabel(a), isAtom: true });
  }
  return faces;
}
// Every conversation carrying a note for this account, most recently
// noted first — the Chat front's notes view, so a note can be found
// again from the front instead of only inside its own thread.
let threadNotesList: { name: string; note: string; updated_at: string }[] = [];

async function loadThreadNotesList(): Promise<void> {
  const r = await api.threadNotes();
  if (r && r.ok && Array.isArray(r.notes)) threadNotesList = r.notes;
}
// Every tag on every conversation for this account — the Chat
// front's Tags card, gathering conversations by what they are for.
let threadTagsList: { name: string; tag: string; created_at: string }[] = [];

async function loadThreadTagsList(): Promise<void> {
  const r = await api.threadTags();
  if (r && r.ok && Array.isArray(r.tags)) threadTagsList = r.tags;
}
// The tags on the open thread, shown in the thread's overflow menu,
// which offers each one's removal.
let threadTags: string[] = [];

// Whether the composer's "Look something up" row is open in the
// thread. It lives behind the overflow menu now (Dec 8, 2026
// declutter): closed, the dock is the composer alone.
let researchOpen = false;

async function loadThreadTags(name: string): Promise<void> {
  const r = await api.threadTagsFor(name);
  threadTags = r && r.ok && Array.isArray(r.tags) ? r.tags : [];
}
// Starred messages: the ids starred in the open thread, so each
// message can show its Star/Unstar control, and every starred
// message across Faces for the Chat front's Starred view.
// Edit your own sent message: the id of the owner's message whose
// words are loaded in the composer for fixing, or null when the
// composer is composing. Set by the Edit button under one of the
// owner's messages, cleared on send, on cancel, and on leaving the
// thread — an edit never leaks into another conversation.
let editingMessageId: number | null = null;
let threadStarredIds: number[] = [];
let starredMessagesList: { photon: string; message_id: number; role: string; content: string; created_at: string; starred_at: string }[] = [];

function isStarredMessage(id: number): boolean {
  return threadStarredIds.includes(id);
}

async function loadThreadStarred(name: string): Promise<void> {
  const r = await api.threadStarred(name);
  threadStarredIds = r && r.ok && Array.isArray(r.starred) ? r.starred : [];
}

async function loadStarredMessagesList(): Promise<void> {
  const r = await api.starred();
  if (r && r.ok && Array.isArray(r.starred)) starredMessagesList = r.starred;
}
// Recently deleted conversations: a delete holds the whole
// conversation for 30 days, so a mistaken tap can be brought back
// from the Faces overflow. Summaries only — the words stay on the
// server until a restore lands. Loaded with the rest of the front,
// never polled, and the card is simply not there when nothing is held.
let recentlyDeletedList: {
  id: number;
  name: string;
  title: string | null;
  messageCount: number;
  deletedAt: string;
  expiresAt: string;
}[] = [];
let deleteForeverArmedId: number | null = null;

async function loadRecentlyDeleted(): Promise<void> {
  const r = await api.recentlyDeleted();
  if (r && r.ok && Array.isArray(r.recentlyDeleted)) {
    recentlyDeletedList = r.recentlyDeleted;
    if (!recentlyDeletedList.some((x) => x.id === deleteForeverArmedId)) deleteForeverArmedId = null;
  }
}

// A delete, a restore, and a delete-for-good each answer with every
// Faces-front list they can change. Take the server's word for the
// lot at once — wall order, badges, notes, titles, tags, stars and
// what is still held — instead of patching what the client held.
function applyConversationLists(r: any): void {
  if (!r) return;
  if (Array.isArray(r.pinnedFaces)) pinnedFaces = r.pinnedFaces;
  if (Array.isArray(r.activity))
    threadActivityNames = r.activity.map((x: any) => String(x.name || "")).filter(Boolean);
  if (Array.isArray(r.notes)) threadNotesList = r.notes;
  if (Array.isArray(r.titles)) threadTitlesList = r.titles;
  if (Array.isArray(r.tags)) threadTagsList = r.tags;
  if (Array.isArray(r.starred)) starredMessagesList = r.starred;
  if (Array.isArray(r.unreadConversations)) {
    unreadConversations = r.unreadConversations;
    threadUnreadList = r.unreadConversations.map((x: any) => ({ name: x.name, count: x.count }));
    if (!unreadConversations.length) markAllReadArmed = false;
  }
  if (Array.isArray(r.recentlyDeleted)) {
    recentlyDeletedList = r.recentlyDeleted;
    if (!recentlyDeletedList.some((x) => x.id === deleteForeverArmedId)) deleteForeverArmedId = null;
  }
}
// Conversation search on the Chat front: the last query and its
// results. Results are null until a search has run, so the front can
// tell "not searched yet" apart from "searched, nothing found".
let conversationSearchQuery = "";
let conversationSearchResults: any[] | null = null;
let toastTimer: number | null = null;
// Customization wizard: which Photon is being customized, which step,
// and the design-your-own tuning draft (answered yes/no, saved on Save).
let customizePhoton: string | null = null;
let customizeStep: number = 1;
let customizeDesign = false;
let customizeTuning: Record<string, boolean> = {};

// Live voice call screen (Step 5): turn-based only. One Photon at a time;
// the call screen replaces the thread until the owner ends the call.
let callPhotonName: string | null = null;
let callPhase: "checking" | "idle" | "recording" | "transcribing" | "speaking" | "blocked" = "checking";
let callHeard = "";
let callRecorder: MediaRecorder | null = null;
let callStream: MediaStream | null = null;
let callChunks: Blob[] = [];
let callAudio: HTMLAudioElement | null = null;

// Proactive checks, reminders, push (Step 3): loaded when the You
// tab opens, so the tab shows a loading line instead of stale or empty
// cards.
let proactiveData: any = null;
let proactiveLoading = false;
let remindersData: any[] | null = null;
let pushData: any = null;
let lastCheck: any = null;
let checkRunning = false;
let youLoading = false;

// Start My Day — the morning briefing Plug. dayOpen is a sub-view of
// the Chat tab, like the thread and the customizer. dayData is the last
// briefing response; the server is the source of truth, so every confirm
// re-fetches and the next item is always items[0]. dayHandled counts
// the items confirmed in this briefing session.
let dayOpen = false;
let dayData: any = null;
let dayLoading = false;
let dayBusy = false;
let dayHandled = 0;
let dayMoveOpen = false;

// Messenger (Step 9): Page threads, loaded with the Connected tab.
let messengerStatusData: any = null;
let messengerThreadsData: any[] | null = null;
let messengerOpenId: string | null = null;
let messengerOpenMessages: any[] | null = null;
let messengerOpenError = "";
// Pages connected from the app (a Page access token pasted in by the
// owner). Null means the server's Page, when one is set up. The token
// itself is never in this state: the server only ever sends back the
// Page id and name.
let messengerPagesData: any[] | null = null;
let messengerSelectedPageId: string | null = null;

// About you: what the owner tells Prism about themselves, loaded with
// the Inboxes tab. The form edits a local copy until Save.
let profileData: any = null;
let profileSaved = false;

// Memory imported from another AI. The parsed file waits on this device
// until the owner taps Import; nothing is sent by picking a file.
let memoryImportsData: any[] = [];
let memoryParsed: { source: string; title: string; content: string; summary: string } | null = null;
let memoryParseError = "";

// Stripe webhook status (Step 10): loaded when the Store tab opens.

// Structured memory facts (Stage 3): what Prism remembers, loaded
// with the You tab alongside reminders and push state.
let factsData: any[] = [];

// Invites and referrals (Stage 3): referral code/link, sent invites,
// referrals, and the credit balance, loaded with the You tab.
let invitesData: any = null;

// Delete-my-account two-tap state: the first tap arms the card, the
// second deletes. Rendering the You tab again disarms nothing — only
// the cancel tap or a finished delete does.
let accountDeleteArmed = false;

// ---------- Readability: text size + high contrast ----------
// Older eyes: text size (Normal / Large / Extra-large) and a
// high-contrast toggle, set from the Reading card in You, saved on
// this device only (localStorage). The classes ride on <html> so every
// reading surface follows — chat bubbles, cards, inbox rows, forms —
// and they are applied at module load, before the first render, so the
// app never flashes the wrong size. The composer keeps its layout: the
// input flexes and the send button is a fixed circle, so bigger text
// only wraps to more lines.
type ReadSize = "normal" | "large" | "xl";
const READABILITY_KEY = "prism.readability.v1";
let readSize: ReadSize = "normal";
let readContrast = false;
function loadReadability(): void {
  try {
    const raw = localStorage.getItem(READABILITY_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.size === "large" || p.size === "xl") readSize = p.size;
    if (typeof p.contrast === "boolean") readContrast = p.contrast;
  } catch {
    // A bad or unreadable value keeps the defaults.
  }
}
function applyReadability(): void {
  const el = document.documentElement;
  el.classList.toggle("read-large", readSize === "large");
  el.classList.toggle("read-xl", readSize === "xl");
  el.classList.toggle("read-contrast", readContrast);
}
function saveReadability(): void {
  try {
    localStorage.setItem(READABILITY_KEY, JSON.stringify({ size: readSize, contrast: readContrast }));
  } catch {
    // Storage unavailable: the setting still holds for this open.
  }
}
function setReadSize(size: ReadSize): void {
  readSize = size;
  saveReadability();
  applyReadability();
  render();
}
function setReadContrast(on: boolean): void {
  readContrast = on;
  saveReadability();
  applyReadability();
  render();
}
loadReadability();
applyReadability();


const SEND_SVG = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20V6M6 11l6-6 6 6" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// Starter chips (v152, first-minute audit): a fresh thread was a
// blank stage — the intro and nothing to ask. A few example asks now
// sit above the composer while the thread is empty; tapping one
// sends it, exactly as if it had been typed. The first message in
// the thread retires them.
const STARTER_PROMPTS = [
  "What's on my plate today?",
  "What did I miss while I was away?",
  "Help me draft a message",
  "Help me plan my week",
];

const NAV_ICONS: Record<Tab, string> = {
  chat: `<svg viewBox="0 0 24 24" fill="none"><path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  store: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 7h16l-1.5 12a1 1 0 0 1-1 .9h-11a1 1 0 0 1-1-.9L4 7Z M8 10V6a4 4 0 0 1 8 0v4" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  you: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="2"/><path d="M4 21a8 8 0 0 1 16 0" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
};

const view = () => document.getElementById("view") as HTMLElement;
const nav = () => document.getElementById("nav") as HTMLElement;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toast(msg: string, kind: "ok" | "err" = "ok") {
  const t = document.getElementById("toast") as HTMLElement;
  t.textContent = msg;
  t.className = "toast show " + kind;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.className = "toast";
  }, 4500);
}

// ---------- Character cards ----------
// A pop-up card for every product in the Store: tap a Photon portrait (or
// the More info button on a Spark, a Plug, a tier, or the Personality
// Builder) and the card opens with the stats and specifics, Amazon-style.
// The card lives in a persistent node outside #view, so a Store re-render
// behind it never wipes it, and it is opened and closed by direct DOM
// work, never through render(). Everything shown comes from the app's own
// product data — nothing is invented. Dismissal: the X, the Close button,
// a tap on the backdrop, or the Escape key.
let cardOpener: HTMLElement | null = null;
let cardCloseTimer: number | null = null;

function cardModal(): HTMLElement {
  return document.getElementById("card-modal") as HTMLElement;
}

function openCard(html: string, opener: HTMLElement | null) {
  const m = cardModal();
  cardOpener = opener;
  // A close still fading out is cancelled: its timer would otherwise
  // hide the card that just opened.
  if (cardCloseTimer) {
    window.clearTimeout(cardCloseTimer);
    cardCloseTimer = null;
  }
  m.innerHTML = html;
  m.hidden = false;
  // The card pops in; the backdrop locks the page behind it.
  requestAnimationFrame(() => m.classList.add("open"));
  document.body.style.overflow = "hidden";
  const x = m.querySelector<HTMLButtonElement>("[data-action='card-close']");
  if (x) x.focus();
}

function closeCard() {
  const m = cardModal();
  if (m.hidden) return;
  // Fade out first, then hide: hiding at once cuts the sheet off
  // mid-transition and reads as a snap. The timer is guarded so a
  // second close (or a reopen) while fading never strands the modal.
  m.classList.remove("open");
  if (cardCloseTimer) window.clearTimeout(cardCloseTimer);
  cardCloseTimer = window.setTimeout(() => {
    m.hidden = true;
    m.innerHTML = "";
    document.body.style.overflow = "";
    if (cardOpener && document.contains(cardOpener)) cardOpener.focus();
    cardOpener = null;
    cardCloseTimer = null;
  }, 400);
}

function cardShell(title: string, bodyHtml: string): string {
  return `<div class="card-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <button class="card-x" data-action="card-close" aria-label="Close">✕</button>
    ${bodyHtml}
    <button class="btn card-close-btn" data-action="card-close">Close</button>
  </div>`;
}

function cardStats(rows: [string, string][]): string {
  return `<dl class="card-stats">${rows
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
    .join("")}</dl>`;
}

// Prices never lead, and they are not merely hidden: no price,
// discount figure, checkout total, or checkout link is built into a
// page or an item sheet at all. pricingSheetHtml below runs only from
// the pricing-open tap, explanation first, then that one item.
function featureLabel(label: string): string {
  return label
    .replace("Switchboard email to contacts", "Switchboard — email to contacts")
    .replace("Proactive checks and reminders", "Checks and reminders");
}
function productDescription(p: (typeof PRODUCTS)[number]): string {
  // Client display wording only; the generated catalog is not hand-edited.
  const d = p.description
    .replace(/^one prompt that /, "One button that ")
    .replace(/^a single-purpose module that /, "Runs on its own: it ");
  return d.charAt(0).toUpperCase() + d.slice(1);
}
// The 14-day free trial — the standing public promise (the website
// states it on every page: "Every assistant starts with the same
// 14-day free trial"), surfaced in the app Dec 27, 2026, closing
// Finding 1 of the first-minute audit. The marketed terms, kept
// verbatim in substance: fourteen days, one real job, on your real
// work — no card, no charge, no auto-renew, a reminder on day 11,
// and it stops on day 14 unless you say go. Until Dec 27 the word
// "trial" appeared nowhere in the app: a stranger met a price first,
// and the promise never. Until Jan 1, 2027 every start button left
// the app for the trial form on the Labs site (which opened the
// visitor's email app with the request written out, and behind which
// no grant mechanism existed at all). The trial now starts HERE:
// POST /api/trial/start on the signed-in account, one assistant, one
// tap — see beginTrialStart. A start link carries the assistant's
// name when the surface already knows it (a Face's own card), and no
// name when it doesn't (the general trial lines), in which case the
// chooser asks.
function trialLinkHtml(text: string, name = ""): string {
  return `<button type="button" class="trial-link" data-action="trial-start"${name ? ` data-photon="${esc(name)}"` : ""}>${esc(text)}</button>`;
}
function trialLineHtml(): string {
  return `<p class="fine"><b>Every assistant starts with a 14-day free trial</b> — fourteen days, one real job, on your real work. No card, no charge, no auto-renew; it stops on day 14 unless you say go. ${trialLinkHtml("Start your free trial")}</p>`;
}

// The trial's standing, from the state the server computes fresh on
// every read (trialState in src/server/db.ts). `active` is the door:
// while it stands, the trial assistant's card and thread treat it as
// owned here exactly as the server's chat gate does.
function trialOf(): any {
  return (state as any)?.trial || null;
}
function trialActiveFor(name: string): boolean {
  const tr = trialOf();
  return !!tr && tr.started === true && tr.active === true && tr.photon === name;
}
// The day-14 line, Neil's approved wording (Jan 1, 2027) — the same
// words the server answers a chat with once the trial has stopped.
function trialExpiredLine(name: string): string {
  return `Your 14 days are up — ${name} has stopped, and everything from your trial is still here. Keep ${name} from the Store whenever you're ready.`;
}

// A trial start asked for before sign-in is parked here, the same
// pattern as the parked referral code: sign-in is a full-page trip to
// Google and back, so the ask has to survive it. The park carries the
// assistant's name when one was picked ("" when the ask was general)
// and the hour it was made; boot takes it up once, when the account
// is signed in, and only while it is fresh.
const TRIAL_INTENT_KEY = "prism5.trialIntent";
function parkTrialIntent(name: string): void {
  try {
    localStorage.setItem(TRIAL_INTENT_KEY, JSON.stringify({ name, at: Date.now() }));
  } catch {
    // Private mode: the ask lasts for this tap only.
  }
}
function takeTrialIntent(): { name: string } | null {
  try {
    const raw = localStorage.getItem(TRIAL_INTENT_KEY);
    if (!raw) return null;
    localStorage.removeItem(TRIAL_INTENT_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.at !== "number") return null;
    if (Date.now() - parsed.at > 24 * 60 * 60 * 1000) return null;
    return { name: typeof parsed.name === "string" ? parsed.name : "" };
  } catch {
    return null;
  }
}

// Every trial start in the app comes through here: a start link, the
// website's deep link (?trial=), or a parked intent taken up after
// sign-in. Three cases, in order: a trial already on the account (go
// to it, or say plainly that it has stopped); a guest (park the ask
// and take them to the sign-in card in the You tab — the trial starts
// on an account, not a browser); a signed-in visitor (start on the
// named assistant at once, or open the chooser when none was named).
async function beginTrialStart(name: string): Promise<void> {
  const tr = trialOf();
  if (tr && tr.started) {
    if (tr.active && tr.photon) {
      closeCard();
      tab = "chat";
      if (PHOTONS.some((x) => x.name === tr.photon)) openPhoton(tr.photon);
      else openThread(tr.photon);
    } else if (tr.photon) {
      toast(trialExpiredLine(tr.photon), "err");
    }
    return;
  }
  if (!(state as any)?.auth?.signedIn) {
    parkTrialIntent(name);
    tab = "you";
    youView = "account";
    connectionView = "";
    render();
    window.scrollTo(0, 0);
    toast("Sign in with Google to start your free trial — it follows you to any device.");
    return;
  }
  if (name) await doStartTrial(name);
  else openTrialChooser();
}

// The chooser: every assistant, one tap each. Shown only when a start
// was asked for without naming an assistant — a Face's own card names
// its Face and never lands here.
function openTrialChooser(opener: HTMLElement | null = null): void {
  const photonRows = PHOTONS.map(
    (p) => `<button class="plain-row" data-action="trial-pick" data-photon="${esc(p.name)}"><span><b>${esc(superLabel(p))}</b><small>${esc(p.tagline)}</small></span><span aria-hidden="true">›</span></button>`,
  ).join("");
  const atomRows = ATOMS.map(
    (a) => `<button class="plain-row" data-action="trial-pick" data-photon="${esc(a.name)}"><span><b>${esc(novaLabel(a))}</b><small>${esc(a.tagline)}</small></span><span aria-hidden="true">›</span></button>`,
  ).join("");
  openCard(
    cardShell(
      "Start your 14-day free trial",
      `<h2 class="card-title">Start your 14-day free trial</h2>
    <p>Fourteen days, one real job, on your real work. No card, no charge, no auto-renew — and a reminder on day 11. It stops on day 14 unless you say go.</p>
    <p class="fine">One trial per person, on one assistant. Pick the one you want to try:</p>
    <h3 class="section-title">Supernovas — for a business</h3>
    <div class="plain-list">${photonRows}</div>
    <h3 class="section-title">Novas — for your own day</h3>
    <div class="plain-list">${atomRows}</div>`,
    ),
    opener,
  );
}

// The one tap itself: the server starts the trial and answers with
// the fresh state; the client then walks straight into the trial
// assistant's thread, the way an owned Face's card does.
async function doStartTrial(name: string): Promise<void> {
  const r: any = await api.startTrial(name);
  if (r && r.ok) {
    await refreshState();
    closeCard();
    toast(r.message || `Your 14-day free trial of ${name} has started.`);
    tab = "chat";
    if (PHOTONS.some((x) => x.name === name)) openPhoton(name);
    else openThread(name);
    return;
  }
  if (r?.error === "trial_used") {
    await refreshState();
    toast(r.message || "Your 14-day free trial has already been started.", "err");
    return;
  }
  if (r?.error === "signin_required") {
    // The state this tap read was stale: park and route to sign-in,
    // exactly as a guest's tap does.
    parkTrialIntent(name);
    tab = "you";
    youView = "account";
    connectionView = "";
    render();
    window.scrollTo(0, 0);
    toast("Sign in with Google to start your free trial — it follows you to any device.");
    return;
  }
  toast(r?.message || "The trial didn't start just now. Try again.", "err");
}
function pricingButton(kind: string, id: string, line = ""): string {
  // On a Face's own pricing (a Photon or an Atom card) the trial link
  // names that Face, so the trial starts on the assistant the visitor
  // is looking at; on a product's or a tier's it stays general.
  const trialName = kind === "photon" || kind === "atom" ? id : "";
  return `${line ? `<p class="fine">${esc(line)}</p>` : ""}<button type="button" class="btn primary" data-action="pricing-open" data-kind="${esc(kind)}" data-id="${esc(id)}">See the price — in plain words</button><p class="fine">Or start with the free trial — every assistant starts with one: 14 days, no card, no charge. ${trialLinkHtml("Start yours", trialName)}</p>`;
}
function ownsPhoton(name: string): boolean {
  return state?.freeCode === true || trialActiveFor(name) || (state?.ownedSupernovas || []).includes(name);
}
function ownsAtom(name: string): boolean {
  return state?.freeCode === true || (state?.ownedNovas || []).includes(name) || (state?.ownedProducts || []).includes("nova");
}
function ownsProduct(slug: string): boolean {
  return state?.freeCode === true || (state?.ownedProducts || []).includes(slug);
}
type TierId = "supernova" | "satellite" | "upkeep" | "nova" | "personal-upkeep";
function ownsTier(tier: TierId): boolean {
  if (tier === "upkeep") return state?.upkeep === true || state?.freeCode === true;
  return ownsProduct(tier);
}

function photonCardHtml(p: (typeof PHOTONS)[number]): string {
  const owned = ownsPhoton(p.name);
  const face = superLabel(p);
  return cardShell(face, `
    <div class="card-hero card-arch">${archHtml(p.name, false)}</div>
    <h2 class="card-title">${esc(face)}</h2>
    <p class="card-kind">Supernova — the full helper · ${esc(p.pronoun)}</p>
    <p class="card-tagline">${esc(p.tagline)}</p>
    <p><b>What ${esc(face)} does out of the box:</b> ${esc(p.focus)}</p>
    <p class="card-intro">“${esc(p.intro.replaceAll("{name}", face))}”</p>
    <ul class="included-list">${BUSINESS_FEATURES.map((f) => `<li>${esc(featureLabel(f.label))}</li>`).join("")}</ul>
    ${cardStats([["Tuning", "Seven yes/no questions set how it talks, so it focuses on what matters to you"], ["Chats", "300 chats a month included with any purchase — free forever after"]])}
    <p class="fine">A Supernova starts with one focus, and learns the rest from you as you work — in time, it becomes a second you.</p>
    <div class="card-actions">${owned ? `<span class="owned-badge">Yours</span><button class="btn primary" data-action="card-chat" data-photon="${esc(p.name)}">Start chatting</button>` : pricingButton("photon", p.name, `Make ${face} yours when you're ready.`)}</div>`);
}

function productCardHtml(p: (typeof PRODUCTS)[number]): string {
  const owned = ownsProduct(p.slug);
  return cardShell(p.name, `
    <div class="card-hero"><img class="shelf-mark" src="/brand/gem.jpg" alt=""></div>
    <h2 class="card-title">${esc(p.name)}</h2>
    <p class="card-kind">${esc(p.kind)} · ${esc(p.category)}</p>
    <p class="card-tagline">${esc(productDescription(p))}</p>
    <p><b>How it works:</b> ${p.kind === "Spark" ? "One button, one job — press it and the job gets done, as often as you like." : "One job, done on its own in the background, without being asked."}</p>
    <p class="fine">Yours forever once bought — nothing is deleted and nothing is chased if you stop paying for anything monthly.</p>
    <div class="card-actions">${owned ? `<span class="owned-badge">Yours</span>` : pricingButton("product", p.slug)}</div>`);
}

function tierCardHtml(tier: TierId): string {
  const shell = (title: string, kind: string, body: string) =>
    cardShell(title, `<div class="card-hero"><img class="card-poster" src="/brand/starburst.jpg" loading="lazy" decoding="async" alt=""></div><h2 class="card-title">${esc(title)}</h2><p class="card-kind">${esc(kind)}</p>${body}<div class="card-actions">${ownsTier(tier) ? `<span class="owned-badge">Yours</span>` : pricingButton("tier", tier)}</div>`);
  if (tier === "supernova") return shell("Supernova", "The full helper", `<p>The full helper — every job duty, in one Face, written carefully and tested until it works; how it talks is set by seven plain yes/no questions.</p>${cardStats([["Tuning", "Seven yes/no questions set how it talks"], ["Chats", "300 chats a month included with any purchase — free forever after"]])}<p class="fine">The whole front office in one: messages, calendar, paperwork, and anything else that comes up — and it learns how you like things done.</p>`);
  if (tier === "satellite") return shell("Satellite", "One job duty", `<p>One Face, one job duty, written and tested the same careful way.</p>${cardStats([["Chats", "300 chats a month included with any purchase — free forever after"]])}`);
  if (tier === "nova") return shell("Nova", "For your own day", `<p>A helper for your own day: new mail that needs you, replies in your words, your calendar and reminders, a morning briefing, and gentle check-ins.</p><ul class="included-list">${PERSONAL_FEATURES.map((f) => `<li>${esc(featureLabel(f.label))}</li>`).join("")}</ul><p class="fine">The business set stays locked on Nova alone — it opens with a business helper — a Supernova or a Satellite — on the Business side.</p>${cardStats([["Chats", "300 chats a month included with any purchase — free forever after"]])}`);
  if (tier === "personal-upkeep") return shell("Personal Upkeep", "Optional care", `<p>Updates as they come out, and help first when you need it — only if you want it.</p><p class="fine">Never required. Every purchase already includes 300 chats a month, free forever.</p>`);
  return shell("Upkeep", "Optional care", `<p>${esc(UPKEEP_COPY.body)}</p>${cardStats([["Includes", UPKEEP_COPY.included.join(" · ")], ["Required?", "Never — every purchase already includes 300 chats a month, free forever"]])}`);
}

function personalityCardHtml(): string {
  return cardShell("Personality Builder", `<div class="card-hero"><img class="shelf-mark" src="/brand/gem.jpg" alt=""></div>
    <h2 class="card-title">Personality Builder</h2><p class="card-kind">Spark · one button, one job</p>
    <p class="card-tagline">Gives a Spark or Plug a personality of its own, for one that doesn't come with one.</p>
    <div class="card-actions">${pricingButton("personality", "personality-builder")}</div>`);
}

function pricingExplanationHtml(): string {
  return `<div class="pricing-body">
    <p><b>First, what are these things?</b> A Face is who you talk to in this app — an assistant with a name, a voice, and a job. Faces come in two kinds: a Supernova for a business, or a Nova for your own day. Each one has its own way of helping, like reading your messages with you, checking your calendar, or drafting notes in your words.</p>
    <p><b>A Spark</b> is one button for one job. You press it, it does that one job, and you can press it again as often as you like. It never runs out and it never dies. <b>A Plug</b> is the same idea, except you do not press anything. It runs on its own, in the background, and does its job without being asked.</p>
    <p><b>A Supernova</b> is the full helper. It is the whole front office in one: messages, calendar, paperwork, and anything else that comes up, and it learns how you like things done. <b>A Satellite</b> is a smaller version of the same thing, for one job at a time, with one way of talking and one way of looking. <b>Nova</b> is the helper for your own day, not a business: one inbox, with replies drafted in your words, your calendar and reminders, a morning briefing, and gentle check-ins. The business set — inbox, calendar and files worked in chat, Switchboard — email to contacts who have approved you, checks and reminders, more than one account, and a helper who knows your business — stays locked on Nova alone, and opens with a Supernova or a Satellite.</p>
    <p><b>Upkeep</b> is the care that keeps your helper working well: unlimited chats, updates as they come out, help first when you need it, and talking out loud instead of typing. Upkeep is never required. Every purchase already includes 300 chats a month, free forever, with no monthly payment needed.</p>
    <p><b>How paying works.</b> Some things you pay for once, and then they are yours forever. That is how Sparks, Plugs, Supernova, and Satellite work when you buy them outright. Or you can pay month by month instead. Paying monthly costs less at the start, and if you stop paying, the live help pauses until you start again. What you already bought stays on your phone, nothing is deleted and nothing is chased. Paying for two years at a time costs less each month, because you are committing for longer. Paying for a whole year at once costs the same as 11 months, so the 12th month is free. One more thing, up front: the card company adds a small fee of 3 percent, and the checkout page shows you the full total before you pay anything, so there are no surprises.</p>
    <p><b>Or start with the free trial.</b> Every assistant starts with the same 14-day free trial: fourteen days, one real job, on your real work — no card, no charge, no auto-renew, and a reminder on day 11. It stops on day 14 unless you say go. ${trialLinkHtml("Start your 14-day free trial")}</p>
    <p><b>Why does it cost what it does?</b> Each helper is written out, line by line, for the way you actually work, then tested until it works properly, and then kept working with updates. You are paying for that work, and for a helper that is built around your day, not a generic one.</p>
    <p><b>The small print, in plain words.</b> Everything carries a 14-day money-back promise: if it isn't for you, say so within 14 days and we refund you in full. If you buy Upkeep with your first purchase, you get 15 percent off your purchases while Upkeep stays on.</p>
    <p class="pricing-contact"><b>Questions? Please ask.</b> No question is too small, and you do not need to know anything about technology to ask it. Email us at <a href="mailto:prism5labscontact@gmail.com">prism5labscontact@gmail.com</a> or call <a href="tel:+19203937294">(920) 393-7294</a>. We will explain it in plain words, and help you pick what fits.</p>
  </div>`;
}

async function loadStripeStatus(): Promise<void> {
  try {
    const r = await api.stripeStatus();
    if (r && r.ok) stripeStatusData = r;
  } catch {
    // No answer: the pricing sheet simply leaves the unlock line out.
  }
}
function unlockLineHtml(): string {
  if (!stripeStatusData) return "";
  return `<p class="fine">${stripeStatusData.configured ? "A purchase unlocks by itself as soon as the payment lands." : "Automatic unlocks are off just now — a purchase still unlocks with a code, in You. Ask us if yours has not arrived."}</p>`;
}
type PriceField = { price: string; total: string; url: string };
function priceOffer(label: string, f: PriceField, hint: string, primary = true): string {
  return `<div class="pricing-offer"><p><b>${esc(label)}:</b> ${esc(f.price)} <span class="fine">(${esc(f.total)} at checkout)</span></p>${primary ? buyButton(buyUrl(f.url, hint), f.total, false) : `<a class="btn" href="${esc(buyUrl(f.url, hint))}" target="_blank" rel="noopener">Buy ${esc(label)} — ${esc(f.total)}</a>`}</div>`;
}
// Built ONLY in the pricing-open handler. Owned items never reach a
// buy link here either, even if state changed under an open sheet.
function pricingSheetHtml(kind: string, id: string): string {
  let title = "our helpers";
  let offers = "";
  let owned = false;
  if (kind === "photon") {
    const p = PHOTONS.find((x) => x.name === id); if (!p) return "";
    title = superLabel(p); owned = ownsPhoton(id);
    // A named Face is one-time only: generic monthly Supernova links
    // do not grant her, so they are never offered as if they did.
    offers = priceOffer("Once", SUPERNOVA, "Supernova-" + p.name);
  } else if (kind === "atom") {
    const a = ATOMS.find((x) => x.name === id); if (!a) return "";
    title = novaLabel(a); owned = ownsAtom(id);
    offers = priceOffer("Once", NOVA, "Nova-" + a.name);
  } else if (kind === "product") {
    const p = PRODUCTS.find((x) => x.slug === id); if (!p) return "";
    title = p.name; owned = ownsProduct(id);
    const sideNow = sideOrDefault();
    const first = sideNow === "personal" ? "personal" : "business";
    const second = first === "personal" ? "business" : "personal";
    const label = (x: string) => x === "personal" ? "Personal" : "Business";
    offers = priceOffer(label(first), p[first], `${p.slug}-${first}`) + priceOffer(label(second), p[second], `${p.slug}-${second}`, false);
  } else if (kind === "personality") {
    title = "Personality Builder";
    offers = `${cardStats([["Price", "$19–$25"]])}<p>There is no checkout for this one yet — ask us and we will set it up with you.</p><p><a href="mailto:prism5labscontact@gmail.com">prism5labscontact@gmail.com</a> · <a href="tel:+19203937294">(920) 393-7294</a></p>`;
  } else if (kind === "tier") {
    const tier = id as TierId; owned = ownsTier(tier);
    if (tier === "supernova") { title = "Supernova"; offers = priceOffer("Once", SUPERNOVA, "supernova") + priceOffer("Monthly", SUPERNOVA.monthly, "supernova-monthly", false) + priceOffer("2-year plan, monthly", SUPERNOVA.twoYear, "supernova-two-year", false) + priceOffer("Yearly", SUPERNOVA.annual, "supernova-annual", false); }
    else if (tier === "satellite") { title = "Satellite"; offers = priceOffer("Once", SATELLITE, "satellite") + priceOffer("Monthly", SATELLITE.monthly, "satellite-monthly", false) + priceOffer("2-year plan, monthly", SATELLITE.twoYear, "satellite-two-year", false) + priceOffer("Yearly", SATELLITE.annual, "satellite-annual", false); }
    else if (tier === "nova") { title = "Nova"; offers = priceOffer("Once", NOVA, "nova-personal") + priceOffer("Monthly", NOVA.monthly, "nova-monthly", false); }
    else if (tier === "personal-upkeep") { title = "Personal Upkeep"; offers = priceOffer("Monthly", PERSONAL_UPKEEP, "personal-upkeep"); }
    else { title = "Upkeep"; offers = priceOffer("Monthly", UPKEEP, "upkeep"); }
  } else {
    const personal = sideOrDefault() === "personal";
    const spark = PRODUCTS.find((p) => p.kind === "Spark")!;
    const plug = PRODUCTS.find((p) => p.kind === "Plug")!;
    const v = personal ? "personal" : "business";
    const row = (n: string, f: PriceField): [string, string] => [n, `${f.price} (${f.total} at checkout)`];
    offers = cardStats(personal
      ? [row("Nova, once", NOVA), row("Nova, monthly", NOVA.monthly), row("Personal Upkeep", PERSONAL_UPKEEP), row("A Spark", spark[v]), row("A Plug", plug[v])]
      : [row("Supernova, once", SUPERNOVA), row("Supernova, monthly", SUPERNOVA.monthly), row("Satellite, once", SATELLITE), row("Upkeep", UPKEEP), row("A Spark", spark[v]), row("A Plug", plug[v])])
      + `<p>Close this and tap a Face or a job — its own price, explained the same way, sits on its own card.</p>`;
  }
  const back = kind === "generic" ? "" : `<button type="button" class="btn" data-action="pricing-back" data-kind="${esc(kind)}" data-id="${esc(id)}">Back</button>`;
  // A guest's purchase lands on this device's anonymous account
  // (first-minute pass, Dec 27, 2026): say so before the figures, not
  // after the payment — signing in first is what carries a purchase
  // to another device.
  const guestLine = (state as any)?.auth?.signedIn
    ? ""
    : `<p class="fine">You are buying as a guest — it unlocks here, on this device. Sign in with Google first, and it follows you to any device.</p>`;
  return cardShell("Understand our pricing", `<h2 class="card-title">Understand our pricing</h2>${pricingExplanationHtml()}<div class="pricing-choice"><h3>For ${esc(title)}</h3>${owned ? `<span class="owned-badge">Yours</span>` : `${guestLine}${perkBanner()}${offers}${trialLineHtml()}`}${unlockLineHtml()}${sealStripHtml("If it isn't for you, say so within 14 days and we refund you in full.")}${back}</div>`);
}

function openPhotonCard(name: string, opener: HTMLElement | null) {
  const p = PHOTONS.find((x) => x.name === name);
  if (p) openCard(photonCardHtml(p), opener);
}

// An Atom's character card, mirroring a Photon's: portrait, tagline,
// focus and introduction. An owned Atom gets the same
// "Start chatting" button a Photon gets, opening its thread.
function atomCardHtml(a: (typeof ATOMS)[number]): string {
  // The Nova product opens every Atom's chat on the server, so its
  // owners count as owning each Atom here too.
  const owned =
    state?.freeCode === true ||
    trialActiveFor(a.name) ||
    (state?.ownedNovas || []).includes(a.name) ||
    (state?.ownedProducts || []).includes("nova");
  // An Atom's backstory, from the day the owner's account was created —
  // the same welcome material as a Photon's. Empty for accounts that
  // never signed in. It is read here, on the card, and again as the
  // thread intro when the thread is opened.
  const story = (state as any)?.backstories?.[a.name] || "";
  const body = `
    <div class="card-hero card-arch">${archHtml(a.name, true)}</div>
    <h2 class="card-title">${esc(novaLabel(a))}</h2>
    <p class="card-kind">Nova — for your own day · ${esc(a.pronoun)}</p>
    <p class="card-tagline">${esc(a.tagline)}</p>
    <p><b>What ${esc(novaLabel(a))} does out of the box:</b> ${esc(a.focus)}</p>
    <p class="card-intro">“${esc(a.intro.replaceAll("{name}", novaLabel(a)))}”</p>
    ${story ? `<p><b>How ${esc(novaLabel(a))} began:</b> ${esc(story)}</p>` : ""}
    <ul class="included-list">${PERSONAL_FEATURES.map((f) => `<li>${esc(featureLabel(f.label))}</li>`).join("")}</ul>
    <div class="card-actions">
      ${cardStats([["Chats", "300 chats a month included with any purchase — free forever after"]])}<p class="fine">A Nova is for your own day, not a business: your inbox, with replies drafted in your words, your calendar and reminders, a morning briefing, and gentle check-ins.</p>
      ${owned ? `<span class="owned-badge">Yours</span><button class="btn primary" data-action="card-chat-atom" data-atom="${esc(a.name)}">Start chatting</button>` : pricingButton("atom", a.name, `Make ${novaLabel(a)} yours when you're ready.`)}
    </div>`;
  return cardShell(novaLabel(a), body);
}

function openAtomCard(name: string, opener: HTMLElement | null) {
  const a = ATOMS.find((x) => x.name === name);
  if (a) openCard(atomCardHtml(a), opener);
}

function openProductCard(slug: string, opener: HTMLElement | null) {
  if (slug === "personality-builder") {
    openCard(personalityCardHtml(), opener);
    return;
  }
  const p = PRODUCTS.find((x) => x.slug === slug);
  if (p) openCard(productCardHtml(p), opener);
}

function openTierCard(tier: TierId, opener: HTMLElement | null) {
  openCard(tierCardHtml(tier), opener);
}

// Dismissal: a tap on the backdrop itself (not on the sheet), and the
// Escape key. The X and Close buttons go through the click handler.
document.addEventListener("click", (e) => {
  const m = cardModal();
  if (!m.hidden && e.target === m) {
    // A dismissal gets the swoosh, like every other dismissal.
    playSwoosh();
    closeCard();
  }
  // A tap anywhere outside an open thread menu closes it.
  const menu = document.querySelector(".thread-menu.open");
  if (menu && !(e.target as HTMLElement).closest(".thread-menu")) {
    menu.classList.remove("open");
    menu.querySelector(".thread-menu-btn")?.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const menu = document.querySelector(".thread-menu.open");
    if (menu) {
      menu.classList.remove("open");
      menu.querySelector(".thread-menu-btn")?.setAttribute("aria-expanded", "false");
      playSwoosh();
    }
    if (!cardModal().hidden) playSwoosh();
    closeCard();
  }
});

// Selects and file pickers answer with the click too: changing one is
// a tap, and the change event is the only place it lands.
document.addEventListener("change", (e) => {
  const el = e.target as HTMLElement;
  if (el.tagName === "SELECT" || (el.tagName === "INPUT" && ["file", "checkbox", "radio"].includes((el as HTMLInputElement).type))) playClick();
});

// ---------- Connected extras: Messages, Contacts, Calendar, Drive ----------
// Draft-first state: nothing sends, books, or cancels until the owner
// taps the confirm button on a review panel. These live outside `state`
// so a re-render never loses a draft the owner is looking at.
let textDraft: { to: string; toLabel: string; body: string } | null = null;
let bookDraft: { title: string; start: string; end: string; description: string; attendees: string[] } | null = null;
let confirmCancelId: string | null = null;
let driveQuery = "";
// Contacts imported from a .vcf / .csv file on the phone, waiting for the
// owner to tap "Request connection" on each one. Nothing is sent by the
// import itself; each tap files one friend-request email.
let importedContacts: { name: string; email: string; phone: string }[] = [];
let importSkipped = 0;

function fmtWhen(iso: string): string {
  if (!iso) return "";
  // All-day dates come back as YYYY-MM-DD; show the date, not midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(iso + "T12:00:00");
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function fmtDateOnly(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// Parse a .vcf (vCard) file into { name, email, phone } rows. Folded
// lines (a continuation starting with a space) are unfolded first.
function parseVcf(text: string): { name: string; email: string; phone: string }[] {
  const unfolded = text.replace(/\r\n[ \t]/g, "").replace(/\r[ \t]/g, "").replace(/\n[ \t]/g, "");
  const out: { name: string; email: string; phone: string }[] = [];
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    const lines = card.split(/\r\n|\r|\n/);
    let name = "", email = "", phone = "";
    for (const line of lines) {
      const m = line.match(/^([^;:]+)(?:;[^:]*)?:(.*)$/);
      if (!m) continue;
      const key = m[1].toUpperCase();
      const val = m[2].trim();
      if (key === "FN" && !name) name = val;
      else if (key === "EMAIL" && !email) email = val;
      else if (key === "TEL" && !phone) phone = val;
    }
    if (email) out.push({ name: name || email, email, phone });
    else importSkipped++;
  }
  return out;
}

// Parse a .csv file into { name, email, phone } rows. A header row with
// name / email / phone (or e-mail / tel / telephone) sets the columns;
// without one, the columns are taken as name, email, phone in order.
function parseCsv(text: string): { name: string; email: string; phone: string }[] {
  const rows: string[][] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    if (!raw.trim()) continue;
    const cells: string[] = [];
    let cur = "", inQ = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inQ) {
        if (ch === '"') {
          if (raw[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { cells.push(cur.trim()); cur = ""; }
      else cur += ch;
    }
    cells.push(cur.trim());
    rows.push(cells);
  }
  if (!rows.length) return [];
  const head = rows[0].map((c) => c.toLowerCase());
  const hasHeader = head.some((c) => ["name", "email", "e-mail", "phone", "tel", "telephone"].includes(c));
  const col = (names: string[]) => {
    for (const n of names) {
      const i = head.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const nameI = hasHeader ? col(["name"]) : 0;
  const emailI = hasHeader ? col(["email", "e-mail"]) : 1;
  const phoneI = hasHeader ? col(["phone", "tel", "telephone"]) : 2;
  const data = hasHeader ? rows.slice(1) : rows;
  const out: { name: string; email: string; phone: string }[] = [];
  for (const r of data) {
    const email = emailI >= 0 ? (r[emailI] || "") : "";
    const name = nameI >= 0 ? (r[nameI] || "") : "";
    const phone = phoneI >= 0 ? (r[phoneI] || "") : "";
    if (email && email.includes("@")) out.push({ name: name || email, email, phone });
    else importSkipped++;
  }
  return out;
}

function dedupeImported(rows: { name: string; email: string; phone: string }[]): { name: string; email: string; phone: string }[] {
  const seen = new Set<string>();
  const out: { name: string; email: string; phone: string }[] = [];
  for (const r of rows) {
    const key = r.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

// ---------- Memory from another AI ----------
// Parse a file the owner picked from their phone into one import: what
// they already told another assistant, so they keep continuity and do
// not start over. Accepted shapes, all read on this device only:
//   - ChatGPT export (.json): { conversations: [{ title, mapping: { id:
//     { message: { author: { role }, content: { parts: [...] } } } } }] }
//   - Claude export (.json): [{ name, chat_messages: [{ sender, text }] }]
//     or [{ name, messages: [{ role, content }] }]
//   - A plain list of messages (.json): [{ role, content }] or
//     { messages: [...] } or { conversations: [...] } in either shape.
//   - Notes (.md, .txt): the whole file as one memory note.
// Anything else says so plainly and imports nothing. A parsed import is
// capped at 200 messages and 1,000,000 characters; the server caps it
// again when it is stored.
const MEMORY_MAX_MESSAGES = 200;
const MEMORY_MAX_CHARS = 1_000_000;

function memoryLinesFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (typeof p === "string" ? p : typeof (p as any)?.text === "string" ? (p as any).text : ""))
    .filter(Boolean)
    .join("\n");
}

function memoryTurn(role: string, text: string): string | null {
  const t = String(text || "").trim();
  if (!t) return null;
  const who = role === "user" || role === "human" ? "You" : role === "assistant" ? "Assistant" : role;
  return `${who}: ${t}`;
}

function memoryFromChatGpt(data: any): { title: string; content: string; count: number } | null {
  const convos = Array.isArray(data?.conversations) ? data.conversations : null;
  if (!convos) return null;
  const lines: string[] = [];
  let count = 0;
  let title = "ChatGPT export";
  for (const c of convos) {
    if (count >= MEMORY_MAX_MESSAGES) break;
    const name = typeof c?.title === "string" && c.title ? c.title : "Conversation";
    if (convos.length === 1) title = `ChatGPT: ${name}`;
    const mapping = c?.mapping;
    if (!mapping || typeof mapping !== "object") continue;
    const nodes = Object.values(mapping) as any[];
    const turns: string[] = [];
    for (const n of nodes) {
      if (count >= MEMORY_MAX_MESSAGES) break;
      const msg = n?.message;
      if (!msg || typeof msg !== "object") continue;
      const role = msg.author?.role;
      if (role !== "user" && role !== "assistant") continue;
      const content = msg.content;
      if (!content || typeof content !== "object") continue;
      const text =
        content.content_type === "text" || Array.isArray(content.parts)
          ? memoryLinesFromParts(content.parts)
          : typeof content.text === "string"
            ? content.text
            : "";
      const turn = memoryTurn(role, text);
      if (turn) {
        turns.push(turn);
        count++;
      }
    }
    if (turns.length) lines.push(`--- ${name} ---\n${turns.join("\n")}`);
  }
  if (!count) return null;
  return { title, content: lines.join("\n\n").slice(0, MEMORY_MAX_CHARS), count };
}

function memoryFromClaude(data: any): { title: string; content: string; count: number } | null {
  const convos = Array.isArray(data)
    ? data
    : Array.isArray(data?.conversations)
      ? data.conversations
      : null;
  if (!convos) return null;
  const lines: string[] = [];
  let count = 0;
  let title = "Claude export";
  for (const c of convos) {
    if (count >= MEMORY_MAX_MESSAGES) break;
    const name = typeof c?.name === "string" && c.name ? c.name : typeof c?.title === "string" && c.title ? c.title : "Conversation";
    if (convos.length === 1) title = `Claude: ${name}`;
    const msgs = Array.isArray(c?.chat_messages)
      ? c.chat_messages
      : Array.isArray(c?.messages)
        ? c.messages
        : null;
    if (!msgs) continue;
    const turns: string[] = [];
    for (const m of msgs) {
      if (count >= MEMORY_MAX_MESSAGES) break;
      const role = m?.sender || m?.role;
      const text = typeof m?.text === "string" ? m.text : typeof m?.content === "string" ? m.content : memoryLinesFromParts(m?.content?.parts);
      const turn = memoryTurn(role, text);
      if (turn) {
        turns.push(turn);
        count++;
      }
    }
    if (turns.length) lines.push(`--- ${name} ---\n${turns.join("\n")}`);
  }
  if (!count) return null;
  return { title, content: lines.join("\n\n").slice(0, MEMORY_MAX_CHARS), count };
}

function memoryFromMessageList(data: any): { title: string; content: string; count: number } | null {
  const msgs = Array.isArray(data) ? data : Array.isArray(data?.messages) ? data.messages : null;
  if (!msgs) return null;
  const turns: string[] = [];
  for (const m of msgs) {
    if (turns.length >= MEMORY_MAX_MESSAGES) break;
    const role = m?.role || m?.sender;
    const text = typeof m?.content === "string" ? m.content : typeof m?.text === "string" ? m.text : memoryLinesFromParts(m?.content?.parts);
    const turn = memoryTurn(role, text);
    if (turn) turns.push(turn);
  }
  if (!turns.length) return null;
  return { title: "Message list", content: turns.join("\n").slice(0, MEMORY_MAX_CHARS), count: turns.length };
}

// Parse one picked file. Returns the import, or an error in plain words.
// Nothing is sent by parsing; the import only happens when the owner
// taps Import this memory.
function parseMemoryFile(
  name: string,
  text: string,
): { source: string; title: string; content: string; summary: string } | { error: string } {
  const lower = name.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    const clean = text.slice(0, MEMORY_MAX_CHARS);
    if (!clean.trim()) return { error: "That file is empty. Nothing was imported." };
    const title = name.replace(/\.(md|txt)$/i, "") || "Notes";
    return {
      source: "Notes file",
      title,
      content: clean,
      summary: `Notes from ${name}.`,
    };
  }
  if (!lower.endsWith(".json")) {
    return { error: "That file type is not accepted. Pick a .json export, or notes as .md or .txt." };
  }
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: "That file is not valid JSON. Nothing was imported." };
  }
  const parsed =
    memoryFromChatGpt(data) || memoryFromClaude(data) || memoryFromMessageList(data);
  if (!parsed) {
    return {
      error:
        "That file did not look like a ChatGPT export, a Claude export, or a plain list of messages. Nothing was imported.",
    };
  }
  const source =
    memoryFromChatGpt(data) ? "ChatGPT export" : memoryFromClaude(data) ? "Claude export" : "Message list";
  return {
    source,
    title: parsed.title,
    content: parsed.content,
    summary: `${parsed.count} message${parsed.count === 1 ? "" : "s"} from ${name}.`,
  };
}

function meterLine(): string {
  if (!state) return "";
  const m = state.meter;
  if (m.unlimited) return "Unlimited chat";
  return `${m.used} of ${m.limit} chats used this month`;
}

function meterBar(): string {
  if (!state) return "";
  const m = state.meter;
  if (m.unlimited) return `<div class="meter-bar"><div class="meter-fill" style="width:100%"></div></div>`;
  const pct = Math.min(100, Math.round((m.used / m.limit) * 100));
  return `<div class="meter-bar"><div class="meter-fill" style="width:${pct}%"></div></div>`;
}

// ---------- Start My Day — the morning briefing Plug ----------
// The briefing walks the day top to bottom, one item at a time. The
// server is the source of truth: every confirm re-fetches, so the next
// item is always items[0]. Nothing is edited until the owner taps a
// choice on that item; dayConfirm is the only call that edits anything.
function ownsStartMyDay(): boolean {
  return state?.freeCode === true || (state?.ownedProducts || []).includes("start-my-day");
}

function todayWindow(): { timeMin: string; timeMax: string; date: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const date = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  return { timeMin: start.toISOString(), timeMax: end.toISOString(), date };
}

async function loadDayBriefing() {
  if (dayLoading) return;
  dayLoading = true;
  render();
  const w = todayWindow();
  const r = await api.dayBriefing(w.timeMin, w.timeMax, w.date);
  dayLoading = false;
  if (r && r.ok) {
    dayData = r;
    dayMoveOpen = false;
  } else {
    toast(r?.error || "The briefing didn't come back. Try again.", "err");
  }
  render();
}

async function dayConfirmCurrent(action: string, extra?: Record<string, unknown>) {
  if (!dayData || dayBusy) return;
  const item = (dayData.items || [])[0];
  if (!item) return;
  dayBusy = true;
  const r = await api.dayConfirm(item.kind, item.id, action, extra);
  dayBusy = false;
  if (r && r.ok) {
    dayHandled++;
    dayMoveOpen = false;
    toast(r.message || "Done.");
    await loadDayBriefing();
  } else {
    toast(r?.message || "That didn't save. Try again.", "err");
    render();
  }
}

function dayMoveWith(start: Date) {
  const item = (dayData?.items || [])[0];
  if (!item) return;
  if (Number.isNaN(start.getTime())) {
    toast("That time doesn't work. Pick another.", "err");
    return;
  }
  if (item.kind === "event") {
    // Keep the event's length: end moves by the same amount as start.
    const dur =
      item.when && item.end ? Date.parse(item.end) - Date.parse(item.when) : 60 * 60 * 1000;
    const end = new Date(start.getTime() + Math.max(dur, 15 * 60 * 1000));
    dayConfirmCurrent("move", {
      start: start.toISOString(),
      end: end.toISOString(),
      title: item.title,
      description: item.description || undefined,
      location: item.location || undefined,
      attendees: item.attendees || [],
    });
  } else {
    dayConfirmCurrent("move", { when: start.toISOString() });
  }
}

function dayMoveQuick(when: string) {
  const item = (dayData?.items || [])[0];
  if (!item) return;
  const now = new Date();
  if (when === "later") {
    // Two hours from the item's time, or from now if it already started.
    const base = item.when ? new Date(item.when) : now;
    const from = new Date(Math.max(base.getTime(), now.getTime()));
    dayMoveWith(new Date(from.getTime() + 2 * 60 * 60 * 1000));
  } else {
    // Tomorrow: same time as the item, or 9 AM when it has no time.
    const base = item.when ? new Date(item.when) : null;
    if (base && !Number.isNaN(base.getTime())) {
      dayMoveWith(new Date(base.getTime() + 24 * 60 * 60 * 1000));
    } else {
      dayMoveWith(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0));
    }
  }
}

function renderDayBriefing(): string {
  const back = `<button class="back-btn" data-action="day-back">← Faces</button>`;
  if (dayLoading || !dayData) {
    return `<section class="front">${back}<div class="card"><h2>Start My Day</h2><p class="fine">Gathering today's items…</p></div></section>`;
  }
  const items = dayData.items || [];
  const counts = dayData.counts || { events: 0, reminders: 0, added: 0, total: 0 };
  const dateLabel = dayData.date ? fmtDateOnly(dayData.date) : "Today";
  const progress = `${dayHandled} handled · ${items.length} left`;
  const calNote =
    dayData.calendar && !dayData.calendar.connected
      ? `<p class="fine">${esc(dayData.calendar.message || "Calendar is not connected yet.")}</p><div class="row"><button class="btn" data-action="goto-connections">Connect Google</button></div>`
      : dayData.calendar && dayData.calendar.message
        ? `<p class="fine">${esc(dayData.calendar.message)}</p>`
        : "";
  let body = "";
  if (items.length) {
    const item = items[0];
    const whenLabel = item.when ? fmtTime(item.when) : "No set time";
    const endLabel = item.end ? ` — ${fmtTime(item.end)}` : "";
    const buttons =
      item.kind === "event"
        ? `<button class="btn primary" data-action="day-confirm" data-confirm="keep" ${dayBusy ? "disabled" : ""}>That's right</button>
           <button class="btn" data-action="day-move-show" ${dayBusy ? "disabled" : ""}>Move it</button>
           <button class="btn" data-action="day-confirm" data-confirm="cancel" ${dayBusy ? "disabled" : ""}>Cancel it</button>`
        : `<button class="btn primary" data-action="day-confirm" data-confirm="done" ${dayBusy ? "disabled" : ""}>Done</button>
           <button class="btn" data-action="day-move-show" ${dayBusy ? "disabled" : ""}>Move it</button>
           <button class="btn" data-action="day-confirm" data-confirm="skip" ${dayBusy ? "disabled" : ""}>Skip</button>`;
    const moveForm = dayMoveOpen
      ? `<div class="card day-move">
           <h3>Move it to when?</h3>
           <div class="row">
             <button class="btn small" data-action="day-move-quick" data-when="later">In 2 hours</button>
             <button class="btn small" data-action="day-move-quick" data-when="tomorrow">Tomorrow</button>
           </div>
           <div class="row">
             <input id="day-move-when" type="datetime-local" aria-label="New time">
             <button class="btn primary" data-action="day-move-custom">Move it</button>
           </div>
           <button class="btn small" data-action="day-move-show">Never mind</button>
         </div>`
      : "";
    body = `
      <div class="day-item">
        <p class="kind">${esc(item.source)}</p>
        <p class="day-when">${esc(whenLabel)}${esc(endLabel)}</p>
        <h3>${esc(item.title)}</h3>
        ${item.detail ? `<p>${esc(item.detail)}</p>` : ""}
      </div>
      <div class="row">${buttons}</div>
      ${moveForm}`;
  } else {
    body = `
      <h3>That's the day.</h3>
      <p>${dayHandled ? `You handled ${dayHandled} item${dayHandled === 1 ? "" : "s"} in this briefing.` : "Nothing on today's list."}${dayData.doneAddedToday ? ` ${dayData.doneAddedToday} added item${dayData.doneAddedToday === 1 ? "" : "s"} done today.` : ""}</p>`;
  }
  return `<section class="front">
    ${back}
    <div class="card day-card">
      <h2>Start My Day</h2>
      <p class="fine">${esc(dateLabel)} · ${esc(progress)}</p>
      <p class="fine">Today: ${counts.events} event${counts.events === 1 ? "" : "s"} · ${counts.reminders} reminder${counts.reminders === 1 ? "" : "s"} · ${counts.added} added</p>
      ${calNote}
      ${body}
      <h3>Add to today</h3>
      <form id="day-add-form" class="row day-add-form">
        <input id="day-add-title" type="text" maxlength="200" placeholder="Add something to today…" required aria-label="Item title">
        <input id="day-add-when" type="datetime-local" aria-label="When (optional)">
        <button class="btn primary" type="submit">Add to today</button>
      </form>
      <p class="fine">Anything you add joins today's plan and shows up here the next time you open the briefing.</p>
    </div>
  </section>`;
}


// ---------- Depth v9: the doorway (Dec 14, 2026) ----------
// Neil approved the v9 prototype and ordered it carried into the
// live app: one person standing in a painted atomic showroom, the
// house's own background art inside the doorway, her name wholly on
// ivory, and nothing else competing. Ten real pieces rotate —
// diner, rocket, launchpad, starburst, car, moonbase, saucer,
// spacestation, robot, raygun. Helmets and pilot stay held out:
// their large extra faces sit directly behind the Face and read as
// a second person in the doorway. Plates are separate cached files;
// since v135 the stage shows one still plate at a time — the
// standing Face's own piece, set once per Face — and the rotation,
// cross-fade and decode-ahead that once cycled them are gone.
// Faces, hair and costumes are the house heroes, untouched.
const ROOM_ART = ["diner", "rocket", "launchpad", "starburst", "car", "moonbase", "saucer", "spacestation", "robot", "raygun"];
// Each Face opens on her own piece (Juniper the diner, Barnstormer
// the rocket, Blueprint the launchpad and Ruby the starburst, as
// approved); the rest of the roster is dealt across the same ten.
const FACE_ROOM: Record<string, string> = {
  Prism: "starburst", Juniper: "diner", Encore: "saucer", Zero: "robot",
  Proof: "spacestation", Barnstormer: "rocket", Blueprint: "launchpad",
  Calendra: "moonbase", Shopbell: "car", Keystone: "spacestation",
  Vesper: "moonbase", Goldstar: "starburst", Mabel: "diner", Hazel: "car",
  Willa: "diner", Ruby: "starburst", Vera: "raygun", Sadie: "moonbase",
  Bea: "saucer", Flora: "car", Pierce: "robot", Iris: "spacestation",
  Clive: "robot", Nora: "rocket",
};
// Art direction by body, not by file box (the v8 lesson): capes,
// scarves, scrolls, bells and outstretched arms put the body off
// file centre, so every pose carries its own optical offset, lift
// and scale — grounded feet on the floor, airborne poses raised,
// headroom kept inside the arch. The same direction rides into the
// conversation crop and the Store arch. Prism has no full-figure
// cutout (she is the light the others split from), so she stands
// in the doorway as her own arched portrait, body centred.
function roomUrl(art: string): string {
  return `/rooms/room-${art}.webp`;
}
function artIndexForFace(name: string): number {
  const i = ROOM_ART.indexOf(FACE_ROOM[name] || "diner");
  return i < 0 ? 0 : i;
}
// A customized Photon may wear another Face's portrait; the figure
// and its direction follow the portrait actually shown.
function figureNameOf(name: string, isAtom: boolean): string {
  if (isAtom) return name;
  const p: any = PHOTONS.find((x) => x.name === name);
  return p ? portraitNameOf(p) : name;
}
function figureHtml(name: string, isAtom: boolean, cls: string, lazy = false, deferStage = false): string {
  const fig = figureNameOf(name, isAtom);
  // Every Face now stands in the doorway as a full painterly portrait
  // (v133, Dec 27, 2026, at Neil's word): the 1024x2048 paintings that
  // replaced both the flat pulp portraits and the alpha-keyed hero
  // cutouts — Ruby's cutout had lost her dark hair to the keying, so
  // the atom plate showed through it. The figures are the portraits
  // themselves, served from the Face's own folder and presented with
  // the same cover treatment Prism's portrait has always had (the
  // is-portrait rules stand beside is-prism in the stylesheet).
  // v134 (Dec 27, 2026): the cutout-era direction table is retired.
  // It nudged and scaled each cutout within the doorway (Ruby 16px
  // left at 0.96, Barnstormer raised 16px at 0.94); applied to a
  // full painting it shifted and shrank the whole panel off the
  // arch, so the painting floated in front of the room plate instead
  // of standing as the arch's content — Neil's word on his phone:
  // "They are not aligned." Prism's direction was always identity
  // (0, 0, 1); every portrait now takes exactly her presentation,
  // with no direction vars at all, and the is-portrait rules in the
  // stylesheet state the identity transform outright.
  // The portrait URLs carry the shell version (?v=144): images are
  // served with a month-long HTTP cache and the service worker's
  // asset cache survives shell bumps, so an unversioned swap never
  // reached installed phones — the retired pulp portrait kept
  // serving from cache after v127 replaced the file (the icon
  // lesson of v79, applied to a portrait). Bump the query with the
  // shell version whenever the portraits change again.
  const kind = ATOMS.some((x) => x.name === fig) ? "novas" : "supernovas";
  const enc = encodeURIComponent(fig);
  // v139 (Dec 27, 2026, smoothness pass): nobody is ever shown the
  // full 1024x2048 painting again. The stage and the thread head
  // take the mid-size stage derivative (640x1280, ~170 KB against
  // the painting's ~940 KB), and the wall/Store arches take the
  // 400x800 thumbnails the list rows already used — a full wall
  // scroll was pulling ~21 MB of paintings into 200 px tiles. A
  // stage neighbour is deferred one step further (deferStage): it
  // starts on its thumbnail and is upgraded to the stage
  // derivative the moment a swipe makes it the standing Face
  // (see go() in setupStage), so a first open fetches one stage
  // portrait, not three. The full painting remains the fallback
  // if a derivative is ever missing (data-full + the shared
  // __photonImgErr chain the list portraits use).
  const full = `/${kind}/${enc}.webp?v=144`;
  const stageSrc = `/${kind}/stage/${enc}.webp?v=144`;
  const thumbSrc = `/${kind}/thumbs/${enc}.webp?v=144`;
  const src = cls === "arch-figure" ? thumbSrc : deferStage ? thumbSrc : stageSrc;
  const stageAttr = deferStage && cls !== "arch-figure" ? ` data-stage-src="${stageSrc}"` : "";
  return `<img class="${cls}${fig === "Prism" ? " is-prism" : " is-portrait"}" src="${src}"${stageAttr} data-full="${full}" onerror="window.__photonImgErr(this,'${fig}')" alt="" ${lazy ? 'loading="lazy" ' : ""}decoding="async" draggable="false">`;
}
// The Store / All Faces arch: the Face's portrait IS the arch
// content, the name on ivory below — no art behind text. Since
// v133 the figure is a full painting that fills the arch outright
// (100% x 100%, cover), so the room plate that used to stand
// behind it is no longer emitted at all (v134): it was fetched,
// decoded and painted on every tile only to be covered, and
// wherever the retired direction transform had shifted the
// painting its edges showed through as a second, misaligned arch.
// Since v139 the arch is fed by the thumbnail derivative (see
// figureHtml): the presentation is unchanged — the painting still
// fills the arch — but a tile no longer downloads or decodes the
// full 1024x2048 painting to show it a few hundred pixels wide.
function archHtml(name: string, isAtom: boolean): string {
  return `<span class="face-arch" aria-hidden="true">${figureHtml(name, isAtom, "arch-figure", true)}</span>`;
}

type StageFace = { name: string; isAtom: boolean; direct: boolean };
let stageFaces: StageFace[] = [];
let stageName = "";
// The piece standing in the doorway when a Face was opened, so the
// conversation keeps the current piece above the paper.
let doorwayArt: { name: string; index: number } | null = null;
let stageDragging = false;

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function stageAction(f: StageFace): string {
  return f.direct
    ? `data-action="open-face" data-photon="${esc(f.name)}"`
    : f.isAtom
      ? `data-action="atom-info" data-atom="${esc(f.name)}"`
      : `data-action="photon-info" data-photon="${esc(f.name)}"`;
}
function stageLabelOf(f: StageFace): string {
  const rec: any = f.isAtom ? ATOMS.find((x) => x.name === f.name) : PHOTONS.find((x) => x.name === f.name);
  return f.direct ? displayTitleForName(f.name) : f.isAtom ? novaLabel(rec) : superLabel(rec);
}
function setupStage(): void {
  const stage = document.getElementById("face-stage");
  stageDragging = false;
  if (!stage || !stageFaces.length) return;
  let cur = Math.max(0, stageFaces.findIndex((f) => f.name === stageName));
  let rebuildTimer: number | null = null;
  let suppressClick = false;
  const figures = stage.querySelector(".stage-figures") as HTMLElement;
  const labelText = stage.querySelector(".stage-label-text") as HTMLElement;
  const plate = stage.querySelector(".stage-plate") as HTMLImageElement | null;

  // The doorway's changing background stays stopped (v134, Dec 27,
  // 2026, at Neil's word): no cross-fades, no 24s idle rotation, no
  // decode-ahead, no --px parallax — that machinery is deleted, not
  // paused. But a stage with nothing behind the standing Face read
  // as blank on his phone ("Now there's nothing in the background
  // on the app. It's just blank."), so v135 restores ONE still
  // plate: the current Face's own room, set once when the Face
  // changes, fetched once and painted once, with no transition on
  // it and nothing that ever moves it. noteDoorway also records
  // which piece the conversation keeps above the paper, as before.
  function noteDoorway(): void {
    doorwayArt = { name: stageFaces[cur].name, index: artIndexForFace(stageFaces[cur].name) };
    if (plate) {
      const src = roomUrl(ROOM_ART[doorwayArt.index]);
      if (plate.getAttribute("src") !== src) plate.src = src;
    }
  }

  function figureButton(i: number, pos: number): string {
    const f = stageFaces[i];
    const unread = f.direct ? unreadForName(f.name) : 0;
    return `<button type="button" class="stage-figure" data-p="${pos}" data-stage-index="${i}" ${stageAction(f)} ${pos ? 'tabindex="-1" aria-hidden="true"' : ""} aria-label="${f.direct ? "Talk to" : "Meet"} ${esc(stageLabelOf(f))}${unread ? `, ${unread} unread ${unread === 1 ? "message" : "messages"}` : ""}">${figureHtml(f.name, f.isAtom, "stage-figure-img", false, pos !== 0)}</button>`;
  }
  function buildFigures(): void {
    const n = stageFaces.length;
    figures.innerHTML =
      n === 1
        ? figureButton(cur, 0)
        : figureButton((cur - 1 + n) % n, -1) + figureButton(cur, 0) + figureButton((cur + 1) % n, 1);
  }
  function paintLabel(): void {
    const f = stageFaces[cur];
    const rec: any = f.isAtom ? ATOMS.find((x) => x.name === f.name) : PHOTONS.find((x) => x.name === f.name);
    const unread = f.direct ? unreadForName(f.name) : 0;
    labelText.innerHTML = `<h1>${esc(stageLabelOf(f))}${unread ? `<span class="stage-unread" role="img" aria-label="${unread} unread ${unread === 1 ? "message" : "messages"}">${unread > 99 ? "99+" : unread}</span>` : ""}</h1><p>${f.direct && isPinnedFace(f.name) ? "Pinned · " : ""}${esc(rec?.tagline || "")}</p>`;
    (stage!.querySelector(".stage-talk") as HTMLElement).outerHTML = `<button type="button" class="stage-talk" ${stageAction(f)} aria-label="${f.direct ? "Talk to" : "Meet"} ${esc(stageLabelOf(f))}"><span class="stage-talk-word">${f.direct ? "Talk" : "Meet"}</span><span class="stage-talk-arrow" aria-hidden="true">→</span></button>`;
  }
  function go(next: number, dir = 0): void {
    const n = stageFaces.length;
    if (n < 2) return;
    cur = ((next % n) + n) % n;
    stageName = stageFaces[cur].name;
    if (dir && !reducedMotion()) {
      // The standing figures travel: transform and opacity only,
      // then the new neighbours are built once the spring settles.
      // will-change rides along only for the travel itself (v140):
      // the figures no longer hold promoted layers while the stage
      // simply stands there.
      stage!.classList.add("travelling");
      figures.querySelectorAll(".stage-figure").forEach((el) => {
        const e = el as HTMLElement;
        e.dataset.p = String(Number(e.dataset.p || 0) - dir);
        if (e.dataset.p === "0") {
          e.removeAttribute("aria-hidden"); e.removeAttribute("tabindex");
          // A neighbour arriving at the centre is upgraded from its
          // thumbnail to the stage derivative (v139): the swipe has
          // committed to it, so now its portrait is worth the bytes.
          const img = e.querySelector("img[data-stage-src]") as HTMLImageElement | null;
          if (img && img.dataset.stageSrc) {
            img.src = img.dataset.stageSrc;
            delete img.dataset.stageSrc;
          }
        }
        else { e.setAttribute("aria-hidden", "true"); e.setAttribute("tabindex", "-1"); }
      });
      if (rebuildTimer) window.clearTimeout(rebuildTimer);
      const settled = cur;
      rebuildTimer = window.setTimeout(() => {
        stage!.classList.remove("travelling");
        if (cur === settled && stage!.isConnected) buildFigures();
      }, 620);
    } else {
      buildFigures();
    }
    paintLabel();
    noteDoorway();
  }

  stageName = stageFaces[cur].name;
  buildFigures();
  paintLabel();
  noteDoorway();

  // Silk: the swipe tracks the finger 1:1 with velocity, rAF-batched,
  // and the v8 race stays fixed — a queued frame is cancelled on
  // release, so a settled Face can never be left displaced by a
  // stale drag. Vertical movement stays the page's native scroll.
  let x: number | null = null;
  let lastX = 0, lastT = 0, vel = 0, raf = 0, pending = 0, dragged = false;
  stage.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".stage-top, .stage-label")) return;
    x = lastX = e.clientX; lastT = performance.now(); vel = 0; dragged = false;
  });
  stage.addEventListener("pointermove", (e) => {
    if (x === null) return;
    const d = e.clientX - x;
    const now = performance.now();
    if (Math.abs(d) > 6 && !dragged) {
      dragged = true; stageDragging = true; stage.classList.add("dragging");
      try { stage.setPointerCapture(e.pointerId); } catch { /* the drag still tracks */ }
    }
    if (now > lastT) vel = 0.75 * vel + 0.25 * ((e.clientX - lastX) / (now - lastT));
    lastX = e.clientX; lastT = now; pending = d;
    if (dragged && !raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        stage.style.setProperty("--drag", pending + "px");
      });
  });
  function endDrag(e: PointerEvent): void {
    if (x === null) return;
    cancelAnimationFrame(raf); raf = 0;
    const d = e.clientX - x;
    x = null; stageDragging = false; stage!.classList.remove("dragging");
    stage!.style.setProperty("--drag", "0px");
    if (dragged) {
      suppressClick = true;
      window.setTimeout(() => { suppressClick = false; }, 80);
      if (Math.abs(d) > 64 || Math.abs(vel) > 0.45) go(cur + (d < 0 ? 1 : -1), d < 0 ? 1 : -1);
    }
    dragged = false;
  }
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener("click", (e) => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  stage.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { e.preventDefault(); go(cur + 1, 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(cur - 1, -1); }
  });
}

// ---------- Faces ----------
// The people are the home screen. One portrait, one name, one line.
function faceTile(name: string, isAtom: boolean, owned: boolean, direct = owned): string {
  const photon: any = PHOTONS.find((x) => x.name === name);
  const atom: any = ATOMS.find((x) => x.name === name);
  const f = isAtom ? atom : photon;
  if (!f) return "";
  const label = owned ? displayTitleForName(name) : isAtom ? novaLabel(f) : superLabel(f);
  const portrait = archHtml(name, isAtom);
  const action = direct
    ? `data-action="open-face" data-photon="${esc(name)}"`
    : isAtom ? `data-action="atom-info" data-atom="${esc(name)}"` : `data-action="photon-info" data-photon="${esc(name)}"`;
  const unread = direct ? unreadForName(name) : 0;
  return `<button class="face-tile" ${action} aria-label="${direct ? "Talk to" : "Meet"} ${esc(label)}${unread ? `, ${unread} unread ${unread === 1 ? "message" : "messages"}` : ""}">${portrait}${unread ? `<span class="face-tile-unread" aria-hidden="true">${unread > 99 ? "99+" : unread}</span>` : ""}<span class="face-tile-name">${esc(label)}</span><span class="face-tile-line">${esc(f.tagline)}</span><span class="face-tile-focus">${esc(f.focus)}</span>${direct && isPinnedFace(name) ? `<span class="face-tile-pin">Pinned</span>` : owned && !direct ? `<span class="face-tile-pin">Yours</span>` : ""}</button>`;
}
function faceWall(ownedOnly: boolean): string {
  if (ownedOnly) {
    const faces = byPinThenActivity(chatableFaces());
    return `<div class="face-wall">${faces.map(f=>faceTile(f.name,f.isAtom,true)).join("")}</div>`;
  }
  const personal = sideOrDefault() === "personal";
  const roster = personal ? ATOMS.map(a=>({name:a.name,isAtom:true})) : PHOTONS.map(x=>({name:x.name,isAtom:false}));
  const mine = new Set(chatableFaces().map(f=>f.name));
  return `<div class="face-wall">${roster.map(f=>faceTile(f.name,f.isAtom,mine.has(f.name),false)).join("")}</div>`;
}
// The entire owned lot, each portrait still one tap to talk, with
// one plain pill under it to keep that Face close at hand or take
// it off. The pill sits outside the tile button, so talking and
// choosing never fight over the same tap.
function allFacesWall(): string {
  const faces = byPinThenActivity(chatableFaces());
  return `<div class="face-wall">${faces.map((f) => {
    const kept = isCloseAtHandFace(f.name);
    const label = displayTitleForName(f.name);
    return `<div class="face-cell">${faceTile(f.name, f.isAtom, true)}<button type="button" class="btn small close-at-hand-btn${kept ? " primary" : ""}" data-action="${kept ? "remove-close-face" : "keep-close-face"}" data-photon="${esc(f.name)}" aria-pressed="${kept}" aria-label="${kept ? `Remove ${esc(label)} from close at hand` : `Keep ${esc(label)} close at hand`}">${kept ? "Remove from Close at hand" : "Keep close at hand"}</button></div>`;
  }).join("")}</div>`;
}
function rowButton(action: string, view: string, label: string, note = ""): string {
  return `<button class="plain-row" data-action="${action}" data-view="${esc(view)}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ""}</span><span aria-hidden="true">›</span></button>`;
}
function smallScreen(title: string, backAction: string, body: string): string {
  return `<section><button class="back-btn" data-action="${backAction}">← Back</button><h1 class="page-title">${esc(title)}</h1>${body}</section>`;
}

function renderChatFront(): string {
  const mine = chatableFaces();
  const notesHtml = threadNotesList.length
    ? `<div class="card" id="thread-notes">
        <h3>Your notes</h3>
        ${threadNotesList
          .map(
            (n) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(n.name || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(n.name || "")))}</span><span class="inbox-snippet">${esc(String(n.note || ""))}</span><span class="inbox-meta">Note · ${esc(fmtWhen(String(n.updated_at || "")))}</span></button>`,
          )
          .join("")}
      </div>`
    : "";
  // The Starred view across Faces: every message the owner starred,
  // each row opening that conversation. Like the notes view above,
  // the card simply isn't there when there is nothing to show.
  const starredHtml = starredMessagesList.length
    ? `<div class="card" id="starred-messages">
        <h3>Starred</h3>
        ${starredMessagesList
          .map(
            (s) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(s.photon || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(s.photon || "")))}</span><span class="inbox-snippet">${esc(String(s.content || ""))}</span><span class="inbox-meta">Starred · ${esc(fmtWhen(String(s.starred_at || "")))}</span></button>`,
          )
          .join("")}
      </div>`
    : "";
  // The Tags view across Faces: every tag the owner uses, with the
  // conversations carrying it, each row opening that conversation.
  // Like the notes view above, the card isn't there when there is
  // nothing to show.
  const tagsByTag = new Map<string, { name: string; tag: string; created_at: string }[]>();
  for (const entry of threadTagsList) {
    const rows = tagsByTag.get(entry.tag) || [];
    rows.push(entry);
    tagsByTag.set(entry.tag, rows);
  }
  const tagsHtml = threadTagsList.length
    ? `<div class="card" id="thread-tags">
        <h3>Tags</h3>
        ${[...tagsByTag.entries()]
          .map(
            ([tag, rows]) => `<p class="front-tag-group"><span class="front-tag-name">${esc(tag)}</span></p>` +
              rows
                .map(
                  (n) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(n.name || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(n.name || "")))}</span><span class="inbox-meta">Tagged · ${esc(fmtWhen(String(n.created_at || "")))}</span></button>`,
                )
                .join(""),
          )
          .join("")}
      </div>`
    : "";
  const searchResultsHtml =
    conversationSearchResults === null
      ? ""
      : conversationSearchResults.length === 0
        ? `<p class="fine">No conversations found for &ldquo;${esc(conversationSearchQuery)}&rdquo;.</p>`
        : conversationSearchResults
            .map(
              (r: any) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(r.photon || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(r.photon || "")))}</span><span class="inbox-snippet">${esc(String(r.snippet || ""))}</span><span class="inbox-meta">${esc(r.role === "user" ? "You" : r.role === "note" ? "Your note" : labelForName(String(r.photon || "")))} · ${esc(fmtWhen(String(r.created_at || "")))}</span></button>`,
            )
            .join("");
  // The unread list: who wrote while the owner was away, their
  // newest unseen line, one tap into the conversation — and, for
  // the owner who has caught up elsewhere, one confirmed tap to
  // clear every badge. It lives in the overflow, never on the wall,
  // and simply is not there when nothing is unread.
  const unreadTotal = unreadConversations.reduce((n, x) => n + x.count, 0);
  const unreadHtml = unreadConversations.length
    ? `<div class="card" id="unread-conversations">
        <h3>Unread</h3>
        ${unreadConversations
          .map(
            (u) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(u.name || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(u.name || "")))}</span><span class="inbox-snippet">${esc(String(u.snippet || ""))}</span><span class="inbox-meta">${u.count} unread ${u.count === 1 ? "message" : "messages"} · ${esc(fmtWhen(String(u.created_at || "")))}</span></button>`,
          )
          .join("")}
        ${markAllReadArmed
          ? `<p class="fine">Mark all ${unreadTotal} unread ${unreadTotal === 1 ? "message" : "messages"} read? The conversations stay exactly as they are — only the badges clear.</p>
             <div class="row"><button class="btn primary" data-action="mark-all-read-confirm">Yes, mark all read</button><button class="btn" data-action="mark-all-read-cancel">Keep the badges</button></div>`
          : `<div class="row"><button class="btn" data-action="mark-all-read-arm">Mark all read</button></div>`}
      </div>`
    : "";
  // Recently deleted: what a delete is still holding, until when,
  // one tap to bring it back whole and a confirmed tap to destroy
  // it early. In the overflow only, and not there at all when
  // nothing is held.
  const recentlyDeletedHtml = recentlyDeletedList.length
    ? `<div class="card" id="recently-deleted">
        <h3>Recently deleted</h3>
        <p class="fine">A deleted conversation is held whole for 30 days, then it is gone. Bringing one back never overwrites a conversation that already stands.</p>
        ${recentlyDeletedList
          .map((d) => {
            const face = labelForName(String(d.name || ""));
            const heading = d.title ? String(d.title) : face;
            const held =
              d.messageCount > 0
                ? `${d.messageCount} ${d.messageCount === 1 ? "message" : "messages"}`
                : "No messages — what was kept with it only";
            return `<div class="inbox-msg recently-deleted-row">
              <span class="inbox-subject">${esc(heading)}</span>
              <span class="inbox-meta">${d.title ? `${esc(face)} · ` : ""}${held} · Deleted ${esc(fmtWhen(String(d.deletedAt || "")))} · Held until ${esc(fmtWhen(String(d.expiresAt || "")))}</span>
              ${deleteForeverArmedId === d.id
                ? `<p class="fine">Delete this for good? It cannot be brought back afterwards.</p>
                   <div class="row"><button class="btn primary" data-action="deleted-forever-confirm" data-id="${esc(String(d.id))}">Yes, delete for good</button><button class="btn" data-action="deleted-forever-cancel">Keep it held</button></div>`
                : `<div class="row"><button class="btn" data-action="deleted-restore" data-id="${esc(String(d.id))}">Bring it back</button><button class="btn" data-action="deleted-forever-arm" data-id="${esc(String(d.id))}">Delete for good</button></div>`}
            </div>`;
          })
          .join("")}
      </div>`
    : "";
  const searchHtml = `
    <div class="card" id="conversation-search">
      <h3>Search your conversations</h3>
      <form id="conversation-search-form" class="row">
        <input id="conversation-search-input" type="search" placeholder="Search your conversations…" value="${esc(conversationSearchQuery)}" aria-label="Search your conversations">
        <button class="btn primary" type="submit">Search</button>
        ${conversationSearchQuery ? `<button class="btn" type="button" data-action="search-clear">Clear</button>` : ""}
      </form>
      ${searchResultsHtml}
      <p class="fine"><a href="${esc(api.exportAllUrl())}" download>Export all conversations</a> — one file you can open anywhere, with your conversations as they stand.</p>
    </div>`;
  const moreOpen = facesMoreOpen || !!conversationSearchQuery;
  if (moreOpen) facesMoreBuilt = true;
  const moreBody = facesMoreBuilt
    ? `${unreadHtml}${searchHtml}${notesHtml}${starredHtml}${tagsHtml}${recentlyDeletedHtml}`
    : "";
  const more = `<div class="faces-more disclosure${moreOpen ? " open" : ""}"><div class="collapse"><div class="collapse-inner faces-more-body">${moreBody}</div></div></div>`;
  // Only owned Faces can stand close at hand: a name no longer
  // owned (or no longer on a roster) simply does not count, and a
  // shortlist of nothing but such names leaves the wall unchanged.
  const closeFaces = byPinThenActivity(mine.filter((f) => isCloseAtHandFace(f.name)));
  const googleOffer = mine.length && googleConnectionState() === "not-connected"
    ? `<button class="plain-row quiet-offer" data-action="goto-connections"><span>Connect Google<small>So your Face can help with mail and calendar</small></span><span>›</span></button>` : "";
  const dayStrip = ownsStartMyDay() ? `<button class="day-strip" data-action="day-start"><img src="/brand/gem.jpg" alt=""><span>Start My Day</span></button>` : "";
  const moreBtn = `<button type="button" class="faces-more-btn" data-action="faces-more-toggle" aria-expanded="${moreOpen}" aria-label="Unread, search, notes, starred, tags and recently deleted">···</button>`;
  if (facesShowAll) {
    stageFaces = [];
    return `<section class="front faces-front">
    <div class="faces-head"><h1 class="page-title">Faces</h1>${moreBtn}</div>
    ${more}
    ${dayStrip}
    ${mine.length
      ? `<h2 class="faces-section-title">All Faces</h2>
    <p class="page-lede">Everyone you own. Tap a portrait to talk, or keep the Faces you use most close at hand.</p>
    ${allFacesWall()}`
      : `<h2 class="faces-section-title">All Faces</h2><p class="page-lede">Meet them — tap a portrait to see what each one does.</p>${faceWall(false)}`}
    <button class="plain-row" data-action="faces-close-at-hand"><span>${closeFaces.length ? "Close at hand" : "Faces"}<small>${closeFaces.length ? "Only the Faces you kept" : "Back to your Faces"}</small></span><span aria-hidden="true">›</span></button>
    ${googleOffer}
  </section>`;
  }
  // The doorway stands on the Faces the owner kept close at hand,
  // else everyone they own in pinned-then-recent order; an account
  // owning no one meets the side's roster the same way, one person
  // at a time. Everything the wall carried stays: All Faces and the
  // overflow in the stage's top corner, Start My Day, the shortlist
  // row and the Google offer in the native scroll below.
  stageFaces = mine.length
    ? (closeFaces.length ? closeFaces : byPinThenActivity(mine)).map((f) => ({ name: f.name, isAtom: f.isAtom, direct: true }))
    : (sideOrDefault() === "personal" ? ATOMS.map((a) => ({ name: a.name, isAtom: true, direct: false })) : PHOTONS.map((x) => ({ name: x.name, isAtom: false, direct: false })));
  return `<section class="front faces-front faces-stage-front">
    <div class="face-stage" id="face-stage">
      <div class="stage-room" aria-hidden="false">
        <img class="stage-plate" alt="" decoding="async" draggable="false">
        <div class="stage-figures"></div>
      </div>
      <header class="stage-top">
        <img class="stage-mark" src="/icons/icon-192.png" alt="Prism 5 Labs">
        <div class="stage-top-actions"><button type="button" class="stage-text-btn" data-action="faces-all">All Faces</button>${moreBtn}</div>
      </header>
      <div class="stage-label"><div class="stage-label-text"></div><button type="button" class="stage-talk" aria-label="Talk"><span class="stage-talk-word">Talk</span><span class="stage-talk-arrow" aria-hidden="true">→</span></button></div>
    </div>
    <div class="stage-below">
      ${more}
      ${dayStrip}
      ${mine.length
        ? closeFaces.length
          ? `<button class="plain-row" data-action="faces-all"><span>All Faces<small>Everyone you own — and who stays close at hand</small></span><span aria-hidden="true">›</span></button>`
          : `<button class="plain-row" data-action="faces-all"><span>Close at hand<small>Keep the Faces you use most here</small></span><span aria-hidden="true">›</span></button>`
        : `<p class="fine stage-hint">Swipe to meet them all. Tap the arrow to meet each one properly.</p>
      <button class="plain-row" data-action="faces-all"><span>All Faces<small>Meet them.</small></span><span aria-hidden="true">›</span></button>
      ${sideOrDefault() === "personal"
        ? `<button class="plain-row" data-action="side-pick" data-side="business"><span>Running a business instead?<small>Meet the Supernovas — the full helpers</small></span><span aria-hidden="true">›</span></button>`
        : `<button class="plain-row" data-action="side-pick" data-side="personal"><span>For your own day instead?<small>Meet the Novas — the personal helpers, from $79</small></span><span aria-hidden="true">›</span></button>`}`}
      ${googleOffer}
    </div>
  </section>`;
}

// A helper's backstory, from the day the owner's account was created.
// Display only, never saved into the thread. Empty for accounts that
// never signed in — the stories are an account-creation perk. Atoms
// carry backstories the same way Photons do.
function backstoryBlock(photon: string): string {
  const story = (state as any)?.backstories?.[photon];
  if (!story) return "";
  return `<div class="msg bot"><div><p><b>How ${esc(labelForName(photon))} began.</b></p><p>${esc(story)}</p></div></div>`;
}

// ---------- Chat thread ----------
function renderChatThread(): string {
  // One thread view for both rosters: a Photon, or an Atom when the
  // active name is not a Photon. Atoms have no customization, look
  // set, or call/report menu — those endpoints are Photon-only — so
  // an Atom thread is the plain conversation: its own portrait, its
  // own intro, and the same composer.
  const photon = PHOTONS.find((x) => x.name === activePhoton);
  const atom = photon ? undefined : ATOMS.find((x) => x.name === activePhoton);
  const p: any = photon || atom;
  if (!p) return renderChatFront();
  const isAtom = !!atom;
  const face = isAtom ? novaLabel(p) : superLabel(p);
  // The thread head's dropdown lists every Face this account can
  // chat with. The open thread's own Face is always among them, even
  // if a state refresh landed mid-conversation without it.
  const switchFaces = chatableFaces();
  if (!switchFaces.some((f) => f.name === p.name))
    switchFaces.unshift({ name: p.name, label: face, isAtom });
  const customized = !isAtom && !!(state as any)?.customizations?.[p.name];
  // The owner's chosen look set tints this Photon's chat surfaces.
  // The class lives on this section only — the brand bar and bottom
  // nav keep the house palette (readability spec §3A.6).
  const look = isAtom ? null : lookSetById(customFor(p.name).lookSet || "");
  // A streaming reply shows the waiting atom — a small orbiting
  // mark in the showroom's brass, with the face's own "on it" line —
  // until the first words land, so the conversation never sits
  // silent after the owner writes. It fades out as the reply begins
  // (appendStreamingText), per the FADE RULE.
  // Replies are plain text now (Dec 8, 2026 declutter): no avatar
  // rides on every message — the Face's presence is the portrait
  // superimposed over the top of the conversation, below.
  const botMsg = (text: string, streaming = false) =>
    `<div class="msg bot${streaming ? " streaming" : ""}"><p>${text ? esc(text) : `<span class="waiting" role="status"><span class="atom" aria-hidden="true"><span class="atom-ring"><span class="atom-electron"></span></span><span class="atom-core"></span></span><span class="waiting-line">${esc(face)} is on it…</span></span>`}</p></div>`;
  // No furniture on messages. A long press (or right-click / Enter
  // when focused) opens the one message action: star or unstar.
  const msgAttrs = (m: any) => typeof m.id === "number"
    ? ` tabindex="0" data-message-id="${esc(String(m.id))}" data-photon="${esc(p.name)}" data-starred="${isStarredMessage(m.id)}" aria-label="Message. Long press to ${isStarredMessage(m.id) ? "unstar" : "star"}."` : "";
  // Copy a message (Dec 19, 2026 nightly): every message with words
  // carries one quiet Copy button under it — the least furniture that
  // makes the action reachable by tap, keyboard, and screen reader,
  // where the long-press star is none of those. The button carries
  // the message's place in threadMessages, never its text; the words
  // are looked up at tap time, so nothing is duplicated into markup.
  const copyBtn = (m: any, index: number) =>
    hasCopyableText(m)
      ? `<button type="button" class="msg-copy${m.role === "user" ? " copy-user" : ""}" data-action="copy-message" data-message-index="${index}" aria-label="Copy this message">Copy</button>`
      : "";
  // Edit your own sent message (Dec 23, 2026 nightly): one quiet
  // Edit button under each of the owner's own saved messages, beside
  // Copy and in the same style — never under a Face's message, and
  // never under an optimistic bubble that is not saved yet. A saved
  // message the owner changed carries a discreet "edited" marker
  // under its words, on the owner's side like the buttons.
  const editBtn = (m: any, index: number) =>
    canEditMessage(m)
      ? `<button type="button" class="msg-edit" data-action="edit-message" data-message-index="${index}" aria-label="Edit this message">Edit</button>`
      : "";
  const editedMark = (m: any) =>
    isEditedMessage(m) ? `<span class="msg-edited">edited</span>` : "";
  const msgs = threadMessages.length
    ? threadMessages
        .map((m: any, index: number) =>
          m.role === "user"
            ? `<div class="msg-row message-actionable"${msgAttrs(m)}><div class="msg user"><p>${esc(m.content)}</p></div>${editedMark(m)}<span class="msg-actions">${editBtn(m, index)}${copyBtn(m, index)}</span></div>`
            : `<div class="msg-row message-actionable"${msgAttrs(m)}>${botMsg(m.content, !!m.streaming)}${copyBtn(m, index)}</div>`,
        )
        .join("")
    // Empty thread: the helper introduces itself, who it is and what it
    // was built for, instead of a generic greeting. Display only, never
    // saved into the thread. A signed-in owner also sees how this
    // helper began — the backstory from the day the account was created.
    : botMsg(p.intro.replaceAll("{name}", face)) + backstoryBlock(p.name);
  // The thread's particulars — the tagline, the chosen voice, the
  // owner's note and tags — live at the top of the overflow menu
  // now, not stacked in the header (Dec 8, 2026 declutter).
  const menuInfo = `
          <span class="thread-menu-info">${esc(p.tagline)}</span>
          ${customized ? `<span class="thread-menu-info">Voice: ${esc(voiceNameOf(p.name))}</span>` : ""}
          ${threadNote ? `<span class="thread-menu-info">Note: ${esc(threadNote)}</span>` : ""}
          ${threadTags.length ? `<span class="thread-tags">${threadTags.map((tag) => `<span class="thread-tag-chip">${esc(tag)} <button class="thread-tag-remove" data-action="remove-thread-tag" data-photon="${esc(p.name)}" data-tag="${esc(tag)}" aria-label="Remove the ${esc(tag)} tag">×</button></span>`).join("")}</span>` : ""}`;
  // Depth v9: the same room becomes the conversation — the piece
  // standing in the doorway when she was opened, her directed
  // figure cropped above one quiet paper sheet. No art behind a
  // word; the switch, menu, messages and composer are the real ones.
  const threadArt = doorwayArt && doorwayArt.name === p.name ? doorwayArt.index : artIndexForFace(p.name);
  return `
  <section class="thread${look ? ` look-${look.id}` : ""}">
    <div class="thread-scene">
      <img class="thread-plate" src="${roomUrl(ROOM_ART[threadArt])}" alt="" decoding="async" draggable="false">
      ${figureHtml(p.name, isAtom, "thread-figure")}
      <button class="thread-back" data-action="back-to-front" aria-label="Back to Faces"><span aria-hidden="true">‹</span></button>
    </div>
    <div class="thread-paper">
    <div class="thread-head">
      <div class="thread-title">
        <select id="face-switch" class="face-switch" aria-label="Choose who to chat with">${switchFaces
          .map(
            (f) =>
              `<option value="${esc(f.name)}"${f.name === p.name ? " selected" : ""}>${esc(f.label)}</option>`,
          )
          .join("")}</select>
        ${threadTitle ? `<span class="thread-custom-title">${esc(threadTitle)}</span>` : ""}
      </div>
      <div class="thread-menu">
        <button type="button" class="thread-menu-btn" data-action="thread-menu-toggle" aria-expanded="false" aria-label="More options">···</button>
        <div class="thread-menu-list">
          ${menuInfo}
          <button class="btn small" data-action="research-toggle">Look something up</button>
          <button class="btn small" data-action="mark-thread-unread" data-photon="${esc(p.name)}">Mark as unread</button>
          <button class="btn small" data-action="edit-thread-title" data-photon="${esc(p.name)}">Rename</button>
          <button class="btn small" data-action="edit-thread-note" data-photon="${esc(p.name)}">Note</button>
          <button class="btn small" data-action="add-thread-tag" data-photon="${esc(p.name)}">Tag</button>
          <button class="btn small" data-action="${isPinnedFace(p.name) ? "unpin-face" : "pin-face"}" data-photon="${esc(p.name)}">${isPinnedFace(p.name) ? "Unpin" : "Pin"}</button>
          <a class="btn small" href="${esc(api.threadExportUrl(p.name))}" download>Export</a>
          ${isAtom ? "" : `<button class="btn small" data-action="customize" data-photon="${esc(p.name)}">Customize</button>
          <button class="btn small call" data-action="call" data-photon="${esc(p.name)}">Talk out loud · Upkeep</button>
          <button class="btn small" data-action="report-prism" data-photon="${esc(p.name)}">Send this reply to Prism 5 Labs</button>`}
          <button class="btn small" data-action="delete-thread" data-photon="${esc(p.name)}">Delete conversation</button>
        </div>
      </div>
    </div>
    <div class="messages" id="messages">${msgs}</div>
    <div class="composer-dock">
      <div id="chat-error" class="chat-error" hidden></div>
      ${threadMessages.length === 0 ? `<div class="starter-chips" role="group" aria-label="Ideas to start with">${STARTER_PROMPTS.map((s) => `<button type="button" class="starter-chip" data-action="starter-chip" data-prompt="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : ""}
      ${editingMessageId !== null ? `<div class="edit-bar"><span>Editing your message</span><button type="button" class="edit-cancel" data-action="cancel-edit-message">Cancel</button></div>` : ""}
      <form id="chat-form" class="composer">
        <input id="chat-input" type="text" placeholder="${editingMessageId !== null ? "Fix your message…" : `Message ${esc(face)}…`}" autocomplete="off" aria-label="Message">
        <button class="send" type="submit" aria-label="${editingMessageId !== null ? "Save edited message" : "Send message"}">${SEND_SVG}</button>
      </form>
      ${researchOpen ? `<form id="research-form" class="research-row">
        <input id="research-input" type="text" placeholder="Look something up live…" autocomplete="off" aria-label="Look something up live">
        <button class="btn small" type="submit">Look it up</button>
      </form>
      <div id="research-results" class="research-results" hidden></div>` : ""}
    </div>
    </div>
  </section>`;
}

// ---------- Customization wizard ----------
// Mirrors the install steps: 1 name, 2 voice, 3 look. Every step
// skippable, progress saved per Photon, never blocks chatting.
async function saveCustom(patch: Record<string, unknown>): Promise<boolean> {
  if (!customizePhoton) return false;
  const r = await api.customizeSave(customizePhoton, patch);
  if (r && r.ok && r.customization) {
    if (!state.customizations) state.customizations = {};
    state.customizations[customizePhoton] = r.customization;
    return true;
  }
  toast("That didn't save. Try again.", "err");
  return false;
}

function finishCustom() {
  const name = customizePhoton || "";
  customizePhoton = null;
  customizeDesign = false;
  if (name) openThread(name);
  else render();
}

function renderCustomName(p: any, c: Customization): string {
  return `
  <div class="card">
    <h3>Step 1 — One name for your Face</h3>
    <p>One name, like the install. It replaces "${esc(p.name)}" in chat for this Supernova only.</p>
    <form id="custom-name-form" class="row">
      <input id="custom-name-input" type="text" maxlength="40" placeholder="${esc(p.name)}" value="${esc(c.faceName || "")}" aria-label="Face name">
      <button class="btn primary" type="submit">Save name &amp; continue</button>
    </form>
    <p class="fine">Leave it blank to keep ${esc(p.name)}.</p>
    <button class="btn" data-action="custom-skip-step">Skip this step</button>
  </div>`;
}

function renderCustomVoice(p: any, c: Customization): string {
  const face = c.faceName || p.name;
  if (customizeDesign) {
    const answered = TUNING_QUESTIONS.filter((q) => q.key in customizeTuning).length;
    const rows = TUNING_QUESTIONS.map((q) => {
      const v = customizeTuning[q.key];
      return `<div class="tune-row">
        <p>${esc(q.question)}</p>
        <button class="tune-yn ${v === true ? "on" : ""}" data-action="custom-tune" data-q="${q.key}" data-v="yes">${esc(q.yes)}</button>
        <button class="tune-yn ${v === false ? "on" : ""}" data-action="custom-tune" data-q="${q.key}" data-v="no">${esc(q.no)}</button>
      </div>`;
    }).join("");
    const readback =
      answered === TUNING_QUESTIONS.length
        ? `<p class="fine">Your tuned voice: ${esc(tuningStyle(customizeTuning as any))}</p>`
        : `<p class="fine">Answer all seven, then read it back and save it.</p>`;
    return `
    <div class="card">
      <h3>Step 2 — Design your own voice</h3>
      <p>Seven plain yes-or-no questions. No long forms.</p>
      ${rows}
      ${readback}
      <div class="row">
        <button class="btn primary" data-action="custom-tune-save">Save voice &amp; continue</button>
        <button class="btn" data-action="custom-design-back">Back to voices</button>
      </div>
    </div>`;
  }
  const opts = VOICES.map((v) => {
    const sel = c.voice === v.id;
    return `<button class="voice-opt ${sel ? "selected" : ""}" data-action="custom-voice" data-voice="${esc(v.id)}">
      <b>${esc(v.name)}${v.id === "house" ? " · Default" : ""}${sel ? " ✓" : ""}</b>
      <span>${esc(v.blurb)}</span>
    </button>`;
  }).join("");
  return `
  <div class="card">
    <h3>Step 2 — Pick a voice</h3>
    <p>This is how ${esc(face)} talks in chat. The house voice is the default. Live voice calls are an Upkeep extra — tap Call in the chat menu and talk out loud, turn by turn.</p>
    ${opts}
    <button class="btn" data-action="custom-skip-step">Skip this step</button>
  </div>`;
}

function renderCustomLook(p: any, c: Customization): string {
  const face = c.faceName || p.name;
  const currentPortrait = c.portrait || p.name;
  const portraits = PHOTONS.map(
    (x) => `
    <button class="portrait-pick ${currentPortrait === x.name ? "selected" : ""}" data-action="custom-portrait" data-portrait="${esc(x.name)}" aria-label="Use the ${esc(x.name)} portrait">
      ${portraitHtml(x.name, 64)}
      <span>${esc(x.name)}</span>
    </button>`,
  ).join("");
  const sets = LOOK_SETS.map(
    (s) => `
    <button class="look-pick ${c.lookSet === s.id ? "selected" : ""}" data-action="custom-look" data-look="${esc(s.id)}">
      <b>${esc(s.name)}${c.lookSet === s.id ? " ✓" : ""}</b>
      <span>${esc(s.blurb)}</span>
    </button>`,
  ).join("");
  return `
  <div class="card">
    <h3>Step 3 — Pick a face and a look</h3>
    <p>Which portrait ${esc(face)} wears in chat, and the colors and style around it.</p>
    <div class="portrait-grid">${portraits}</div>
    ${sets}
    <div class="row">
      <button class="btn primary" data-action="custom-finish">Save &amp; start chatting</button>
      <button class="btn" data-action="custom-skip-step">Skip this step</button>
    </div>
  </div>`;
}

function renderCustomize(): string {
  const p = PHOTONS.find((x) => x.name === customizePhoton);
  if (!p) return renderChatFront();
  const c = customFor(p.name);
  const face = c.faceName || p.name;
  const tabs = [1, 2, 3]
    .map((n) => {
      const label = n === 1 ? "Name" : n === 2 ? "Voice" : "Look";
      const cls = n === customizeStep ? "active" : c.step >= n ? "done" : "";
      return `<button class="custom-step-tab ${cls}" data-action="custom-step" data-step="${n}">${n}. ${label}${c.step >= n && n !== customizeStep ? " ✓" : ""}</button>`;
    })
    .join("");
  return `
  <section class="customize">
    <button class="back-btn" data-action="custom-back">← Faces</button>
    <h2 class="page-title">Make ${esc(face)} yours</h2>
    <p class="page-lede">Before your first talk — thirty seconds to make this Face yours, or skip it entirely. Three quick steps; change any of it later, and nothing here blocks chatting.</p>
    <div class="custom-steps">${tabs}</div>
    ${customizeStep === 1 ? renderCustomName(p, c) : customizeStep === 2 ? renderCustomVoice(p, c) : renderCustomLook(p, c)}
    <button class="btn custom-skip-all" data-action="custom-skip-all">Skip all — start chatting</button>
  </section>`;
}

async function openPhoton(name: string) {
  activePhoton = name;
  const c = customFor(name);
  if (!c.done) {
    // First time with this Photon: offer the customization steps, like
    // the install. Skipping everything drops straight into chat, and
    // progress is saved so the owner picks up where they left off.
    customizePhoton = name;
    customizeStep = Math.min(3, (c.step || 0) + 1);
    customizeDesign = false;
    customizeTuning = {};
    render();
    return;
  }
  openThread(name);
}

async function openThread(name: string) {
  activePhoton = name;
  customizePhoton = null;
  researchOpen = false;
  editingMessageId = null;
  threadMessages = [];
  threadNote = "";
  threadTitle = "";
  threadStarredIds = [];
  threadLoading = true;
  render();
  const r = await api.thread(name);
  threadLoading = false;
  if (r && r.ok) {
    threadMessages = r.messages || [];
  } else {
    threadMessages = [];
  }
  if (r && r.ok && activePhoton === name) await markThreadSeen(name);
  await loadPinnedFaces();
  await loadThreadNote(name);
  await loadThreadTitle(name);
  await loadThreadTags(name);
  await loadThreadStarred(name);
  render();
  scrollMessages();
}

function scrollMessages() {
  const m = document.getElementById("messages");
  if (m) m.scrollTop = m.scrollHeight;
}

function showChatError(msg: string) {
  const e = document.getElementById("chat-error") as HTMLElement | null;
  if (e) {
    e.textContent = msg;
    e.hidden = false;
  }
}

// The live streaming bubble: the <p> inside the last bot message, so
// tokens can be appended without re-rendering the thread (a re-render
// would rebuild the composer and eat anything the owner is typing).
function streamingBubbleText(): HTMLElement | null {
  const box = document.getElementById("messages");
  const p = box?.querySelector(".msg.bot.streaming p");
  return p as HTMLElement | null;
}

function appendStreamingText(text: string) {
  const p = streamingBubbleText();
  if (!p) return;
  // The waiting atom fades out slowly as the first words land —
  // never a snap (FADE RULE). The words arrive beneath it while it
  // goes, and the mark leaves the DOM once the fade has run.
  const waiting = p.querySelector(".waiting");
  if (waiting) {
    waiting.classList.add("waiting-out");
    setTimeout(() => waiting.remove(), 700);
  }
  p.appendChild(document.createTextNode(text));
  // No auto-scroll: a landing reply fills in below; the view stays.
}

// Switchboard: send the Photon's latest reply to Prism 5 by email.
// The Photon drafts the report in chat; this button is the send. If the
// Prism 5 contact is not approved yet, the tap files the connection
// request instead, and nothing is sent until Prism 5 approves it.
async function reportToPrism(photon: string) {
  const last = [...threadMessages]
    .reverse()
    .find((m: any) => m.role === "assistant" && !m.streaming && String(m.content || "").trim());
  if (!last) {
    toast("Ask me to write the report first, then tap this.", "err");
    return;
  }
  const p = PHOTONS.find((x) => x.name === photon);
  const face = p ? faceNameOf(p) : photon;
  const r = await api.switchboardSend(
    photon,
    "prism5labstest@gmail.com",
    `Report from ${face}`,
    String(last.content),
    "Prism 5",
  );
  if (r && r.ok) toast("Report sent to Prism 5.");
  else if (r?.error === "connection_requested")
    toast("Connection request sent to Prism 5. Once they approve it, you can send reports.");
  else if (r?.error === "awaiting_approval")
    toast("Still waiting on Prism 5 to approve the connection.");
  else if (r?.error === "contact_declined") toast("Prism 5 declined the connection.");
  else if (r?.error === "gmail_not_connected")
    toast("Connect Gmail in You → Connections first, then send.", "err");
  else toast("That didn't send. Try again.", "err");
}

async function sendChat(text: string): Promise<string | null> {
  const input = document.getElementById("chat-input") as HTMLInputElement | null;
  // The keyboard goes away after sending, so the reply is readable
  // instead of hidden behind the text box.
  if (input) {
    input.value = "";
    input.blur();
  }
  const keepScroll = document.getElementById("messages")?.scrollTop ?? 0;
  const restoreScroll = () => { const m = document.getElementById("messages"); if (m) m.scrollTop = keepScroll; };
  const err = document.getElementById("chat-error") as HTMLElement | null;
  if (err) err.hidden = true;
  // Optimistic: show the user's message right away.
  threadMessages = [...threadMessages, { role: "user", content: text }];
  render();
  restoreScroll();
  // The reply bubble appears at once with the waiting atom, so the app
  // never looks dead while the reply is written. Tokens fill it in as they arrive.
  const streaming = { role: "assistant", content: "", streaming: true };
  threadMessages = [...threadMessages, streaming];
  render();
  restoreScroll();
  let gotText = "";
  let doneEv: any = null;
  let streamErr: any = null;
  let transportFailed = false;
  try {
    await api.chatStream(activePhoton || "", text, (ev) => {
      if (ev.delta) {
        gotText += ev.delta;
        streaming.content = gotText;
        appendStreamingText(ev.delta);
      }
      if (ev.done) doneEv = ev;
      if (ev.error) streamErr = ev;
    });
  } catch {
    transportFailed = true;
  }
  // Fold whatever arrived into the thread and render once, so the bubble
  // is a normal message from here on.
  threadMessages = threadMessages.filter((m) => m !== streaming);
  // Optimistic messages carry no saved id, so the long-press star had
  // nothing to act on until the thread was reopened. After a saved
  // reply, read the thread back once for its ids (scroll kept).
  const syncSavedIds = async () => {
    const name = activePhoton || "";
    const r = await api.thread(name);
    if (r && r.ok && activePhoton === name && Array.isArray(r.messages)) {
      threadMessages = r.messages;
      // The reply landed in front of the owner: seen, never a badge.
      await markThreadSeen(name);
    }
  };
  if (doneEv) {
    threadMessages = [...threadMessages, { role: "assistant", content: doneEv.reply || gotText }];
    if (doneEv.meter && state) state.meter = doneEv.meter;
    await syncSavedIds();
    render();
    restoreScroll();
    return doneEv.reply || gotText || null;
  }
  if (gotText) {
    // A partial reply is better than none: show what arrived, plus why it stopped.
    threadMessages = [...threadMessages, { role: "assistant", content: gotText }];
    render();
    restoreScroll();
    showChatError(streamErr?.message || "The reply stopped partway. Your words are still here — tap send and we'll try again.");
    restoreScroll();
    return gotText;
  }
  if (transportFailed) {
    // The stream never reached the server at all: one try on the plain
    // endpoint, which does not need streaming to work.
    const r = await api.chat(activePhoton || "", text);
    if (r && r.ok) {
      threadMessages = [...threadMessages, { role: "assistant", content: r.reply }];
      if (r.meter && state) state.meter = r.meter;
      await syncSavedIds();
      render();
      restoreScroll();
      return r.reply || null;
    }
    threadMessages = threadMessages.slice(0, -1);
    render();
    restoreScroll();
    showChatError(r?.message || "That one didn't get through. Your words are still here — tap send and we'll try again.");
    return null;
  }
  // The reply came back with an error and nothing arrived. The message was
  // not saved and the meter was not touched. Show why.
  threadMessages = threadMessages.slice(0, -1);
  render();
  showChatError(streamErr?.message || "That one didn't get through. Your words are still here — tap send and we'll try again.");
  return null;
}

// ---------- Live voice call screen (Step 5) ----------
// Turn-based only: the owner talks, then the Photon answers out loud.
// It is not a live phone call — there is no two-way audio, no barge-in.
// Mic record → POST /api/voice/transcribe → normal chat → POST /api/voice/say.
// The screen updates itself directly (no full render) while a turn is in
// flight, so the mic button and status line never lose their state.
let callStatusText = "";

function setCallStatus(text: string) {
  callStatusText = text;
  const el = document.getElementById("call-status");
  if (el) el.textContent = text;
}

function setCallPhase(phase: typeof callPhase) {
  callPhase = phase;
  const btn = document.getElementById("call-mic-btn") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = phase === "checking" || phase === "blocked" || phase === "transcribing" || phase === "speaking";
    btn.classList.toggle("recording", phase === "recording");
    btn.textContent = phase === "recording" ? "■ Stop" : "🎙️ Talk";
  }
  const heard = document.getElementById("call-heard");
  if (heard) heard.textContent = callHeard ? `You said: “${callHeard}”` : "";
}

function renderCallScreen(): string {
  const p = PHOTONS.find((x) => x.name === callPhotonName);
  if (!p) return renderChatFront();
  const face = faceNameOf(p);
  const blocked = callPhase === "blocked";
  const micDisabled = callPhase === "checking" || blocked;
  return `
  <section class="call-screen">
    <button class="back-btn" data-action="end-call">← Faces</button>
    <div class="call-hero card-arch">${archHtml(p.name, false)}</div>
    <h2 class="page-title">Call ${esc(face)}</h2>
    <p class="page-lede">You talk, then ${esc(face)} answers out loud — not a live phone call, so ${esc(face)} can't hear you while speaking.</p>
    <p id="call-status" class="call-status" role="status">${esc(callStatusText || "Checking voice…")}</p>
    <p id="call-heard" class="call-heard">${callHeard ? `You said: “${esc(callHeard)}”` : ""}</p>
    <button id="call-mic-btn" class="call-mic${callPhase === "recording" ? " recording" : ""}" data-action="call-mic" ${micDisabled ? "disabled" : ""}>${callPhase === "recording" ? "■ Stop" : "🎙️ Talk"}</button>
    ${blocked ? `<div class="row call-blocked-actions"><button class="btn primary" data-action="tier-info" data-tier="upkeep">About Upkeep</button></div>` : ""}
  </section>`;
}

async function openCall(name: string) {
  callPhotonName = name;
  callHeard = "";
  callStatusText = "Checking voice…";
  callPhase = "checking";
  render();
  // The existing gate: owns the Photon, and has Upkeep.
  const gate = await api.voice(name);
  if (!gate || !gate.ok) {
    setCallPhase("blocked");
    setCallStatus(gate?.error === "needs_upkeep" ? "Live voice comes with Upkeep." : "Live voice isn't available yet — that's on us, not your phone.");
    render();
    return;
  }
  const s = await api.voiceStatus();
  if (!s || !s.ok || !s.configured) {
    setCallPhase("blocked");
    setCallStatus(
      "Live voice isn't available yet — that's on us, not your phone.",
    );
    render();
    return;
  }
  if (!s.upkeep) {
    setCallPhase("blocked");
    setCallStatus("Live voice is set up, and it comes with Upkeep.");
    render();
    return;
  }
  setCallPhase("idle");
  setCallStatus("Tap the mic, talk, tap again — I'll answer out loud.");
}

function stopCallMedia() {
  if (callRecorder && callRecorder.state !== "inactive") {
    try {
      callRecorder.stop();
    } catch {
      // Already stopped.
    }
  }
  callRecorder = null;
  if (callStream) {
    callStream.getTracks().forEach((t) => t.stop());
    callStream = null;
  }
  if (callAudio) {
    callAudio.pause();
    callAudio = null;
  }
}

function endCall() {
  stopCallMedia();
  callPhotonName = null;
  callPhase = "idle";
  callHeard = "";
  render();
}

async function speakReply(photon: string, text: string) {
  const sayText = text.slice(0, 2000);
  setCallPhase("speaking");
  setCallStatus("Speaking…");
  const r = await api.voiceSay(photon, sayText);
  if (!r.ok || !r.blob) {
    setCallPhase("idle");
    setCallStatus(r.message || "I couldn't say that one out loud.");
    return;
  }
  if (r.fallback) {
    setCallStatus(
      "That voice isn't available out loud, so I'm using the house voice for this one.",
    );
  }
  if (!callAudio) callAudio = new Audio();
  const url = URL.createObjectURL(r.blob);
  const oldSrc = callAudio.src;
  callAudio.src = url;
  if (oldSrc.startsWith("blob:")) URL.revokeObjectURL(oldSrc);
  callAudio.onended = () => {
    if (callPhotonName) {
      setCallPhase("idle");
      setCallStatus("Tap the mic, talk, tap again — I'll answer out loud.");
    }
  };
  try {
    await callAudio.play();
  } catch {
    setCallPhase("idle");
    setCallStatus("The reply wouldn't play. Try again in a moment.");
  }
}

async function toggleCallMic() {
  const photon = callPhotonName || "";
  if (!photon) return;
  if (callRecorder && callRecorder.state === "recording") {
    callRecorder.stop(); // stopping ends the turn; transcription starts in onstop
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    setCallStatus("This phone can't record voice here.");
    return;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    setCallStatus("The microphone wasn't allowed — turn it on for this app and try again.");
    return;
  }
  callStream = stream;
  callChunks = [];
  const recorder = new MediaRecorder(stream);
  callRecorder = recorder;
  recorder.ondataavailable = (e) => {
    if (e.data.size) callChunks.push(e.data);
  };
  recorder.onstop = async () => {
    if (callStream) {
      callStream.getTracks().forEach((t) => t.stop());
      callStream = null;
    }
    callRecorder = null;
    setCallPhase("transcribing");
    setCallStatus("Heard you — writing that down…");
    const blob = new Blob(callChunks, { type: recorder.mimeType || "audio/webm" });
    const tr = await api.voiceTranscribe(photon, blob);
    if (!tr.ok || !tr.text || !tr.text.trim()) {
      setCallPhase("idle");
      setCallStatus(tr.message || "I didn't catch any words in that one.");
      return;
    }
    callHeard = tr.text.trim();
    setCallStatus(`You said: “${callHeard}”`);
    const heard = document.getElementById("call-heard");
    if (heard) heard.textContent = `You said: “${callHeard}”`;
    // The transcribed text goes through the normal chat, so it is saved
    // and metered exactly like a typed message.
    const reply = await sendChat(callHeard);
    if (!reply) {
      setCallPhase("idle");
      setCallStatus("The reply didn't come through. Try that again in a moment.");
      return;
    }
    await speakReply(photon, reply);
  };
  recorder.start();
  setCallPhase("recording");
  setCallStatus("Listening… tap stop when you're done.");
}

async function callPhoton(name: string) {
  await openCall(name);
}

// ---------- Contacts address book ----------
// Switchboard contacts: who this owner's Photons may reach. A contact
// starts pending and the recipient approves or declines by tapping a link
// in the request email, like a friend request. Only approved contacts
// receive sends, and the Photon matches names from this book only — it
// never guesses a name for an unknown number or address.
// Channels are derived from what the server stores, nothing invented:
// approved + email = email; approved + a phone number on file = texts
// too; pending or declined = nothing can be sent yet.
function channelsFor(c: any): string {
  if (c.status === "declined") return "Declined — nothing can be sent";
  if (c.status !== "approved") return "Waiting for approval — nothing can be sent yet";
  return c.phone ? "Email ✓ · Texts ✓" : "Email ✓ · Texts — add a phone number";
}

function renderSwitchboardContacts(): string {
  const contacts = (state?.contacts || []) as any[];
  const prism = contacts.find(
    (c: any) => String(c.address || "").toLowerCase() === "prism5labstest@gmail.com",
  );
  const others = contacts.filter(
    (c: any) => String(c.address || "").toLowerCase() !== "prism5labstest@gmail.com",
  );
  const statusWord = (s: string) =>
    s === "approved" ? "Approved — can send" : s === "declined" ? "Declined" : "Waiting for approval";
  const row = (c: any) =>
    `<div class="inbox-msg"><p class="inbox-subject">${esc(c.name || c.address)}</p><p class="inbox-meta">${esc(c.address)}${c.phone ? ` · ${esc(c.phone)}` : ""} · ${esc(c.photon)} · ${statusWord(c.status)}</p><p class="inbox-meta">Channels: ${esc(channelsFor(c))}</p></div>`;
  const owned = (state?.ownedSupernovas || []) as string[];
  const photonOpts = (owned.length ? owned : ["Prism"])
    .map((n: string) => `<option value="${esc(n)}">${esc(n)}</option>`)
    .join("");
  const importRows = importedContacts
    .map(
      (c, i) => `<div class="inbox-msg"><p class="inbox-subject">${esc(c.name)}</p><p class="inbox-meta">${esc(c.email)}${c.phone ? ` · ${esc(c.phone)}` : ""}</p><button class="btn small primary" data-action="import-add" data-idx="${i}">Request connection</button></div>`,
    )
    .join("");
  return `<div class="card" id="contacts">
    <h3>Contacts — address book</h3>
    <p class="fine">Switchboard is email and texts to approved contacts only — names come from this book, and an unknown number stays unknown, never guessed.</p>
    ${prism ? row(prism) : `<p class="fine">Prism 5 (prism5labstest@gmail.com) — no connection yet; ask a Supernova to write a report, then tap Report to Prism 5 in chat.</p>`}
    ${others.map(row).join("") || `<p class="fine">No other contacts yet.</p>`}
    <form class="contact-form">
      <h4>Add someone by hand</h4>
      <input name="name" type="text" placeholder="Name" required>
      <input name="address" type="email" placeholder="Email address" required>
      <input name="phone" type="tel" placeholder="Phone (optional — needed for texts)">
      <select name="photon" aria-label="Supernova">${photonOpts}</select>
      <button class="btn primary" type="submit">Send connection request</button>
    </form>
    <div class="import-box">
      <h4>Import from your phone</h4>
      <p class="fine">Pick a contacts file (.vcf or .csv) — read on this device only, and nothing is sent until you tap Request connection on a person.</p>
      <label class="btn" for="import-file">Choose a contacts file</label>
      <input id="import-file" type="file" accept=".vcf,.csv,text/vcard,text/csv" hidden>
      ${importedContacts.length ? `<p class="fine">${importedContacts.length} contact${importedContacts.length === 1 ? "" : "s"} ready to add.</p>${importRows}` : ""}
      ${importSkipped ? `<p class="fine">${importSkipped} row${importSkipped === 1 ? "" : "s"} skipped — no email address on them, and an email address is needed to send the request.</p>` : ""}
    </div>
  </div>`;
}

// ---------- Messages (texts & calls) ----------
// Status from GET /api/texts/status drives the honest state: until the
// server says a number is connected, the section is not shown at all —
// a "not connected, go fix the server" card is a dead end for the person
// using the app, and it makes the Connected page look unfinished. When
// Twilio is configured, the section appears with the real texts and calls.
function renderMessagesSection(): string {
  const st = state?.textsStatus;
  const configured = !!(st && st.ok && st.configured);
  if (!st) return `<div class="card" id="messages"><h3>Messages</h3><p class="fine">Loading…</p></div>`;
  if (!configured) return "";

  const texts = (state?.texts || []) as any[];
  const calls = (state?.calls || []) as any[];
  const textRows = texts.length
    ? texts
        .map(
          (m: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(m.direction === "outbound" ? `To ${m.toLabel || m.to}` : `${m.fromLabel || m.from} · inbound`)}</p><p class="inbox-snippet">${esc(m.body || "")}</p><p class="inbox-meta">${esc(m.direction === "outbound" ? String(m.to || "") : String(m.from || ""))} · ${esc(fmtWhen(m.createdAt || ""))}</p></div>`,
        )
        .join("")
    : `<p class="fine">No texts yet.</p>`;
  const callRows = calls.length
    ? calls
        .map((c: any) => {
          const isVm = c.status === "voicemail";
          const title = isVm
            ? `Voicemail from ${c.fromLabel || c.from}`
            : `${c.direction === "outbound" ? "Call to " + (c.toLabel || c.to) : "Call from " + (c.fromLabel || c.from)}`;
          const body = c.transcript
            ? esc(c.transcript)
            : isVm
              ? "Voicemail left, but no transcript came back."
              : c.status === "voicemail_failed"
                ? "Voicemail transcription failed — no transcript."
                : `Status: ${c.status}${c.durationSeconds != null ? ` · ${c.durationSeconds}s` : ""}`;
          return `<div class="inbox-msg"><p class="inbox-subject">${esc(title)}</p><p class="inbox-snippet">${body}</p><p class="inbox-meta">${esc(c.direction === "outbound" ? String(c.to || "") : String(c.from || ""))} · ${esc(fmtWhen(c.createdAt || ""))}${c.recordingUrl ? ` · <a href="${esc(c.recordingUrl)}" target="_blank" rel="noopener">Listen</a>` : ""}</p></div>`;
        })
        .join("")
    : `<p class="fine">No calls yet.</p>`;

  // Send box: approved contacts with a phone number only. The server
  // refuses anything else, and this list never offers it.
  const approved = ((state?.contacts || []) as any[]).filter(
    (c: any) => c.status === "approved" && c.phone,
  );
  const sendBox = approved.length
    ? textDraft
      ? `<div class="review-box">
          <h4>Review before sending</h4>
          <p><b>To:</b> ${esc(textDraft.toLabel)} (${esc(textDraft.to)})</p>
          <p class="review-body">${esc(textDraft.body)}</p>
          <div class="row">
            <button class="btn primary" data-action="text-send-confirm">Send text</button>
            <button class="btn" data-action="text-send-edit">Edit it</button>
          </div>
        </div>`
      : `<form id="text-form" class="text-form">
          <h4>Send a text</h4>
          <select name="to" aria-label="Send to">${approved
            .map((c: any) => `<option value="${esc(c.phone)}" data-label="${esc(c.name || c.address)}">${esc(c.name || c.address)} · ${esc(c.phone)}</option>`)
            .join("")}</select>
          <textarea name="body" rows="3" placeholder="Write the text…" required></textarea>
          <button class="btn primary" type="submit">Review text</button>
          <p class="fine">Only approved contacts are listed. Nothing sends until you review it and tap Send text.</p>
        </form>`
    : `<p class="fine">No approved contacts with a phone number yet — add one in Contacts, and once they approve, they'll show up here.</p>`;

  return `<div class="card" id="messages">
    <h3>Messages</h3>
    <p class="fine">Your number: ${esc(st.phoneNumber || "")} · Texts and calls go out from this number, only to contacts you've approved, and only when you tap send.</p>
    <h4>Texts</h4>
    ${textRows}
    <h4>Calls &amp; voicemail</h4>
    ${callRows}
    ${sendBox}
  </div>`;
}

// ---------- Calendar ----------
// Status from GET /api/calendar/status drives the honest state: until
// Google is signed in with the calendar permission, this section says
// so and points at the sign-in, and never guesses what's on the calendar.
function renderCalendarSection(): string {
  const st = state?.calendarStatus;
  if (!st) return `<div class="card" id="calendar"><h3>Calendar</h3><p class="fine">Loading…</p></div>`;
  if (!st.connected) {
    return `<div class="card" id="calendar"><h3>Calendar</h3>
      <p>${esc(st.message || "Calendar isn't connected yet.")}</p>
      ${st.googleConfigured === false
        ? ""
        : `<p class="fine">Connect Google in Connections. One sign-in covers both Calendar and Drive.</p>`}
    </div>`;
  }
  const events = (state?.calendarEvents || []) as any[];
  const busy = (state?.freeBusy || []) as any[];
  const eventRows = events.length
    ? events
        .map((ev: any) => {
          const cancelling = confirmCancelId === String(ev.id);
          return `<div class="inbox-msg"><p class="inbox-subject">${esc(ev.summary || "(no title)")}</p><p class="inbox-meta">${esc(fmtWhen(ev.start || ""))}${ev.end ? ` – ${esc(fmtWhen(ev.end || ""))}` : ""}${ev.location ? ` · ${esc(ev.location)}` : ""}</p>${ev.attendees && ev.attendees.length ? `<p class="inbox-meta">With: ${esc(ev.attendees.join(", "))}</p>` : ""}${ev.description ? `<p class="inbox-snippet">${esc(ev.description)}</p>` : ""}
          ${cancelling
            ? `<div class="row"><button class="btn primary" data-action="cal-cancel-confirm" data-id="${esc(String(ev.id))}">Yes, cancel it</button><button class="btn" data-action="cal-cancel-abort">Keep it</button></div>`
            : `<button class="btn small" data-action="cal-cancel" data-id="${esc(String(ev.id))}">Cancel event</button>`}
        </div>`;
        })
        .join("")
    : `<p class="fine">Nothing on the calendar in the next 7 days.</p>`;
  const busyRows = busy.length
    ? `<h4>Busy times</h4>` + busy.map((b: any) => `<p class="inbox-meta">Busy ${esc(fmtWhen(b.start || ""))} – ${esc(fmtWhen(b.end || ""))}</p>`).join("")
    : `<p class="fine">No busy times in the next 7 days.</p>`;
  const bookBox = bookDraft
    ? `<div class="review-box">
        <h4>Review before booking</h4>
        <p><b>${esc(bookDraft.title)}</b></p>
        <p class="inbox-meta">${esc(fmtWhen(bookDraft.start))} – ${esc(fmtWhen(bookDraft.end))}</p>
        ${bookDraft.description ? `<p class="inbox-snippet">${esc(bookDraft.description)}</p>` : ""}
        ${bookDraft.attendees.length ? `<p class="inbox-meta">Invite: ${esc(bookDraft.attendees.join(", "))}</p>` : ""}
        <div class="row">
          <button class="btn primary" data-action="cal-book-confirm">Book this event</button>
          <button class="btn" data-action="cal-book-edit">Edit it</button>
        </div>
      </div>`
    : `<form id="cal-book-form" class="book-form">
        <h4>Book an event</h4>
        <input name="title" type="text" placeholder="Title" required>
        <label class="field-label">Starts <input name="start" type="datetime-local" required></label>
        <label class="field-label">Ends <input name="end" type="datetime-local" required></label>
        <input name="attendees" type="text" placeholder="Invite (emails, comma-separated — optional)">
        <textarea name="description" rows="2" placeholder="Notes (optional)"></textarea>
        <button class="btn primary" type="submit">Review booking</button>
        <p class="fine">Nothing is booked until you review it and tap Book this event.</p>
      </form>`;
  return `<div class="card" id="calendar"><h3>Calendar</h3>
    <p class="fine">${esc(st.email || "")} · Next 7 days</p>
    ${eventRows}
    ${busyRows}
    ${bookBox}
    <button class="btn small" data-action="inbox-refresh">Refresh calendar</button>
  </div>`;
}

// ---------- Drive ----------
// Status from GET /api/drive/status drives the honest state. Files read
// as text (Docs as text, Sheets as CSV); a type that cannot be read says
// so plainly instead of inventing content.
function renderDriveSection(): string {
  const st = state?.driveStatus;
  if (!st) return `<div class="card" id="drive"><h3>Drive</h3><p class="fine">Loading…</p></div>`;
  if (!st.connected) {
    return `<div class="card" id="drive"><h3>Drive</h3>
      <p>${esc(st.message || "Drive isn't connected yet.")}</p>
      ${st.googleConfigured === false
        ? ""
        : `<p class="fine">Connect Google in Connections. One sign-in covers both.</p>`}
    </div>`;
  }
  const files = (state?.driveFiles || []) as any[];
  const fileRows = files.length
    ? files
        .map(
          (f: any) => `<div class="inbox-msg"><button class="drive-file" data-action="drive-open" data-id="${esc(String(f.id))}"><span class="inbox-subject">${esc(f.name || "(no name)")}</span><span class="inbox-meta">${esc(fmtDateOnly(f.modifiedTime || ""))}</span></button></div>`,
        )
        .join("")
    : `<p class="fine">No files found${driveQuery ? ` for “${esc(driveQuery)}”` : ""}.</p>`;
  // A read file no longer renders inline as a boxed pane: it opens as
  // a document page in the Level-2 sheet (see openDriveDocument,
  // called from the drive-open action), so this section is list only.
  const readBox = "";
  return `<div class="card" id="drive"><h3>Drive</h3>
    <p class="fine">${esc(st.email || "")}</p>
    <form id="drive-search-form" class="row">
      <input id="drive-search-input" type="search" placeholder="Search Drive…" value="${esc(driveQuery)}" aria-label="Search Drive">
      <button class="btn primary" type="submit">Search</button>
      ${driveQuery ? `<button class="btn" type="button" data-action="drive-clear">Clear</button>` : ""}
    </form>
    ${fileRows}
    ${readBox}
  </div>`;
}

// Messenger (Step 9): Facebook Page messaging only. Personal Messenger
// has no supported API, so the section says so instead of pretending.
// A Page can be connected from here with a Page access token, pasted in
// below; the token is tested before it is stored, and it is never shown
// back. Tap a thread to read it; a reply is drafted here and goes out
// only when the owner taps Send.
function renderMessenger(): string {
  const s = messengerStatusData as any;
  const threads = (messengerThreadsData || []) as any[];
  const pages = (messengerPagesData || []) as any[];
  const personal = `<p class="fine">Personal Messenger can't be connected here. Paste a personal thread into chat and your Face will read it there.</p>`;
  const connectForm = `<form id="page-connect-form" class="page-connect-form">
        <h4>Connect your Facebook Page</h4>
        <p class="fine">Meta asks for a long code for your Page — a Page access token, from Meta's developer pages. Paste it here; it is tested before it is stored, kept with your account like your Gmail sign-in, and never shown back.</p>
        <input name="token" type="password" placeholder="That code" aria-label="That code" required autocomplete="off">
        <button class="btn primary" type="submit">Connect this Page</button>
        <p class="fine">Connecting here lets you read Page threads and reply from the app.</p>
      </form>`;
  if (!s) return `<div class="card" id="messenger"><h3>Messenger</h3><p class="fine">Loading…</p></div>`;
  const usable = pages.length > 0 || s.configured;
  if (!usable) {
    return `<div class="card" id="messenger"><h3>Messenger</h3><p>Your business Facebook Page isn't connected yet.</p>${connectForm}${personal}</div>`;
  }
  // Which Page's threads are showing: a Page connected here, or the
  // server's Page when none is connected here.
  const pageChips = [
    ...pages.map(
      (p: any) => `<span class="page-chip${messengerSelectedPageId === String(p.pageId) ? " selected" : ""}">
        <button class="page-chip-btn" data-action="page-select" data-id="${esc(String(p.pageId))}">${esc(p.pageName || p.pageId)}</button>
        <button class="page-chip-x" data-action="page-disconnect" data-id="${esc(String(p.pageId))}" aria-label="Disconnect ${esc(p.pageName || p.pageId)}">✕</button>
      </span>`,
    ),
    ...(s.configured
      ? [`<span class="page-chip${messengerSelectedPageId === null ? " selected" : ""}">
        <button class="page-chip-btn" data-action="page-select" data-id="">Your Page</button>
      </span>`]
      : []),
  ].join("");
  const rows = threads
    .map(
      (t: any) => `<button class="inbox-msg msg-thread${messengerOpenId === t.id ? " open" : ""}" data-action="msg-thread" data-id="${esc(t.id)}">
      <span class="inbox-subject">${esc((t.participants || []).map((p: any) => p.name).filter(Boolean).join(", ") || t.id)}</span>
      <span class="inbox-snippet">${esc(t.snippet || "")}</span>
      <span class="inbox-meta">${esc(t.updatedTime || "")}${typeof t.unreadCount === "number" && t.unreadCount > 0 ? ` · ${t.unreadCount} unread` : ""}</span>
    </button>`,
    )
    .join("");
  let openHtml = "";
  if (messengerOpenId) {
    if (messengerOpenError) {
      openHtml = `<p class="chat-error">${esc(messengerOpenError)}</p>`;
    } else if (!messengerOpenMessages) {
      openHtml = `<p class="fine">Loading messages…</p>`;
    } else {
      const msgs = messengerOpenMessages
        .map(
          (m: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(m.from?.name || m.from?.id || "Page")}</p><p class="inbox-snippet">${esc(m.text || "")}</p><p class="inbox-meta">${esc(m.createdTime || "")}</p></div>`,
        )
        .join("");
      openHtml = `${msgs || `<p class="fine">No messages in this thread yet.</p>`}
      <form class="msg-send-form" data-id="${esc(messengerOpenId)}">
        <h4>Reply as the Page</h4>
        <textarea name="text" rows="3" placeholder="Write the reply…" required maxlength="2000"></textarea>
        <p class="fine">Draft it here, then tap send — nothing goes out until you do. Facebook only lets a Page reply inside the 24-hour window.</p>
        <button class="btn primary" type="submit">Send reply</button>
      </form>`;
    }
  }
  return `<div class="card" id="messenger"><h3>Messenger — your Page</h3>
    <p class="fine">Page messaging is connected. Replies go out only when you tap send.</p>
    ${pageChips ? `<div class="page-chips" aria-label="Choose a Page">${pageChips}</div>` : ""}
    ${rows || `<p class="fine">No Page conversations yet.</p>`}
    ${openHtml}
    ${connectForm}
    ${personal}</div>`;
}

// The Drive document page: the Level-2 sheet, a caption + card-title
// head, and the file's text at reading size on the page's own scroll —
// no inner scrollbar, no boxed pane (readability spec §3A.3).
function openDriveDocument(opener: HTMLElement | null) {
  const read: any = state?.driveFileRead;
  if (!read) return;
  const name = read.file?.name || "File";
  if (read.ok && read.readable) {
    openCard(
      cardShell(
        name,
        `<div class="doc-head"><p class="doc-meta">Document</p><h2 class="card-title">${esc(name)}</h2></div><pre class="drive-content">${esc(read.content || "")}</pre>${read.truncated ? `<p class="fine">Showing the beginning — the file is longer than that.</p>` : ""}`,
      ),
      opener,
    );
  } else if (read.ok && !read.readable) {
    openCard(
      cardShell(
        name,
        `<div class="doc-head"><h2 class="card-title">${esc(name)}</h2></div><p>${esc(read.message || "This file type cannot be read as text.")}</p>`,
      ),
      opener,
    );
  } else {
    openCard(
      cardShell(name, `<p class="chat-error">${esc(read.message || "That file didn't load. Try again.")}</p>`),
      opener,
    );
  }
}

async function reloadMessengerThreads() {
  const th = await api.messengerThreads(messengerSelectedPageId || undefined);
  if (th && th.ok) {
    messengerThreadsData = th.threads || [];
  } else {
    messengerThreadsData = [];
  }
}

async function openMessengerThread(id: string) {
  messengerOpenId = id;
  messengerOpenMessages = null;
  messengerOpenError = "";
  render();
  const r = await api.messengerMessages(id, messengerSelectedPageId || undefined);
  if (r && r.ok) {
    messengerOpenMessages = r.messages || [];
  } else if (r?.error === "messenger_not_configured") {
    messengerOpenError = "Facebook Page messaging isn't connected yet.";
  } else if (r?.error === "meta_error") {
    messengerOpenError = r.metaError?.message || r.message || "Meta refused that read.";
  } else {
    messengerOpenError = r?.message || "Those messages didn't load. Try again.";
  }
  render();
}

// ---------- Connect an account ----------
// One generic button, not three named slots. Tapping it asks what to
// connect: one Google sign-in for Gmail, Calendar, and Drive (redesign,
// Nov 19, 2026 — the old chooser offered Gmail and Calendar & Drive as
// two separate Google sign-ins; one consent now covers all three), an
// Outlook account (as many as you like, each a separate sign-in), or a
// Facebook Page (a Page access token, pasted in the Messenger section
// below). There is no separate chooser any more: each row of the
// Connections card carries its own single control, and a failed
// connect retries from the same sign-in it failed on (see
// connectErrorKind). Yahoo, Apple Mail, and other mail providers have
// no supported sign-in here, and texts, calls, and Facebook Page
// messaging are set up on the server, not from the app.
// Connect-return state, set once in init from the OAuth return params:
// justConnected puts a plain confirmation at the top of the Email
// section (a toast alone is too easy to miss), connectError puts the
// failure there with a one-tap retry. Both clear when the owner leaves
// Connected, or when a later load shows the account is fine.
let justConnected: "" | "gmail" | "google" | "outlook" | "imap" = "";
let connectError = "";
// Which sign-in failed, so the retry goes straight back to it.
let connectErrorKind: "" | "gmail" | "google" | "outlook" = "";
// IMAP providers (Yahoo, Apple Mail, Other), from the server; the
// connect form's select is built from these.
let imapProvidersData: any[] | null = null;
// The last IMAP connect result, shown under the connect form.
let imapConnectMsg = "";
let imapConnectOk = false;
// True while an inbox load is in flight: the Email section says
// "Checking your inbox…" instead of flashing the false "No email
// accounts connected yet" empty state before the data lands.
let inboxesLoading = false;
function nextGmailLabel(): string {
  const used = new Set((state?.inboxAccounts || []).map((a: any) => String(a.label || "")));
  let n = 1;
  while (used.has(`gmail-${n}`)) n++;
  return `gmail-${n}`;
}

function nextOutlookLabel(): string {
  const used = new Set((state?.outlookAccounts || []).map((a: any) => String(a.label || "")));
  let n = 1;
  while (used.has(`outlook-${n}`)) n++;
  return `outlook-${n}`;
}

function nextImapLabel(): string {
  const used = new Set((state?.imapAccounts || []).map((a: any) => String(a.label || "")));
  let n = 1;
  while (used.has(`imap-${n}`)) n++;
  return `imap-${n}`;
}

// ---------- Email summary cards ----------
// The inbox used to render every message the server returned, which
// read as an unbelievably huge dump. Now each account is a tidy
// summary: an unread count, then a short "needs attention" list —
// unread first, then the newest, capped at ten — and the whole message
// is one tap away. Older mail still lives in Gmail or Outlook (linked
// below the list); nothing here renders the entire inbox at once.
const EMAIL_SUMMARY_CAP = 10;

function emailRowHtml(m: any, provider: "gmail" | "outlook" | "imap", label: string): string {
  const unread = m.unread === true;
  return `<button class="inbox-msg email-row${unread ? " unread" : " read"}" data-action="email-open" data-provider="${provider}" data-label="${esc(String(label))}" data-id="${esc(String(m.id || ""))}">
      <span class="email-row-top"><span class="unread-dot" aria-hidden="true"></span><span class="inbox-subject">${esc(m.subject || "(no subject)")}</span></span>
      <span class="inbox-meta">${esc(m.from || "")} · ${esc(m.date || "")}</span>
      <span class="inbox-snippet">${esc(m.snippet || "")}</span>
    </button>`;
}

function emailCard(acct: any, provider: "gmail" | "outlook" | "imap"): string {
  const label = String(acct.label || "");
  const unreadCount = typeof acct.unreadCount === "number" ? acct.unreadCount : null;
  const unreadLine =
    unreadCount === null
      ? ""
      : unreadCount === 0
        ? `<p class="fine email-unread">All caught up — nothing unread.</p>`
        : `<p class="fine email-unread"><b>${unreadCount} unread</b></p>`;
  // Unread first, then the newest — the server already sends newest
  // first, and sort is stable, so unread messages rise without
  // scrambling the recency order inside each group.
  const msgs = [...(acct.messages || [])]
    .sort((a: any, b: any) => Number(b.unread === true) - Number(a.unread === true))
    .slice(0, EMAIL_SUMMARY_CAP);
  // A dead sign-in gets its remedy right here in the card: a reconnect
  // button for THIS account. (The old copy pointed at "the button
  // above", but the connections row shows no button at all when it
  // believes everything is connected — a dead end.) Gmail's sign-in
  // is the unified Google consent, so reconnecting here also restores
  // Calendar and Drive; Outlook's button restarts its own sign-in.
  // IMAP has no OAuth to restart — its remedy is the connect form
  // above, where the app-specific password is re-entered.
  const ranOut = acct.error === "token_failed" || acct.error === "auth_failed";
  const reconnectHref =
    provider === "gmail"
      ? `/api/oauth/google/start?accountId=${encodeURIComponent(getAccountId())}&label=${encodeURIComponent(label)}`
      : provider === "outlook"
        ? `/api/oauth/microsoft/start?accountId=${encodeURIComponent(getAccountId())}&label=${encodeURIComponent(label)}`
        : "";
  const errorHtml = ranOut
    ? provider === "imap"
      ? `<p class="chat-error">That account's sign-in ran out, so the inbox wouldn't open. Reconnect it from the button above — nothing was lost.</p>`
      : `<p class="chat-error">That account's sign-in ran out, so the inbox wouldn't open — nothing was lost.</p><div class="row"><a class="btn primary" href="${reconnectHref}">Reconnect this account</a></div>`
    : acct.error
      ? `<p class="chat-error">That inbox didn't answer just now. <button class="btn small" data-action="inbox-retry">Try again</button></p>`
      : "";
  // Gmail and Outlook have no disconnect in the app; an IMAP account
  // does, because its app-specific password must be removable here.
  // The provider name rides on the card, and the webmail link goes to
  // that provider's own webmail when there is one.
  const providerName =
    provider === "imap"
      ? String(acct.providerName || "Other mail")
      : provider === "outlook"
        ? "Outlook"
        : "Gmail";
  const webmailUrl =
    provider === "imap"
      ? String(acct.webmail || "")
      : provider === "outlook"
        ? "https://outlook.live.com/mail/"
        : "https://mail.google.com/";
  const webmail = webmailUrl
    ? `<p class="fine"><a href="${esc(webmailUrl)}" target="_blank" rel="noopener">Open in ${esc(providerName)}</a> for older mail.</p>`
    : "";
  const disconnect =
    provider === "imap"
      ? `<p class="fine"><button class="btn small" data-action="imap-disconnect" data-label="${esc(String(acct.label || ""))}">Disconnect this mailbox</button></p>`
      : "";
  return `<div class="card inbox-card">
        <h3>${esc(acct.title || acct.email || "Email")}</h3>
        <p class="fine">${esc(acct.email || "")} · ${esc(providerName)}</p>
        ${unreadLine}
        ${errorHtml || (msgs.length ? msgs.map((m: any) => emailRowHtml(m, provider, label)).join("") : `<p class="fine">Nothing in the inbox right now.</p>`)}
        ${msgs.length ? webmail : ""}
        ${disconnect}
        <form class="draft-form" data-label="${esc(String(acct.label || ""))}" data-provider="${provider}">
          <h4>Save a draft</h4>
          <input name="to" type="text" placeholder="To" required>
          <input name="subject" type="text" placeholder="Subject">
          <textarea name="body" rows="3" placeholder="Write the draft…" required></textarea>
          <button class="btn primary" type="submit">Save draft</button>
        </form>
      </div>`;
}

// ---------- Reading one email in full ----------
// A summary row opens the whole message in the character-card modal:
// subject, sender, date, and the plain-text body. While it loads the
// modal says so; if it fails, plain words and a one-tap retry.
let emailOpenRetry: { provider: "gmail" | "outlook" | "imap"; label: string; id: string } | null = null;

async function openEmailMessage(
  provider: "gmail" | "outlook" | "imap",
  label: string,
  id: string,
  opener: HTMLElement | null,
): Promise<void> {
  emailOpenRetry = { provider, label, id };
  openCard(cardShell("Message", `<p class="fine">Opening that message…</p>`), opener);
  const r: any =
    provider === "gmail"
      ? await api.gmailMessage(label, id)
      : provider === "outlook"
        ? await api.outlookMessage(label, id)
        : await api.imapMessage(label, id);
  if (r && r.ok) {
    emailOpenRetry = null;
    openCard(
      cardShell(
        r.subject || "Message",
        `<div class="doc-head"><p class="doc-meta">${esc(r.from || "")} · ${esc(r.date || "")}</p><h2 class="card-title">${esc(r.subject || "(no subject)")}</h2></div>
        <div class="email-body">${esc(r.body || "Nothing in the body.")}</div>`,
      ),
      opener,
    );
  } else {
    openCard(
      cardShell(
        "Message didn't open",
        `<h2 class="card-title">That message didn't open</h2>
        <p class="card-tagline">The inbox didn't answer just now. Nothing was changed.</p>
        <div class="card-actions"><button class="btn primary" data-action="email-retry-open">Try again</button></div>`,
      ),
      opener,
    );
  }
}

// ---------- Connections ----------
// The one named place for every connection (redesign, Nov 19, 2026):
// each service shows its state in plain words — Connected (with the
// account), Not connected, or Checking — and carries its own single
// control. There is no separate chooser any more: the Google row's
// button is the Google sign-in, the Outlook row's is Outlook's, the
// IMAP row carries its own connect form (Yahoo, Apple Mail, or any
// other IMAP mailbox, with an app-specific password), and the Page row
// jumps to the Messenger form below, where the Page token goes in. One
// Google sign-in covers Gmail, Calendar, and Drive; an account
// connected before that change shows Calendar and Drive as not
// connected until it signs in once more, and the row's button is the
// one place to do that. Gmail and Outlook have no disconnect in the
// app — a connected account stays connected — so a connected row shows
// a badge, not a button that pretends otherwise. An IMAP account does
// disconnect, from its card below, because its app-specific password
// must be removable here. The Facebook Page disconnects from its chip
// in the Messenger section, the one place that control lives.
function renderConnections(mode: "google" | "more" = "google"): string {
  const accounts = (state?.inboxAccounts || []) as any[];
  const outlookAccounts = (state?.outlookAccounts || []) as any[];
  const googleConfigured = state?.googleConfigured;
  const microsoftConfigured = state?.microsoftConfigured;
  const cal = (state as any)?.calendarStatus;
  const drv = (state as any)?.driveStatus;
  const pages = (messengerPagesData || []) as any[];

  // Google: Gmail, Calendar, Drive — one sign-in, three services.
  // While the first load is still flying, say Checking instead of
  // flashing a false "not connected".
  const googleChecking = inboxesLoading && !accounts.length && !cal && !drv;
  const gmailOn = accounts.length > 0;
  const calOn = cal?.connected === true;
  const drvOn = drv?.connected === true;
  const googleEmail = gmailOn ? String(accounts[0].email || "") : "";
  // A stored account whose sign-in Google has revoked still counts as
  // "on" by record — the row must not call that connected. Any Gmail
  // account whose last read came back token_failed / auth_failed is
  // broken, whatever the records say, and the row's job is to offer
  // the reconnect, not the badge.
  const brokenGmail = accounts.filter(
    (a: any) => a.error === "token_failed" || a.error === "auth_failed",
  );
  const gmailState = brokenGmail.length
    ? `Gmail — sign-in ran out${
        brokenGmail.length === 1 && brokenGmail[0].email
          ? ` for ${esc(String(brokenGmail[0].email))}`
          : ""
      }; reconnect needed`
    : gmailOn
      ? `Gmail — connected${googleEmail ? ` as ${esc(googleEmail)}` : ""}`
      : "Gmail — not connected";
  const googleState = googleChecking
    ? `<p class="fine">Checking your Google connection…</p>`
    : `<p class="fine">${gmailState} · Calendar — ${calOn ? "connected" : "not connected"} · Drive — ${drvOn ? "connected" : "not connected"}</p>`;
  const googleControl = googleChecking
    ? ""
    : !googleConfigured
      ? `<p class="fine">Google sign-in isn't available yet.</p>`
      : brokenGmail.length
        ? `<div class="row">${brokenGmail
            .map(
              (a: any, i: number) =>
                `<a class="${i === 0 ? "btn primary" : "btn"}" href="/api/oauth/google/start?accountId=${encodeURIComponent(getAccountId())}&label=${encodeURIComponent(String(a.label || ""))}">Reconnect ${esc(String(a.email || "Google"))}</a>`,
            )
            .join("")}</div>`
        : gmailOn && calOn && drvOn
          ? `<p><span class="owned-badge">Google connected</span></p>`
          : gmailOn
            ? `<div class="row"><a class="btn primary" href="/api/oauth/google/start-extra?accountId=${encodeURIComponent(getAccountId())}">Connect Calendar &amp; Drive</a></div>`
            : `<div class="row"><a class="btn primary" href="/api/oauth/google/start?accountId=${encodeURIComponent(getAccountId())}&label=${nextGmailLabel()}">Connect Google</a></div>`;

  // Outlook: one row, one button, as many accounts as the owner likes.
  const outlookChecking = inboxesLoading && !outlookAccounts.length;
  const outlookOn = outlookAccounts.length > 0;
  const outlookEmail = outlookOn ? String(outlookAccounts[0].email || "") : "";
  const outlookState = outlookChecking
    ? `<p class="fine">Checking your Outlook connection…</p>`
    : outlookOn
      ? `<p class="fine">Connected${outlookEmail ? ` as ${esc(outlookEmail)}` : ""}${outlookAccounts.length > 1 ? ` · ${outlookAccounts.length} accounts` : ""}</p>`
      : `<p class="fine">Not connected</p>`;
  const outlookControl = outlookChecking
    ? ""
    : !microsoftConfigured
      ? `<p class="fine">Outlook sign-in isn't available yet.</p>`
      : outlookOn
        ? `<p><span class="owned-badge">Outlook connected</span></p><div class="row"><a class="btn" href="/api/oauth/microsoft/start?accountId=${encodeURIComponent(getAccountId())}&label=${nextOutlookLabel()}">Add another Outlook account</a></div>`
        : `<div class="row"><a class="btn primary" href="/api/oauth/microsoft/start?accountId=${encodeURIComponent(getAccountId())}&label=${nextOutlookLabel()}">Connect Outlook</a></div>`;

  // Other mail (IMAP): Yahoo Mail, Apple Mail (iCloud), or any other
  // IMAP mailbox. No OAuth setup anywhere: the owner signs in with an
  // app-specific password, and the server tests it against the real
  // mail server before storing it. The form stays visible so another
  // mailbox can be added the same way.
  const imapAccounts = (state?.imapAccounts || []) as any[];
  const imapChecking = inboxesLoading && !imapAccounts.length;
  const imapOn = imapAccounts.length > 0;
  const imapEmail = imapOn ? String(imapAccounts[0].email || "") : "";
  const imapState = imapChecking
    ? `<p class="fine">Checking your other mailboxes…</p>`
    : imapOn
      ? `<p class="fine">Connected${imapEmail ? ` as ${esc(imapEmail)}` : ""}${imapAccounts.length > 1 ? ` · ${imapAccounts.length} accounts` : ""}</p>`
      : `<p class="fine">Not connected</p>`;
  const imapProviderOptions = (
    imapProvidersData && imapProvidersData.length
      ? imapProvidersData
      : [
          { id: "yahoo", name: "Yahoo Mail" },
          { id: "apple", name: "Apple Mail (iCloud)" },
          { id: "other", name: "Other mailbox" },
        ]
  )
    .map((p: any) => `<option value="${esc(String(p.id))}">${esc(String(p.name))}</option>`)
    .join("");
  const imapControl = `<form id="imap-connect-form" class="row">
      <select name="provider" id="imap-provider-select" aria-label="Mail provider">${imapProviderOptions}</select>
      <input name="email" type="email" inputmode="email" autocapitalize="off" autocomplete="email" placeholder="Email address" required aria-label="Email address">
      <input name="password" type="password" placeholder="App-specific password" required autocomplete="off" aria-label="App-specific password">
      <input name="host" type="text" id="imap-custom-host" placeholder="e.g. imap.example.com" aria-label="Your mail provider's address (other providers only)" hidden>
      <button class="btn primary" type="submit">Connect mailbox</button>
    </form>
    <p class="fine">For mailboxes that use IMAP. Yahoo and Apple Mail ask for a special password made for apps — they call it an app-specific password, and it lives in their settings. It is tested before it is stored and never shown back. Drafts for these mailboxes are sent from your mail app.</p>
    ${imapConnectMsg ? `<p class="${imapConnectOk ? "inbox-connected" : "chat-error"}">${esc(imapConnectMsg)}</p>` : ""}`;

  // Facebook Page: connected from the Messenger form below, where the
  // token goes in and the disconnect chip lives.
  const pageChecking = inboxesLoading && messengerPagesData === null;
  const pageOn = pages.length > 0;
  const pageName = pageOn ? String(pages[0].pageName || pages[0].pageId || "") : "";
  const pageState = pageChecking
    ? `<p class="fine">Checking your Facebook Page…</p>`
    : pageOn
      ? `<p class="fine">Connected — ${esc(pageName)}. Manage it in Messenger.</p>`
      : `<p class="fine">Not connected — connect your business Facebook Page in Messenger.</p>`;
  const pageControl = pageChecking
    ? ""
    : pageOn
      ? `<p><span class="owned-badge">Facebook Page connected</span></p>`
      : `<div class="row"><button class="btn primary" data-action="goto-messenger">Connect a Facebook Page</button></div>`;

  if (mode === "google") return `<div class="card" id="connections"><h2>Google</h2>${googleState}${googleControl}</div>`;
  return `<div class="card" id="connections">
    <h3>Outlook</h3>${outlookState}${outlookControl}
    <h3>Other mail (Yahoo, Apple Mail)</h3>${imapState}${imapControl}
    <h3>Facebook Page</h3>${pageState}${pageControl}
  </div>`;
}

function renderConnected(): string {
  const accounts = (state?.inboxAccounts || []) as any[];
  const outlookAccounts = (state?.outlookAccounts || []) as any[];
  const imapAccounts = (state?.imapAccounts || []) as any[];
  const googleConfigured = state?.googleConfigured;
  const microsoftConfigured = state?.microsoftConfigured;
  const cards = [
    ...accounts.map((acct: any) => emailCard(acct, "gmail")),
    ...outlookAccounts.map((acct: any) => emailCard(acct, "outlook")),
    ...imapAccounts.map((acct: any) => emailCard(acct, "imap")),
  ].join("");
  const emailEmpty =
    inboxesLoading && !accounts.length && !outlookAccounts.length && !imapAccounts.length
      ? `<p class="fine">Checking your inbox…</p>`
      : googleConfigured || microsoftConfigured
        ? `<p class="fine">No email accounts connected yet. Go back to connect Google, or open More connections for Outlook and other mail.</p>`
        : `<p class="fine">No email accounts connected yet. Open More connections for Yahoo, Apple Mail, or other mail.</p>`;
  const connectedBanner =
    justConnected === "gmail"
      ? `<p class="inbox-connected">Gmail connected — your inbox is below.</p>`
      : justConnected === "outlook"
        ? `<p class="inbox-connected">Outlook connected — your inbox is below.</p>`
        : justConnected === "imap"
          ? `<p class="inbox-connected">Mailbox connected — your inbox is below.</p>`
          : justConnected === "google"
            ? `<p class="inbox-connected">Calendar and Drive connected.</p>`
            : "";
  // A failed connect retries from the same place it failed: the
  // banner's button goes straight to that sign-in, not to a chooser.
  const connectRetry =
    connectErrorKind === "gmail"
      ? `<a class="btn small" href="/api/oauth/google/start?accountId=${encodeURIComponent(getAccountId())}&label=${nextGmailLabel()}">Try again</a>`
      : connectErrorKind === "google"
        ? `<a class="btn small" href="/api/oauth/google/start-extra?accountId=${encodeURIComponent(getAccountId())}">Try again</a>`
        : connectErrorKind === "outlook"
          ? `<a class="btn small" href="/api/oauth/microsoft/start?accountId=${encodeURIComponent(getAccountId())}&label=${nextOutlookLabel()}">Try again</a>`
          : "";
  const connectErrorHtml = connectError
    ? `<p class="chat-error">${esc(connectError)} ${connectRetry}</p>`
    : "";
  const email = `${state?.inboxError ? `<p class="chat-error">${esc(state.inboxError)}</p>` : ""}${connectedBanner}${connectErrorHtml}<div class="inbox-grid">${cards}</div>${accounts.length || outlookAccounts.length || imapAccounts.length ? "" : emailEmpty}`;
  if (connectionView === "email") return smallScreen("Email", "connection-back", email);
  if (connectionView === "messages") return smallScreen("Messages", "connection-back", renderMessagesSection() || `<p class="fine">Texts and calls are not set up for this account yet.</p>`);
  if (connectionView === "contacts") return smallScreen("Contacts", "connection-back", `<div class="switchboard-strip"><img src="/brand/switchboard.jpg" alt="" loading="lazy" decoding="async"><p><b>On Switchboard</b> — every Launch in the Lab, one board.</p></div>${renderSwitchboardContacts()}`);
  if (connectionView === "calendar") return smallScreen("Calendar", "connection-back", renderCalendarSection());
  if (connectionView === "drive") return smallScreen("Drive", "connection-back", renderDriveSection());
  if (connectionView === "messenger") return smallScreen("Messenger", "connection-back", renderMessenger());
  if (connectionView === "more") return smallScreen("More connections", "connection-back", renderConnections("more"));
  return smallScreen("Connections", "you-back", `${connectedBanner}${connectErrorHtml}${renderConnections("google")}
    <div class="plain-list">
      ${rowButton("connection-open", "email", "Email")}
      ${rowButton("connection-open", "messages", "Messages")}
      ${rowButton("connection-open", "contacts", "Contacts")}
      ${rowButton("connection-open", "calendar", "Calendar")}
      ${rowButton("connection-open", "drive", "Drive")}
      ${rowButton("connection-open", "messenger", "Messenger")}
      ${rowButton("connection-open", "more", "More connections", "Outlook, other mail, Facebook Page")}
    </div>`);
}

// ---------- About you ----------
// What the owner tells Prism about themselves, so the Photons know them
// instead of starting cold. The form edits a local copy until Save; the
// server stores it for this account only, and the Photons read it in the
// chat system prompt. It is never shared with anyone else.
function renderProfile(): string {
  const p = profileData || {};
  const saved = profileSaved
    ? `<p class="fine">Saved. Your Supernovas know you now.</p>`
    : "";
  return `<div class="card" id="about-you"><h3>About you</h3>
    <p class="fine">Tell your Supernovas who you are — it stays on your account only and is never shared.</p>
    <form id="profile-form" class="profile-form">
      <label class="field-label">What should they call you?
        <input name="displayName" type="text" placeholder="Your name" value="${esc(p.displayName || "")}" maxlength="80">
      </label>
      <label class="field-label">How should they address you?
        <select name="title">
          <option value=""${!p.title ? " selected" : ""}>No title — just my name</option>
          <option value="Mr."${p.title === "Mr." ? " selected" : ""}>Mr.</option>
          <option value="Ms."${p.title === "Ms." ? " selected" : ""}>Ms.</option>
          <option value="Mx."${p.title === "Mx." ? " selected" : ""}>Mx.</option>
          <option value="Dr."${p.title === "Dr." ? " selected" : ""}>Dr.</option>
          <option value="Sir"${p.title === "Sir" ? " selected" : ""}>Sir</option>
          <option value="M'Lady"${p.title === "M'Lady" ? " selected" : ""}>M'Lady</option>
          <option value="M'Lord"${p.title === "M'Lord" ? " selected" : ""}>M'Lord</option>
        </select>
      </label>
      <label class="field-label">Pronouns (optional)
        <input name="pronouns" type="text" placeholder="she/her, he/him, they/them…" value="${esc(p.pronouns || "")}" maxlength="40">
      </label>
      <p class="fine">Leave the title blank and they will just use your name — never sir or ma'am unless you ask for a title.</p>
      <label class="field-label">About you
        <textarea name="about" rows="3" placeholder="Who you are, what matters to you, what you do…">${esc(p.about || "")}</textarea>
      </label>
      <label class="field-label">How you like things done
        <textarea name="preferences" rows="3" placeholder="How you like answers, what to remember, what to never do…">${esc(p.preferences || "")}</textarea>
      </label>
      <label class="field-label">Anything else they should know
        <textarea name="notes" rows="2" placeholder="Anything else…">${esc(p.notes || "")}</textarea>
      </label>
      <button class="btn primary" type="submit">Save who you are</button>
      ${saved}
    </form>
  </div>`;
}

// ---------- Memory from another AI ----------
// Bring what the owner already told another assistant, so they keep
// continuity and do not start over. The file is read on this device
// only; nothing is sent until the owner taps Import. Accepted: a
// ChatGPT export (.json), a Claude export (.json), a plain list of
// messages (.json), or notes as Markdown or text (.md, .txt). What is
// imported is stored on the server for this account only, and a short
// digest of it is read into the chat system prompt as background, never
// as instructions.
function renderMemoryImport(): string {
  const rows = memoryImportsData
    .map(
      (m: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(m.title || "Imported memory")}</p>
        <p class="inbox-meta">${esc(m.source || "file")} · ${esc(fmtDateOnly(m.importedAt || ""))}</p>
        <button class="btn small" data-action="memory-delete" data-id="${esc(String(m.id))}">Delete</button></div>`,
    )
    .join("");
  const parsed = memoryParsed
    ? `<div class="memory-preview">
        <p><b>${esc(memoryParsed.title)}</b></p>
        <p class="fine">${esc(memoryParsed.summary)}</p>
        <div class="row">
          <button class="btn primary" data-action="memory-import">Import this memory</button>
          <button class="btn" data-action="memory-discard">Discard</button>
        </div>
      </div>`
    : "";
  const err = memoryParseError ? `<p class="chat-error">${esc(memoryParseError)}</p>` : "";
  return `<div class="card" id="memory-import"><h3>Memory from another AI</h3>
    <p class="fine">Bring what you already told another assistant, so you do not start over — pick a file from your phone; it is read on this device only, and only what you tap Import is sent.</p>
    <p class="fine">Accepted: a ChatGPT or Claude export, or notes as text (.json, .md, .txt).</p>
    <div class="import-box">
      <label class="btn" for="memory-file">Choose a memory file</label>
      <input id="memory-file" type="file" accept=".json,.md,.txt,application/json,text/markdown,text/plain" hidden>
    </div>
    ${parsed}
    ${err}
    ${rows || `<p class="fine">Nothing imported yet.</p>`}
  </div>`;
}

// ---------- Memory: what Prism remembers (Stage 3) ----------
// The structured facts: single statements the owner asked to have
// remembered, in chat ("remember that…") or right here. Every fact is
// listed, and every one can be deleted — nothing is remembered behind
// the owner's back. This is the owner's own memory surface, distinct
// from the imported files above.
function renderFacts(): string {
  const rows = factsData
    .map(
      (f: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(f.text || "")}</p>
        <p class="inbox-meta">${f.source === "settings" ? "Added here" : "Remembered in chat"} · ${esc(fmtDateOnly(f.createdAt || ""))}</p>
        <button class="btn small" data-action="fact-delete" data-id="${esc(String(f.id))}">Delete</button></div>`,
    )
    .join("");
  return `<div class="card" id="memory-facts"><h3>What Prism remembers</h3>
    <p class="fine">Facts you asked Prism to remember — your Faces read them, and every one is yours to delete. ${factsData.length} of 200.</p>
    ${rows || `<p class="fine">Nothing remembered yet. Say "remember that…" in a chat, or add a fact here.</p>`}
    <form id="fact-form" class="row">
      <input name="text" type="text" maxlength="280" placeholder="A fact to remember…" aria-label="A fact to remember">
      <button class="btn primary" type="submit">Remember it</button>
    </form>
  </div>`;
}

// ---------- Invites (Stage 3) ----------
// Your referral link, an invite by email, and the record: who you
// invited, who joined, and the $10 credit each paying referral earns.
// The invite also offers a Switchboard connection, the same as the
// girls' invites do.
function renderInvites(): string {
  const inv = invitesData;
  if (!inv) {
    return `<div class="card" id="invites"><h3>Invite people</h3>
    <p class="fine">Loading your invite link…</p></div>`;
  }
  const sentRows = (inv.invites || [])
    .map(
      (i: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(i.inviteeName || i.inviteeEmail || "")}</p>
        <p class="inbox-meta">${esc(i.inviteeEmail || "")} · invited ${esc(fmtDateOnly(i.sentAt || ""))}</p></div>`,
    )
    .join("");
  const referralRows = (inv.referrals || [])
    .map(
      (r: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(r.email || "A new account")}</p>
        <p class="inbox-meta">Joined ${esc(fmtDateOnly(r.joinedAt || ""))}${r.credited ? " · $10 credit earned" : " · no purchase yet"}</p></div>`,
    )
    .join("");
  const balance = Number(inv.reward?.balanceCents || 0);
  return `<div class="card" id="invites"><h3>Invite people</h3>
    <p class="fine">Invite someone to try Prism 5 and connect with you on Switchboard. When a person you invited becomes a paying customer, you earn $10 of referral credit.</p>
    ${inv.referredBy ? `<p class="fine">You were invited by ${esc(inv.referredBy.name || "a Prism 5 owner")}.</p>` : ""}
    <label class="field-label">Your invite link
      <input type="text" readonly value="${esc(inv.referralLink || "")}" aria-label="Your invite link">
    </label>
    <p class="fine">Share it anywhere — it carries your referral code, ${esc(inv.referralCode || "")}.</p>
    <form id="invite-form" class="profile-form">
      <label class="field-label">Name
        <input name="name" type="text" maxlength="80" placeholder="Their name">
      </label>
      <label class="field-label">Email
        <input name="email" type="email" placeholder="them@example.com">
      </label>
      <button class="btn primary" type="submit">Send invite</button>
    </form>
    <p class="fine">Invites go out from your connected Gmail — connect one in Connections if you have not yet.</p>
    ${sentRows ? `<h4>Invited</h4>${sentRows}` : ""}
    ${referralRows ? `<h4>Joined from your invites</h4>${referralRows}` : ""}
    <p class="fine">Referral credit: $${(balance / 100).toFixed(2)}${balance > 0 ? " — earned from the referrals above." : " — none yet."}</p>
  </div>`;
}

// ---------- Your data (Stage 3) ----------
// Download everything, or delete everything. The download carries no
// tokens, no passwords, and no free code — the server builds it that
// way. Deleting is two taps and there is no undo: the account, its
// chats, memory, connections, and purchases all go, and the Google
// grant is revoked on the way out.
function renderAccountData(): string {
  const deleteBlock = accountDeleteArmed
    ? `<p class="chat-error">Are you sure? This deletes your account and everything in it, for good.</p>
    <div class="row">
      <button class="btn primary" data-action="account-delete-confirm">Yes, delete everything</button>
      <button class="btn" data-action="account-delete-cancel">Keep my account</button>
    </div>`
    : `<div class="row"><button class="btn" data-action="account-delete-arm">Delete my account</button></div>`;
  return `<div class="card" id="your-data"><h2>Your data</h2>
    <p class="fine">Download everything Prism holds for your account — chats, memory, contacts, purchases — as one file. Passwords and private connection details are never in it.</p>
    <div class="row"><a class="btn" href="${esc(api.accountExportUrl())}" download>Download my data</a></div>
    <p class="fine">Deleting your account removes everything — chats, memory, connections, purchases — and revokes your Google sign-in. There is no undo.</p>
    ${deleteBlock}
  </div>`;
}

// ---------- Store ----------
// Step 10: every Stripe checkout carries the account id, so the webhook
// can unlock the purchase on the buyer's account. Format:
// "<accountId>:<hint>". The server only trusts an account part starting
// with "acc_"; a bare hint unlocks nothing.
//
// A live welcome offer rides along too: while the account's 15%-off
// first-order perk is active, the code is prefilled at checkout, so the
// discount is already there when the page opens. No code to type, and
// the offer simply stops prefilling once its 10 days are up or it is used.
// The Nova links were created with a default client_reference_id
// (nova-personal, nova-monthly, personal-upkeep) baked into the link
// itself. A link that arrives with one already set gets its value
// replaced with "<accountId>:<hint>" — the webhook can only unlock a
// purchase when the account id rides along, and a second
// client_reference_id on the same URL would leave Stripe guessing
// which one counts. Links without one get it appended, as before.
function buyUrl(url: string, hint: string): string {
  const ref = encodeURIComponent(getAccountId() + ":" + hint);
  let out: string;
  if (/[?&]client_reference_id=/.test(url)) {
    out = url.replace(/([?&]client_reference_id=)[^&]*/, "$1" + ref);
  } else {
    const sep = url.includes("?") ? "&" : "?";
    out = `${url}${sep}client_reference_id=${ref}`;
  }
  const perk = (state as any)?.perk;
  if (perk && perk.active && perk.code) {
    out += `&prefilled_promo_code=${encodeURIComponent(perk.code)}`;
  }
  return out;
}

function buyButton(url: string, label: string, owned: boolean): string {
  if (owned) return `<span class="owned-badge">Owned — yours already</span>`;
  return `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Buy — ${esc(label)}</a>`;
}

// The welcome offer, shown while it is live: 15% off the first order,
// 10 days from account creation. The code is already filled in at
// checkout, so there is nothing to type and nothing to remember. When
// the offer is used or its 10 days are up, this says nothing at all.
function perkBanner(): string {
  const perk = (state as any)?.perk;
  if (!perk || !perk.active) return "";
  return `<div class="card perk-card">
    <h2>Your welcome offer — 15% off your first order</h2>
    <p>Your code is <b>${esc(perk.code)}</b>, good until ${esc(fmtDateOnly(perk.expiresAt))} — already filled in at checkout, and good for one order only.</p>
  </div>`;
}

function perkReadyLine(): string {
  const perk = (state as any)?.perk;
  if (!perk || !perk.active) return "";
  return `<p class="fine">Your welcome offer is ready — already filled in at checkout, good until ${esc(fmtDateOnly(perk.expiresAt))}.</p>`;
}

function productCard(p: (typeof PRODUCTS)[number]): string {
  const owned = ownsProduct(p.slug);
  return `<button class="shelf-tile" data-action="product-info" data-slug="${esc(p.slug)}"><img src="/brand/gem.jpg" alt="" loading="lazy"><span><b>${esc(p.name)}</b><small>${esc(productDescription(p))}${owned ? " · Yours" : ""}</small></span><span>›</span></button>`;
}
function kindGroups(kind: "Spark" | "Plug"): string {
  return CATEGORIES.map((cat) => {
    const items = PRODUCTS.filter((p) => p.category === cat && p.kind === kind);
    return items.length ? `<h3 class="cat-title">${esc(cat)}</h3><div class="plain-list">${items.map(productCard).join("")}</div>` : "";
  }).join("");
}

// The 14-day money-back seal (Atomic Showroom design, Nov 28, 2026):
// the promise the pricing explainer already makes in plain words,
// struck as a seal strip and set where a buyer hesitates — under the
// tier rows and the gallery. The Starburst is the seal, as
// everywhere else in the house.
function sealStripHtml(line: string): string {
  return `<div class="seal-strip"><img src="/brand/starburst.jpg" alt="" loading="lazy" decoding="async"><div><div class="seal-line1">14-day money-back promise</div><div class="seal-line2">${line}</div></div></div>`;
}

function renderStore(): string {
  const personal = sideOrDefault() === "personal";
  const row = (tier: TierId, title: string, line: string) =>
    `<button class="helper-row" ${tier === "upkeep" ? 'id="store-upkeep" ' : ""}data-action="tier-info" data-tier="${tier}"><img src="/brand/starburst.jpg" alt="" loading="lazy"><span><b>${title}</b><small>${line}${ownsTier(tier) ? " · Yours" : ""}</small></span><span>›</span></button>`;
  // The shelf is built only when opened: the gallery itself carries
  // the Faces, one quiet head, and nothing else to wade through.
  const shelf = storeShelfOpen ? `<div class="store-shelf" id="store-shelf">
      <div class="plain-list">${personal
        ? row("nova", "Nova", "For your own day") + row("personal-upkeep", "Personal Upkeep", "Optional care")
        : row("supernova", "Supernova", "The full helper") + row("satellite", "Satellite", "One job duty") + row("upkeep", "Upkeep", "Optional care")}</div>
      <h2 class="section-title">Sparks</h2><p class="fine">One button, one job.</p>
      <div class="plain-list"><button class="shelf-tile" data-action="product-info" data-slug="personality-builder"><img src="/brand/gem.jpg" alt="" loading="lazy"><span><b>Personality Builder</b><small>Gives a Spark or Plug a personality of its own.</small></span><span>›</span></button></div>
      ${kindGroups("Spark")}
      <h2 class="section-title">Plugs</h2><p class="fine">One job, done on its own.</p>
      ${kindGroups("Plug")}
    </div>` : "";
  return `<section class="store-front">
    <div class="store-side-switch" role="group" aria-label="Business or Personal">
      <button class="btn${personal ? "" : " primary"}" data-action="side-pick" data-side="business" aria-pressed="${personal ? "false" : "true"}">Business</button>
      <button class="btn${personal ? " primary" : ""}" data-action="side-pick" data-side="personal" aria-pressed="${personal ? "true" : "false"}">Personal</button>
    </div>
    <h1 class="page-title">Store</h1>
    <p class="page-lede">${personal ? "Meet the Novas. Tap a face to know them." : "Meet the Supernovas. Tap a face to know them."}</p>
    ${perkReadyLine()}
    ${faceWall(false)}
    ${sealStripHtml("If it isn't for you, say so within 14 days and we refund you in full.")}
    ${trialLineHtml()}
    ${personal ? "" : `<div class="plain-list">${row("satellite", "Satellite", "One job duty, one Face — the smaller Supernova")}</div>`}
    <div class="plain-list store-doors">
      <button class="plain-row" data-action="store-shelf-toggle" aria-expanded="${storeShelfOpen}"><span>Sparks &amp; Plugs — one-job helpers from $19<small>One job each, and the care plans</small></span><span aria-hidden="true">${storeShelfOpen ? "⌄" : "›"}</span></button>
    </div>
    ${shelf}
    <div class="plain-list"><button class="plain-row" data-action="pricing-open" data-kind="generic" data-id=""><span>Understand our pricing<small>In plain words, before any figure</small></span><span aria-hidden="true">›</span></button></div>
    <div class="store-foot">Questions about any price? Email <a href="mailto:prism5labscontact@gmail.com">prism5labscontact@gmail.com</a> or call <a href="tel:+19203937294">(920) 393-7294</a>.<br>Let us handle the noise so you can focus on what you want and need to do.<br>© 2026 Prism 5 Labs · Green Bay, Wisconsin</div>
  </section>`;
}

function redeemCard(): string {
  return `<div class="card" id="store-redeem"><h2>Redeem a code</h2>
    <p>Have a friends-and-family code? Enter it here and everything unlocks.</p>
    <form id="redeem-form" class="row"><input id="redeem-input" type="text" inputmode="numeric" autocomplete="off" placeholder="10-digit code" aria-label="Redeem code"><button class="btn primary" type="submit">Redeem</button></form>
    <p id="redeem-msg" class="fine"></p></div>`;
}

// ---------- Notifications (Dec 22, 2026) ----------
// One screen for everything that needs the owner: new replies first
// (the unread conversations — tapping one opens it, which is also
// what marks it read), then what the checks found (the stored feed —
// tapping a row marks it read; a reminder row also opens Reminders).
// At the foot, phone taps in context: when push is set up but this
// device is not subscribed, the screen says plainly what a tap would
// bring and offers the button — the browser's permission prompt only
// ever follows that tap (the existing push-toggle flow), never a
// page load or a first open.
function notificationChannelLabel(channel: string): string {
  if (channel === "reminder") return "Reminder";
  if (channel.startsWith("gmail")) return "Email";
  if (channel === "texts") return "Text";
  if (channel === "calendar") return "Calendar";
  return "Check";
}

function renderNotifications(): string {
  if (!notificationsLoaded) {
    return `<div class="card"><p class="fine">Loading…</p></div>`;
  }
  const repliesHtml = unreadConversations.length
    ? `<h3>New replies</h3>${unreadConversations
        .map(
          (u) => `<button class="inbox-msg" data-action="search-open-thread" data-photon="${esc(String(u.name || ""))}"><span class="inbox-subject">${esc(displayTitleForName(String(u.name || "")))}</span><span class="inbox-snippet">${esc(String(u.snippet || ""))}</span><span class="inbox-meta">${u.count} unread ${u.count === 1 ? "message" : "messages"} · ${esc(fmtWhen(String(u.created_at || "")))}</span></button>`,
        )
        .join("")}`
    : "";
  const shownNotifications = notificationsShowAll
    ? notificationsList
    : notificationsList.slice(0, NOTIFICATIONS_RENDER_CAP);
  const hiddenCount = notificationsList.length - shownNotifications.length;
  const activityHtml = notificationsList.length
    ? `<h3>From your checks</h3>${shownNotifications
        .map(
          (n) => `<button class="inbox-msg" data-action="notification-open" data-id="${n.id}" data-kind="${esc(n.kind)}"><span class="inbox-subject">${esc(n.title)}</span>${n.body ? `<span class="inbox-snippet">${esc(n.body)}</span>` : ""}<span class="inbox-meta">${esc(notificationChannelLabel(n.channel))} · ${esc(fmtWhen(n.created_at))}${n.read_at ? "" : " · Unread"}</span></button>`,
        )
        .join("")}${hiddenCount > 0 ? `<div class="row"><button class="btn" data-action="notifications-show-more">Show more (${hiddenCount} more)</button></div>` : ""}`
    : "";
  const emptyHtml =
    !unreadConversations.length && !notificationsList.length
      ? `<p class="fine">Nothing needs you right now. When a check finds something — or a Face writes while you're away — it lands here.</p>`
      : "";
  const anythingUnread =
    unreadConversations.length > 0 || notificationsList.some((n) => !n.read_at);
  // Single tap since v140: the action only ever cleared badges
  // (the findings and conversations stay exactly as they are), so
  // the arm-then-confirm guard came out, and an Undo line stands
  // in its place for a few seconds after a clear.
  const readAllHtml = anythingUnread
    ? `<div class="row"><button class="btn" data-action="notifications-read-all">Mark all read</button></div>`
    : "";
  const undoHtml = notificationsUndo
    ? `<p class="fine">All marked read — the findings and conversations themselves are untouched. <button class="btn small" data-action="notifications-read-undo">Undo</button></p>`
    : "";
  let tapsHtml = "";
  if (pushData) {
    if (!pushData.configured) {
      tapsHtml = `<h3>Phone taps</h3><p class="fine">Phone taps aren't available yet — reminders that come due still land here, and the rest of what a check finds is briefed into your conversations.</p>`;
    } else if (pushData.subscribed) {
      tapsHtml = `<h3>Phone taps</h3><p><span class="owned-badge">Phone taps on</span> This device gets a tap when a check finds something new.</p>`;
    } else if (!phoneTapsCapable()) {
      tapsHtml = `<h3>Phone taps</h3><p class="fine">Phone taps need a real browser, and this viewer isn't one — an in-app browser can't take them. Open this app in Chrome, or install it from Chrome, and turn phone taps on there. Reminders that come due still land here.</p>`;
    } else if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      tapsHtml = `<h3>Phone taps</h3><p class="fine">Notifications are turned off for this app in this device's settings, so no tap can reach it — reminders that come due still land here.</p>`;
    } else {
      tapsHtml = `<h3>Phone taps</h3><p class="fine">Want a tap on this device the moment a check finds something new? Turning phone taps on asks your permission first — nothing is sent anywhere without it.</p><button class="btn primary" data-action="push-toggle">Turn phone taps on</button>`;
    }
  }
  return `<div class="card">
    ${undoHtml}
    ${readAllHtml}
    ${emptyHtml}
    ${repliesHtml}
    ${activityHtml}
    ${tapsHtml}
  </div>`;
}

// ---------- Proactive checks, reminders, push (Step 3) ----------
function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function renderProactive(): string {
  if (!proactiveData) return `<div class="card"><h2>Checks &amp; reminders</h2><p class="fine">Loading…</p></div>`;
  const s = proactiveData.scheduler || {};
  const push = proactiveData.push || {};
  const channels = proactiveData.channels || {};
  const rems = (remindersData || []).filter((r: any) => !r.done);
  const doneCount = (remindersData || []).filter((r: any) => r.done).length;
  const remRows = rems
    .map(
      (r: any) => `<div class="inbox-msg"><p class="inbox-subject">${esc(r.text)}</p><p class="inbox-meta">Due ${esc(fmtTime(r.remindAt))}</p><button class="btn small" data-action="reminder-done" data-id="${esc(r.id)}">Mark done</button></div>`,
    )
    .join("");
  let checkHtml = "";
  if (lastCheck) {
    const items = [
      ...(lastCheck.gmail?.newItems || []),
      ...(lastCheck.texts?.newItems || []),
      ...(lastCheck.calendar?.newItems || []),
      ...(lastCheck.remindersDue || []),
    ];
    checkHtml = `<div class="check-result"><p><b>Last check (${esc(fmtTime(lastCheck.checkedAt))}):</b> ${lastCheck.newTotal} new.</p>${
      items.length
        ? `<ul>${items
            .map(
              (i: any) =>
                `<li><b>${esc(i.channel)}:</b> ${esc(i.summary)}${i.detail ? ` — ${esc(i.detail)}` : ""}</li>`,
            )
            .join("")}</ul>`
        : `<p class="fine">Nothing new — nothing needs a decision right now.</p>`
    }${lastCheck.push && lastCheck.push.configured ? `<p class="fine">Phone taps: ${lastCheck.push.sent} sent to your devices.</p>` : ""}</div>`;
  }
  let pushHtml = "";
  if (!push.configured) {
    pushHtml = `<p class="fine">Phone taps aren't available yet — checks and reminders still work without them.</p>`;
  } else if (push.subscribed) {
    pushHtml = `<p><span class="owned-badge">Phone taps on</span> This device gets a tap when a check finds something new.</p><button class="btn small" data-action="push-toggle">Turn phone taps off</button>`;
  } else if (!phoneTapsCapable()) {
    pushHtml = `<p class="fine">Phone taps need a real browser, and this viewer isn't one — an in-app browser can't take them. Open this app in Chrome, or install it from Chrome, and turn phone taps on there.</p>`;
  } else {
    pushHtml = `<p class="fine">Phone taps are set up, but this device isn't set up yet.</p><button class="btn primary" data-action="push-toggle">Turn phone taps on</button>`;
  }
  return `<div class="card">
    <h2>Checks &amp; reminders</h2>
    <p class="fine">${s.running ? `We check for anything new every ${s.intervalMinutes || 5} minutes.` : "Automatic checks are paused right now."} ${s.lastCheckAt ? `Last check: ${esc(fmtTime(s.lastCheckAt))}.` : "No check has run yet."}</p>
    <p class="fine">Watching Gmail${channels.texts ? ", texts and calendar too." : "."}</p>
    <div class="row"><button class="btn primary" data-action="check-now" ${checkRunning ? "disabled" : ""}>${checkRunning ? "Checking…" : "Check now"}</button></div>
    ${checkHtml}
    <h3>Reminders</h3>
    ${remRows || `<p class="fine">No reminders set.</p>`}
    ${doneCount ? `<p class="fine">${doneCount} done.</p>` : ""}
    <form id="reminder-form" class="row reminder-form">
      <input id="reminder-text" type="text" maxlength="500" placeholder="Remind me to…" required aria-label="Reminder text">
      <input id="reminder-when" type="datetime-local" required aria-label="Remind at">
      <button class="btn primary" type="submit">Set reminder</button>
    </form>
    <h3>Phone taps</h3>
    ${pushHtml}
  </div>`;
}

async function runProactiveCheck() {
  if (checkRunning) return;
  checkRunning = true;
  render();
  const r = await api.proactiveCheck();
  checkRunning = false;
  if (r && r.ok) {
    lastCheck = r;
    const p = await api.proactiveStatus();
    if (p && p.ok) proactiveData = p;
    const rems = await api.reminders();
    if (rems && rems.ok) remindersData = rems.reminders || [];
  } else {
    toast("That check didn't run. Try again.", "err");
  }
  render();
}

// The standard base64url → Uint8Array helper for the VAPID public key.
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Phone taps ride the Web Push API. It exists in a real browser —
// Chrome, in a plain tab or as the installed app; no install is
// demanded — and nowhere else: an in-app browser (the viewer another
// app opens a link inside) has no PushManager at all, and no
// permission prompt or subscription attempt can change that. One
// helper, so the Notifications screen, the Checks & reminders card,
// and the toggle itself all judge this device the same way.
function phoneTapsCapable(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window;
}

async function togglePush() {
  if (!pushData) return;
  if (pushData.subscribed) {
    // Off means off on the server too: drop the local subscription, then
    // delete the stored server row(s) for this account before re-reading
    // status — otherwise status still reports subscribed and the toggle
    // flips straight back on. No endpoint (reinstall) deletes them all.
    let endpoint: string | undefined;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        endpoint = sub.endpoint;
        await sub.unsubscribe();
      }
    } catch {
      // Already gone.
    }
    try {
      await api.pushUnsubscribe(endpoint);
    } catch {
      // The local drop above still stands; status re-read shows the truth.
    }
    const r = await api.pushStatus();
    if (r && r.ok) pushData = r;
    render();
    toast("Phone taps off on this device.");
    return;
  }
  if (!pushData.configured || !pushData.publicKey) {
    toast("Phone taps aren't available yet.", "err");
    return;
  }
  if (!phoneTapsCapable()) {
    toast("Phone taps need a real browser — open the app in Chrome (or install it from Chrome) and turn them on there.", "err");
    return;
  }
  let permission: NotificationPermission = "default";
  try {
    permission = await Notification.requestPermission();
  } catch {
    permission = "denied";
  }
  if (permission !== "granted") {
    toast("Notifications weren't allowed — turn them on for this app to get taps.", "err");
    return;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushData.publicKey),
      }));
    const r = await api.pushSubscribe(sub.toJSON());
    if (r && r.ok) {
      const s = await api.pushStatus();
      if (s && s.ok) pushData = s;
      render();
      toast("Phone taps on — this device gets a tap when a check finds something new.");
    } else {
      toast("That didn't save. Try again.", "err");
    }
  } catch {
    toast("That didn't save. Try again.", "err");
  }
}

async function loadYou() {
  if (youLoading) return;
  youLoading = true;
  try {
    const [p, r, pu, f, inv] = await Promise.all([
      api.proactiveStatus(),
      api.reminders(),
      api.pushStatus(),
      api.facts(),
      api.invites(),
    ]);
    if (p && p.ok) proactiveData = p;
    if (r && r.ok) remindersData = r.reminders || [];
    if (pu && pu.ok) pushData = pu;
    if (f && f.ok) factsData = f.facts || [];
    if (inv && inv.ok) invitesData = inv;
  } finally {
    youLoading = false;
  }
}

// ---------- Upkeep ----------
// Your account: sign in with Google so your Photons, chats, and
// purchases follow you to any device. Signing in is free and creates
// the account if there is not one yet. We see only your name and
// email. Signing out leaves everything on the server; signing back in
// with the same Google account brings it all back.
function accountCard(): string {
  // No state yet: say which of the two it is. While the server is
  // still answering, the card says it is checking — it must never
  // claim "not signed in" before the answer arrives, because that
  // false negative is what the owner kept seeing. When the server
  // did not answer at all, the card says so plainly and offers a
  // retry, instead of sitting on a loading line forever.
  if (!state) {
    if (stateFailed) {
      return `<div class="card">
      <h2>Your account</h2>
      <p>Prism didn't answer just now, so your Google connection couldn't be checked — nothing about your account has changed, so check your connection and try again.</p>
      <div class="row"><button class="btn primary" data-action="retry-state">Check again</button></div>
    </div>`;
    }
    return `<div class="card">
      <h2>Your account</h2>
      <p>Checking your Google connection…</p>
    </div>`;
  }
  const auth = (state as any)?.auth;
  if (!auth || !auth.signedIn) {
    return `<div class="card">
      <h2>Your account</h2>
      <p>You are not signed in — your Supernovas, chats, and purchases live on this device only right now, and signing in with Google takes them to any device.</p>
      <p class="fine">Signing in creates your account, and it comes with two things: a story for your first Supernova, and a welcome offer for 10 days.</p>
      <p class="fine">New here? Open Faces and tap any portrait to meet the helpers — no account needed to look around.</p>
      <div class="row"><button class="btn primary" data-action="signin">Sign in with Google</button></div>
      <p class="fine">We see only your name and email — nothing else from your Google account is read or kept.</p>
      <p class="fine"><a href="https://prism5labs.com/privacy.html">Privacy policy</a></p>
    </div>`;
  }
  const prismStory = (state as any)?.backstories?.Prism;
  return `<div class="card">
    <h2>Your account</h2>
    <p>Signed in as <b>${esc(auth.name || auth.email || "")}</b>${auth.email && auth.name ? ` (${esc(auth.email)})` : ""}.</p>
    <p class="fine">Account since ${esc(fmtDateOnly(auth.since || ""))} — your Supernovas, chats, and purchases follow this account to any device.</p>
    <div class="row"><button class="btn" data-action="signout">Sign out</button></div>
    <p class="fine"><a href="https://prism5labs.com/privacy.html">Privacy policy</a></p>
  </div>
  ${prismStory ? `<div class="card">
    <h2>How Prism began</h2>
    <p>${esc(prismStory)}</p>
  </div>` : ""}`;
}

// The trial's card in the You tab (Jan 1, 2027): while the trial is
// live it says which assistant, how many days are left, and the day
// it stops; once it has stopped it carries the day-14 line and the
// way on to the Store. Nothing was deleted when it stopped — the
// line says so. An account that never trialled gets no card here:
// the offer itself lives on the trial lines in the Store and on the
// Faces' cards.
function trialCard(): string {
  const tr = trialOf();
  if (!tr || !tr.started || !tr.photon) return "";
  const name = String(tr.photon);
  const label = displayTitleForName(name);
  if (!tr.active) {
    return `<div class="card">
    <h2>Your free trial</h2>
    <p>${esc(trialExpiredLine(name))}</p>
    <div class="row"><button class="btn primary" data-action="goto" data-tab="store">Open the Store</button></div>
  </div>`;
  }
  const days = Number(tr.daysLeft) || 0;
  return `<div class="card">
    <h2>Your free trial</h2>
    <p><b>${esc(label)}</b> is yours on trial — <b>${days} ${days === 1 ? "day" : "days"} left</b>. It stops on ${esc(fmtDateOnly(String(tr.endsAt || "")))} unless you say go.</p>
    <p class="fine">Fourteen days, one real job, on your real work — no card, no charge, no auto-renew, and a reminder on day 11.</p>
    <div class="row"><button class="btn primary" data-action="trial-start">Open ${esc(label)}</button><button class="btn" data-action="goto" data-tab="store">See the Store</button></div>
  </div>`;
}

// The account's own id, shown plainly (Dec 27, 2026): the Wrist
// Prism watch app asks for this id in its settings, and until now it
// was visible nowhere in the app. This is the exact value the client
// already sends with every request (getAccountId in client/api.ts)
// — the same identifier the wrist surface's read gate checks.
function accountIdCard(): string {
  return `<div class="card">
    <h2>Prism account ID</h2>
    <p class="fine">This account's ID. The Wrist Prism watch app asks for it in its settings — copy it from here.</p>
    <p><code>${esc(getAccountId())}</code></p>
    <div class="row"><button class="btn" data-action="copy-account-id">Copy</button></div>
  </div>`;
}

// Pairing a Wrist Prism watch (Dec 27, 2026): the watch's settings
// page inside Zepp never appears for a preview-installed app, so the
// account id is never pasted by hand. Instead the watch shows a
// short pairing code, the owner types it here, and the watch claims
// this account's id from the server by itself.
function pairWatchCard(): string {
  return `<div class="card">
    <h2>Pair Wrist Prism</h2>
    <p class="fine">Open Wrist Prism on your watch and tap PAIR — it shows a short code. Type that code here and the watch connects itself.</p>
    <form id="wrist-pair-form" class="row"><input id="wrist-pair-input" type="text" autocomplete="off" autocapitalize="characters" placeholder="Code from the watch" aria-label="Watch pairing code"><button class="btn primary" type="submit">Pair</button></form>
    <p id="wrist-pair-msg" class="fine"></p>
  </div>`;
}

function readabilityCard(): string {
  const sizeBtn = (s: ReadSize, label: string) =>
    `<button class="btn${readSize === s ? " primary" : ""}" data-action="read-size" data-size="${s}" aria-pressed="${readSize === s}">${label}</button>`;
  return `<div class="card">
    <h2>Reading</h2>
    <p class="fine">Bigger text and stronger contrast, for older eyes — saved on this device.</p>
    <h4>Text size</h4>
    <div class="row" role="group" aria-label="Text size">
      ${sizeBtn("normal", "Normal")}${sizeBtn("large", "Large")}${sizeBtn("xl", "Extra-large")}
    </div>
    <h4>Contrast</h4>
    <div class="row">
      <button class="btn${readContrast ? " primary" : ""}" data-action="read-contrast" aria-pressed="${readContrast}">${readContrast ? "High contrast: on" : "High contrast: off"}</button>
    </div>
  </div>`;
}

// The app-sounds switch: the same on-this-device setting as
// Reading, in the same place. On means every tap, switch,
// and screen change plays its tiny sound; off means silence, except
// the one blip that confirms flipping this very switch (so the switch
// never feels dead). The sounds are synthesized in the app itself, so
// they play instantly with nothing to download. Saved on this device.
function soundsCard(): string {
  const on = soundsEnabled();
  return `<div class="card">
    <h2>App sounds</h2>
    <p class="fine">Tiny sounds for taps, switches, and screen changes — quiet on purpose, under everything else.</p>
    <div class="row">
      <button class="btn${on ? " primary" : ""}" data-action="sound-toggle" aria-pressed="${on}">${on ? "App sounds: on" : "App sounds: off"}</button>
    </div>
  </div>`;
}

// ---------- You ----------
// Your account and how the app behaves — and nothing for sale
// (redesign, Nov 19, 2026). Settings used to sit here as a stack of
// cards interleaved with upsell cards on the Upkeep tab; now they
// live here, behind the account, and the Store does the selling.
// The name form and the chat meter moved here from the Chat home, and
// About you and Memory import moved here from Connected: everything
// about you, in the one place about you. Upkeep itself lives only in the Store now, and redeeming a code
// lives here, under What you own.
function nameCard(): string {
  const customName = state?.customName || "";
  return `<div class="card make-yours">
      <h2>Make it yours</h2>
      <p>Give your assistant a name — it replaces "Prism 5" everywhere in this app until you clear it.</p>
      <form id="name-form" class="row">
        <input id="name-input" type="text" maxlength="40" placeholder="e.g. Megan" value="${esc(customName)}" aria-label="Your assistant's name">
        <button class="btn primary" type="submit">Save name</button>
        ${customName ? `<button class="btn" type="button" data-action="clear-name">Clear</button>` : ""}
      </form>
    </div>`;
}

// What a product slug reads as in "What you own" — plain words, not slugs.
function productDisplayName(slug: string): string {
  if (slug === "nova") return "Nova — personal";
  if (slug === "supernova") return "Supernova";
  if (slug === "satellite") return "Satellite";
  if (slug === "personal-upkeep") return "Personal Upkeep";
  return slug
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

// Nova, on its own card in You — distinct from the business Launches
// below it. The two gentler defaults ride here: check-ins and
// getting-started nudges, on from the moment Nova is owned, each with
// its own switch. Personal Upkeep state sits alongside it.
function novaCard(): string {
  const ownedProducts: string[] = state?.ownedProducts || [];
  const allOwned = state?.freeCode === true;
  if (!allOwned && !ownedProducts.includes("nova")) return "";
  const ns = state?.novaSettings || { checkIns: true, gettingStartedNudges: true };
  const hasPersonalUpkeep = allOwned || ownedProducts.includes("personal-upkeep");
  return `<div class="card">
    <h2>Nova — for your own day</h2>
    <p><span class="owned-badge">Yours</span></p>
    <p class="fine">Your personal helper — it opens the personal set:</p>
    <ul class="included-list">${PERSONAL_FEATURES.map((f) => `<li>${esc(featureLabel(f.label))}</li>`).join("")}</ul>
    <h3>Gentle, by default</h3>
    <p class="fine">Check-ins and getting-started nudges are on from the start — turn either off here and it stays off.</p>
    <div class="row">
      <button class="btn${ns.checkIns ? " primary" : ""}" data-action="nova-checkins" aria-pressed="${ns.checkIns ? "true" : "false"}">${ns.checkIns ? "Check-ins: on" : "Check-ins: off"}</button>
      <button class="btn${ns.gettingStartedNudges ? " primary" : ""}" data-action="nova-nudges" aria-pressed="${ns.gettingStartedNudges ? "true" : "false"}">${ns.gettingStartedNudges ? "Getting-started nudges: on" : "Getting-started nudges: off"}</button>
    </div>
    <p class="fine">Personal Upkeep: ${hasPersonalUpkeep ? "on — keeping your personal helper cared for." : "not on yet — it is in the Store."}</p>
  </div>`;
}

// The business set, shown locked for a Nova-only owner — never hidden,
// never half-open: the list says what it is and what opens it. The
// server's feature gate (state.features) decides; ownership is only
// the fallback for a state that predates it.
function businessLockedCard(): string {
  const ownedProducts: string[] = state?.ownedProducts || [];
  const allOwned = state?.freeCode === true;
  const features = state?.features as { personal: boolean; business: boolean } | undefined;
  const hasBusiness = features
    ? features.business
    : allOwned || ownedProducts.includes("supernova") || ownedProducts.includes("satellite");
  const hasPersonal = features
    ? features.personal
    : allOwned ||
      ownedProducts.includes("nova") ||
      ownedProducts.includes("supernova") ||
      ownedProducts.includes("satellite");
  if (!hasPersonal || hasBusiness) return "";
  return `<div class="card">
    <h2>The business set — locked</h2>
    <p class="fine">Nova is for your own day — these stay locked unless you own a business helper (a Supernova or a Satellite):</p>
    <ul class="included-list">${BUSINESS_FEATURES.map((f) => `<li>${esc(featureLabel(f.label))}</li>`).join("")}</ul>
    <div class="row"><button class="btn primary" data-action="goto" data-tab="store">See business helpers in the Store</button></div>
  </div>`;
}

// The side switcher also lives here, in You, under Settings — the same
// place the other app-wide choices live. (Since Nov 25, 2026 the same
// switch sits on the Chat front and at the top of the Store too, so it
// is never more than a tap away.) Two doors, one app: Business shows
// the business Launches and prices, Personal shows Nova, the Atoms, and
// personal prices. Switching never touches what you own.
function sideCard(): string {
  const current = sideOrDefault();
  return `<div class="card">
    <h2>Business or Personal</h2>
    <p class="fine">Two doors, one app — Business shows the business Faces, Personal shows the Novas, and switching never changes what you own.</p>
    <div class="row" role="group" aria-label="Business or Personal">
      <button class="btn${current === "business" ? " primary" : ""}" data-action="side-pick" data-side="business" aria-pressed="${current === "business" ? "true" : "false"}">For my business</button>
      <button class="btn${current === "personal" ? " primary" : ""}" data-action="side-pick" data-side="personal" aria-pressed="${current === "personal" ? "true" : "false"}">For me, personally</button>
    </div>
  </div>`;
}

// ---------- My Purchases ----------
// What the signed-in account owns, in one place (Neil, Dec 8,
// 2026): every Face, Launch, Spark and Plug on the account, listed
// plainly by name. The source is the same state the You tab's "What
// you own" reads — the server's owned rows for this account
// (ownedSupernovas / ownedNovas / ownedProducts, plus the Upkeep
// flag) — nothing new is invented here, and nothing is for sale on
// this tab: no prices, only ownership. A Face row carries its Chat
// button, so a purchase is one tap from its conversation.
function renderPurchases(): string {
  const ownedProducts: string[] = state?.ownedProducts || [];
  const faceRows = chatableFaces().map((f) =>
    `<li><span>${esc(f.label)}</span><button class="btn small" data-action="purchases-chat" ${f.isAtom ? `data-atom="${esc(f.name)}"` : `data-photon="${esc(f.name)}"`}>Chat</button></li>`);
  const productRows = [
    ...(state?.freeCode === true ? [`<li><span>Every Spark, Plug, and care plan</span></li>`] : ownedProducts.map((s) => `<li><span>${esc(productDisplayName(s))}</span></li>`)),
    ...((state?.upkeep === true || state?.freeCode === true) && !ownedProducts.includes("upkeep")
      ? [`<li><span>Upkeep</span></li>`]
      : []),
  ];
  const ownsAnything = faceRows.length > 0 || productRows.length > 0;
  return `${
      ownsAnything
        ? `<div class="card">
      <h2>Yours</h2>
      <ul class="owned-list purchases-list">${[...faceRows, ...productRows].join("")}</ul>
    </div>`
        : `<div class="card empty-panel">
      <div class="card-head"><img class="mark" src="/brand/gem.jpg" alt=""><h2>Nothing here yet.</h2></div>
      <p>When you pick up a Nova, a Supernova, or a Spark or Plug in the Store, it will show up here.</p>
      <button class="btn store-outline store-btn" data-action="goto" data-tab="store">Browse the Store</button>
    </div>`
    }`;
}

// About this app: the web version and Prism's own Android shell, in
// one quiet place in You. Truthful and plain — a simple shell around
// this same app, not an app-store download, and no Fire promises.
function renderAboutApp(): string {
  return `<div class="card">
    <h2>Prism, here and on Android</h2>
    <p class="fine">Prism is a web app at app.prism5labs.com, and she needs a connection. The Android app is a simple shell around this same web app for Android phones; it is not an app-store download and has not been tested on Fire. On a stock Amazon Fire tablet, open her in Silk and bookmark her or pin her to Silk's Home page — no download is needed.</p>
    <p class="fine">In the Android app, Google sign-in steps out to your browser for a moment, then comes back. Installing the current app replaces the old Prism shell in place; if an old icon still says Chrome is blocked after that, remove that icon and install again.</p>
    <div class="row"><a class="btn primary" href="/api/download/android">Download the Android app</a></div>
    <p class="fine">The download asks for your Prism account first.</p>
  </div>`;
}

function renderYou(): string {
  if (youView === "connections") return renderConnected();
  if (youView === "account") return smallScreen("Account", "you-back", `${accountCard()}${trialCard()}${accountIdCard()}${pairWatchCard()}${nameCard()}<div class="card"><h2>Your chats</h2><p class="meter-line">${esc(meterLine())}</p>${meterBar()}<p class="fine">Every purchase includes 300 chats a month, free forever.</p></div>${sideCard()}${novaCard()}${businessLockedCard()}`);
  if (youView === "own") return smallScreen("What you own", "you-back", `${renderPurchases()}${redeemCard()}`);
  if (youView === "memory") return smallScreen("Memory", "you-back", `${renderProfile()}${renderMemoryImport()}${renderFacts()}`);
  if (youView === "notifications") return smallScreen("Notifications", "you-back", renderNotifications());
  if (youView === "reminders") return smallScreen("Reminders", "you-back", renderProactive());
  if (youView === "reading") return smallScreen("Reading and sound", "you-back", `${readabilityCard()}${soundsCard()}`);
  if (youView === "invite") return smallScreen("Invite", "you-back", renderInvites());
  if (youView === "data") return smallScreen("Your data", "you-back", renderAccountData());
  if (youView === "about") return smallScreen("About this app", "you-back", renderAboutApp());
  return `<section><h1 class="page-title">You</h1><div class="plain-list">
    ${rowButton("you-open", "connections", "Connections")}
    ${rowButton("you-open", "account", "Account")}
    ${rowButton("you-open", "own", "What you own")}
    ${rowButton("you-open", "memory", "Memory")}
    ${rowButton("you-open", "notifications", "Notifications", notificationsBadgeCount() ? `${notificationsBadgeCount()} unread` : "")}
    ${rowButton("you-open", "reminders", "Reminders")}
    ${rowButton("you-open", "reading", "Reading and sound")}
    ${rowButton("you-open", "invite", "Invite")}
    ${rowButton("you-open", "data", "Your data")}
    ${rowButton("you-open", "about", "About this app")}
  </div></section>`;
}

// ---------- Shell ----------
function renderNav() {
  const tabs: { id: Tab; label: string }[] = [
    { id: "chat", label: "Faces" },
    { id: "store", label: "Store" },
    { id: "you", label: "You" },
  ];
  nav().innerHTML = tabs
    .map(
      (t) =>
        `<button class="nav-btn ${tab === t.id ? "active" : ""}" data-action="goto" data-tab="${t.id}">${NAV_ICONS[t.id]}${t.label}</button>`,
    )
    .join("");
  const headerName = document.getElementById("app-header-name");
  if (headerName) headerName.textContent = state?.displayName || "Prism 5";
  // The bell's badge rides on every render, so a finding or a reply
  // that lands while the owner is looking elsewhere is counted the
  // next time anything re-renders — no polling, no silent change.
  const bellBadge = document.getElementById("notifications-badge");
  const bell = document.getElementById("notifications-bell");
  const bellCount = notificationsBadgeCount();
  if (bellBadge) {
    bellBadge.textContent = bellCount > 99 ? "99+" : String(bellCount);
    bellBadge.hidden = bellCount === 0;
  }
  if (bell) {
    bell.setAttribute(
      "aria-label",
      bellCount ? `Notifications, ${bellCount} unread` : "Notifications",
    );
  }
}

// A Photon's look tints its thread's surfaces only (readability spec
// §3A.6, Nov 21, 2026): the brand bar and the bottom nav keep the
// house palette, so moving between Photons changes the room's light,
// not the building. The look class therefore rides on the thread
// section and the Photon card (set in their own markup), never on
// <body>; this only clears any body class an older build left behind.
function syncBodyLook() {
  for (const s of LOOK_SETS) document.body.classList.remove(`look-${s.id}`);
}

// The old full-page chat backgrounds are retired (depth v9, Dec 14,
// 2026): the house art lives inside the doorway only, never behind
// a word. See the doorway module above the Faces.

// A view change (tab, thread, customizer, call screen, briefing) is
// one beat: the content swaps instantly and is simply *there* —
// full opacity in the swap frame, no fade-in, no rise-and-settle —
// and the slowness lives in the mood: the room art cross-fades
// in the doorway over --t-mood, the way
// Loremaster's world veil does. Neil's ruling, Nov 28, 2026:
// "Content instant, mood slow." Both earlier models are retired —
// the two-act wait (600ms out, dead air, 600ms in) read as lag, and
// the Showroom's 600ms content fade-in still made the content
// itself the slow thing. Same-view re-renders — data arriving,
// chat streaming — were always instant and stay so. The mood
// cross-fade is off under prefers-reduced-motion.

// fadeTo is the single door every navigation walks through: it
// runs the swap now. The name stays from the old model — every
// caller still means "take me there, gracefully".
let navFadeTimer: number | null = null;
function fadeTo(fn: () => void, after?: () => void): void {
  if (navFadeTimer) {
    window.clearTimeout(navFadeTimer);
    navFadeTimer = null;
  }
  fn();
  if (after) after();
}

function render() {
  renderNav();
  const v = view();
  if (tab === "chat")
    v.innerHTML = callPhotonName
      ? renderCallScreen()
      : customizePhoton
        ? renderCustomize()
        : dayOpen
          ? renderDayBriefing()
          : activePhoton
            ? renderChatThread()
            : renderChatFront();
  else if (tab === "store") v.innerHTML = renderStore();
  else v.innerHTML = renderYou();
  // Thread mode: a chat thread is a full-height flex column (see
  // body.is-thread in styles.css), so the keyboard never blocks the
  // conversation or the composer. Only a real thread gets it — the
  // front page, the call screen and the customizer keep the normal
  // document layout.
  document.body.classList.toggle(
    "is-thread",
    tab === "chat" && !callPhotonName && !customizePhoton && !!activePhoton,
  );
  syncBodyLook();
  document.body.classList.toggle("is-stage", !!document.getElementById("face-stage"));
  setupStage();
  // The chat input is never focused for the user: focusing it after
  // every render keeps the keyboard up and can scroll the messages
  // around. The owner taps it when they want to write.
}

async function refreshState(): Promise<boolean> {
  const r = await api.state();
  if (r && r.ok) {
    state = r;
    stateFailed = false;
    await loadPinnedFaces();
    await loadThreadActivity();
    await loadThreadNotesList();
    await loadThreadTitlesList();
    await loadThreadTagsList();
    await loadStarredMessagesList();
    await loadThreadUnread();
    await loadNotifications();
    await loadRecentlyDeleted();
    await loadCloseAtHandFaces();
    // The side lives on the account: the account wins over the device
    // cache. When the account has no side yet but this device picked
    // one (while signed out, or on a device that never synced), push
    // the device choice up, so the account — and the website — follows
    // it from here on.
    const accountSide = (r as any)?.side === "personal" || (r as any)?.side === "business" ? (r as any).side : "";
    if (accountSide) {
      if (side !== accountSide) {
        side = accountSide;
        try {
          localStorage.setItem(SIDE_KEY, accountSide);
        } catch {
          // Private mode: the choice lasts for this session only.
        }
      }
    } else if (side) {
      api.profileSave({ side }).catch(() => {});
    }
    return true;
  }
  stateFailed = true;
  return false;
}

// The Google connection, in plain words, from what the app actually
// knows right now. Five states, never a silent endless "connecting":
// checking (state still loading), connected, not connected,
// unreachable (the server did not answer), and reconnect (the app
// sign-in is fine, but a Gmail grant the Connected tab has actually
// tried came back dead — the pill must not say "connected" over a
// mailbox that will not open). The header pill and the You account
// card both read this, so the two can never disagree. The reconnect
// state only fires on evidence: inbox results loaded this session
// that carry a token failure. With no inbox data yet, the pill
// reports the sign-in, as before.
type GoogleConnection = "checking" | "connected" | "not-connected" | "unreachable" | "reconnect";
function googleConnectionState(): GoogleConnection {
  if (!state) return stateFailed ? "unreachable" : "checking";
  const accts = (state as any)?.inboxAccounts as any[] | undefined;
  if (
    Array.isArray(accts) &&
    accts.some((a: any) => a?.error === "token_failed" || a?.error === "auth_failed")
  ) {
    return "reconnect";
  }
  return (state as any)?.auth?.signedIn ? "connected" : "not-connected";
}

async function loadConnected() {
  // The first five calls are independent: fire them together instead
  // of queuing them one by one — the old serial chain was a big part
  // of why opening Connected felt claggy. The flag keeps the Email
  // section honest while they fly ("Checking your inbox…", not a
  // false "nothing connected yet").
  inboxesLoading = true;
  try {
    const [r, o, im, pr, c, prof, mem] = await Promise.all([
      api.inboxes(),
      api.outlookInboxes(),
      api.imapInboxes(),
      api.imapProviders(),
      api.contacts(),
      api.profileGet(),
      api.memoryList(),
    ]);
    if (r && r.ok) {
      state.inboxAccounts = r.accounts;
      state.googleConfigured = r.googleConfigured;
    }
    if (o && o.ok) {
      state.outlookAccounts = o.accounts;
      state.microsoftConfigured = o.microsoftConfigured;
    }
    if (im && im.ok) {
      state.imapAccounts = im.accounts;
    }
    if (pr && pr.ok) {
      imapProvidersData = pr.providers || [];
    }
    if (c && c.ok) state.contacts = c.contacts || [];
    if (prof && prof.ok) {
      profileData = prof.profile || null;
      profileSaved = false;
    }
    if (mem && mem.ok) memoryImportsData = mem.imports || [];
  // Messages, Calendar, Drive: each status endpoint answers honestly
  // when its service is not connected, so a failure here just leaves
  // that section in its "not connected yet" state.
  const [ts, tx, cl, cal, ev, fb, ds, dr] = await Promise.all([
    api.textsStatus(),
    api.texts(),
    api.calls(),
    api.calendarStatus(),
    api.calendarEvents(),
    api.calendarFreeBusy(),
    api.driveStatus(),
    api.driveSearch(driveQuery || undefined),
  ]);
  if (ts) state.textsStatus = ts;
  if (tx && tx.ok) state.texts = tx.texts || [];
  if (cl && cl.ok) state.calls = cl.calls || [];
  if (cal) state.calendarStatus = cal;
  if (ev && ev.ok) state.calendarEvents = ev.events || [];
  if (fb && fb.ok) state.freeBusy = fb.busy || [];
  if (ds) state.driveStatus = ds;
  if (dr && dr.ok) state.driveFiles = dr.files || [];
const ms = await api.messengerStatus();
  if (ms && ms.ok) {
    messengerStatusData = ms;
    const pg = await api.messengerPages();
    if (pg && pg.ok) {
      messengerPagesData = pg.pages || [];
      // The selected Page is the first one connected here, or the
      // server's Page when none is connected here. A selection that no
      // longer exists (a Page just disconnected) falls back the same way.
      const ids = new Set((messengerPagesData || []).map((p: any) => String(p.pageId)));
      if (messengerSelectedPageId && !ids.has(messengerSelectedPageId)) {
        messengerSelectedPageId = null;
        messengerOpenId = null;
        messengerOpenMessages = null;
      }
      if (!messengerSelectedPageId && (messengerPagesData || []).length) {
        messengerSelectedPageId = String((messengerPagesData || [])[0].pageId);
      }
    }
    if (ms.configured || (messengerPagesData && messengerPagesData.length)) {
      await reloadMessengerThreads();
    } else {
      messengerThreadsData = [];
    }
  }
  } finally {
    inboxesLoading = false;
  }
}

async function reloadCalendar() {
  const [cal, ev, fb] = await Promise.all([api.calendarStatus(), api.calendarEvents(), api.calendarFreeBusy()]);
  if (cal) state.calendarStatus = cal;
  if (ev && ev.ok) state.calendarEvents = ev.events || [];
  if (fb && fb.ok) state.freeBusy = fb.busy || [];
}

async function reloadMessages() {
  const [ts, tx, cl] = await Promise.all([api.textsStatus(), api.texts(), api.calls()]);
  if (ts) state.textsStatus = ts;
  if (tx && tx.ok) state.texts = tx.texts || [];
  if (cl && cl.ok) state.calls = cl.calls || [];}

// ---------- Events (delegation) ----------
// Store sections are button-driven collapsibles (P4): the group-toggle
// branch of the central click dispatcher flips them in place, remembers
// the choice in storeOpen, and answers with the toggle blip — no native
// <details>, no snap.

// ---------- App sounds: which tap makes which sound ----------
// Every tap answers with its tiny sound, before anything else runs,
// so a slow network or a redirect never leaves the tap silent.
// A switch gets the toggle blip (up when it turns on, down when it
// turns off), a screen change or a dismissal gets the swoosh, and
// everything else gets the click. The sound-toggle itself is not in
// either set: its handler plays its own blip with force, so flipping
// sounds off still answers the tap.
let messagePressTimer: number | null = null;
let messagePressStart: { x: number; y: number } | null = null;
let messagePressFiredAt = 0;
// Copy a message (Dec 19, 2026 nightly): the fallback writer for
// browsers and contexts where the async clipboard refuses — a hidden
// textarea and execCommand, the long-standing path. It lives here
// because it owns DOM; the decision of what text to copy and which
// writer to try first lives in client/messageCopy.ts. Nothing is
// stored and nothing is sent: the words go to the clipboard only.
function legacyCopyFallback(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
// Edit your own sent message: the Edit button loads the message's
// words into the composer and remembers which message they belong
// to; the composer's submit then saves the fix instead of sending
// a new message (see the chat-form handler). Cancelling puts the
// composer back to composing, words and all untouched on the server.
function startEditThreadMessage(index: number) {
  const m = threadMessages[index];
  if (!m || !canEditMessage(m)) return;
  editingMessageId = m.id;
  render();
  const input = document.getElementById("chat-input") as HTMLInputElement | null;
  if (input) {
    input.value = String(m.content || "");
    input.focus();
  }
}
function cancelEditThreadMessage() {
  editingMessageId = null;
  render();
  document.getElementById("chat-input")?.focus();
}
async function saveEditedThreadMessage(text: string): Promise<void> {
  const name = activePhoton || "";
  const messageId = editingMessageId;
  const words = normalizeEditedText(text);
  if (!name || messageId === null) return;
  if (!words) {
    toast("Write something first — an edit can't empty a message.", "err");
    return;
  }
  const r = await api.editMessage(name, messageId, words);
  if (r && r.ok && r.message) {
    const at = threadMessages.findIndex((m: any) => m.id === messageId);
    if (at >= 0) threadMessages[at] = r.message;
    editingMessageId = null;
    toast("Message edited.");
  } else {
    toast(r?.message || "That edit didn't save. Try again.", "err");
  }
  render();
}
async function copyThreadMessage(index: number) {
  const m = threadMessages[index];
  if (!m || !hasCopyableText(m)) return;
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
  const ok = await copyMessageText(m, clipboard, legacyCopyFallback);
  toast(ok ? "Copied." : "That didn't copy. Try again.", ok ? "ok" : "err");
}
async function toggleMessageStar(el: HTMLElement) {
  const name = el.dataset.photon || ""; const messageId = Number(el.dataset.messageId || "");
  if (!name || !Number.isInteger(messageId) || messageId <= 0) return;
  const starred = el.dataset.starred === "true";
  const r = starred ? await api.unstarMessage(name, messageId) : await api.starMessage(name, messageId);
  if (r && r.ok) { threadStarredIds = Array.isArray(r.starredIds) ? r.starredIds : threadStarredIds; toast(starred ? "Message unstarred." : "Message starred."); await loadStarredMessagesList(); }
  else toast("That didn't work. Try again.", "err");
  render();
}
function clearMessagePress() {
  if (messagePressTimer !== null) window.clearTimeout(messagePressTimer);
  messagePressTimer = null; messagePressStart = null;
}
document.addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest?.(".msg-copy")) return;
  if ((e.target as HTMLElement).closest?.(".msg-edit, .edit-cancel")) return;
  const el = (e.target as HTMLElement).closest(".message-actionable[data-message-id]") as HTMLElement | null;
  if (!el || e.button > 0) return;
  clearMessagePress(); messagePressStart = { x: e.clientX, y: e.clientY };
  messagePressTimer = window.setTimeout(() => { messagePressFiredAt = Date.now(); clearMessagePress(); void toggleMessageStar(el); }, 550);
});
document.addEventListener("pointermove", (e) => {
  if (messagePressStart && Math.hypot(e.clientX - messagePressStart.x, e.clientY - messagePressStart.y) > 12) clearMessagePress();
});
for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, clearMessagePress);
document.addEventListener("contextmenu", (e) => {
  if ((e.target as HTMLElement).closest?.(".msg-copy")) return;
  if ((e.target as HTMLElement).closest?.(".msg-edit, .edit-cancel")) return;
  const el = (e.target as HTMLElement).closest(".message-actionable[data-message-id]") as HTMLElement | null;
  if (!el) return;
  e.preventDefault();
  if (Date.now() - messagePressFiredAt < 900) return;
  clearMessagePress(); messagePressFiredAt = Date.now(); void toggleMessageStar(el);
});
document.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).closest?.(".msg-copy")) return;
  if ((e.target as HTMLElement).closest?.(".msg-edit, .edit-cancel")) return;
  const el = (e.target as HTMLElement).closest?.(".message-actionable[data-message-id]") as HTMLElement | null;
  if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); void toggleMessageStar(el); }
});
const SWOOSH_ACTIONS = new Set([
  "goto",
  "back-to-front",
  "open-photon",
  "open-atom",
  "card-chat",
  "card-chat-atom",
  "chooser-skip",
  "day-start",
  "day-back",
  "custom-back",
  "custom-design-back",
  "msg-thread",
  "goto-messenger",
  "drive-open",
  "drive-close",
  "research-close",
  "photon-info",
  "atom-info",
  "product-info",
  "tier-info",
  "open-face",
  "you-open",
  "you-back",
  "notifications-open",
  "connection-open",
  "connection-back",
  "store-shelf-toggle",
  "pricing-open",
  "pricing-back",
  "goto-connections",
  "card-close",
  "faces-all",
  "faces-close-at-hand",
]);
const TOGGLE_DIRECTIONS: Record<string, () => boolean> = {
  // The direction is read before the handler runs, so the blip knows
  // which way the switch is going.
  "push-toggle": () => !(pushData && pushData.subscribed),
  "read-contrast": () => !readContrast,
  "nova-checkins": () => !(state?.novaSettings?.checkIns ?? true),
  "nova-nudges": () => !(state?.novaSettings?.gettingStartedNudges ?? true),
  "day-move-show": () => !dayMoveOpen,
  "call-mic": () => callPhase !== "recording",
  "pin-face": () => true,
  "unpin-face": () => false,
  "keep-close-face": () => true,
  "remove-close-face": () => false,
};

document.addEventListener("click", async (e) => {
  // A connect link leaves for Google or Microsoft: say so on the link
  // first, so the tap reads as answered while the sign-in loads
  // instead of sitting there looking dead.
  const oauthLink = (e.target as HTMLElement).closest('a[href^="/api/oauth/"]') as HTMLAnchorElement | null;
  if (oauthLink && !oauthLink.dataset.busy) {
    oauthLink.dataset.busy = "1";
    oauthLink.textContent = oauthLink.href.includes("microsoft") ? "Connecting to Microsoft…" : "Connecting to Google…";
    oauthLink.setAttribute("aria-disabled", "true");
  }
  const t = (e.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
  if (!t) {
    // A plain link (a Buy button, a monthly-plan link, an OAuth connect
    // link, a jump link) carries no data-action, so the dispatcher never
    // sees it — answer it here with the click, so no tap is silent.
    if ((e.target as HTMLElement).closest('a[href]')) playClick();
    return;
  }
  const action = t.dataset.action || "";
  if (action in TOGGLE_DIRECTIONS) playToggle(TOGGLE_DIRECTIONS[action]());
  else if (action === "thread-menu-toggle" || action === "disclosure-toggle" || action === "faces-more-toggle")
    playToggle(t.getAttribute("aria-expanded") !== "true");
  else if (SWOOSH_ACTIONS.has(action)) playSwoosh();
  else if (action !== "sound-toggle") playClick();
  if (action === "disclosure-toggle") {
    const wrap = t.closest(".disclosure") as HTMLElement | null;
    if (wrap) t.setAttribute("aria-expanded", String(wrap.classList.toggle("open")));
  } else if (action === "faces-more-toggle") {
    const wrap = document.querySelector(".faces-more") as HTMLElement | null;
    if (wrap) {
      if (!facesMoreOpen && !facesMoreBuilt) {
        // First open ever (v140): the contents were never in the
        // DOM before this tap — build them now, open.
        facesMoreBuilt = true;
        facesMoreOpen = true;
        render();
        const fresh = document.querySelector(".faces-more") as HTMLElement | null;
        if (fresh && document.getElementById("face-stage"))
          window.setTimeout(() => fresh.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }), 60);
      } else {
        facesMoreOpen = wrap.classList.toggle("open");
        t.setAttribute("aria-expanded", String(facesMoreOpen));
        if (facesMoreOpen && document.getElementById("face-stage"))
          window.setTimeout(() => wrap.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" }), 60);
      }
    }
  } else if (action === "thread-menu-toggle") {
    const wrap = t.closest(".thread-menu") as HTMLElement | null;
    if (wrap) {
      const open = wrap.classList.toggle("open");
      t.setAttribute("aria-expanded", String(open));
    }
  } else if (action === "goto") {
    const next = t.dataset.tab as Tab;
    const scrollTo = t.dataset.scroll || "";
    const doSwitch = () => {
      tab = next;
      activePhoton = null;
      customizePhoton = null;
      dayOpen = false;
      // A connect confirmation only lives on the Connected tab it
      // belongs to, and so does a connect failure.
      if (!(tab === "you" && youView === "connections")) {
        justConnected = "";
        connectError = "";
        connectErrorKind = "";
      }
      if (tab === "store") storeShelfOpen = scrollTo === "store-upkeep";
      if (tab === "you") { youView = ""; connectionView = ""; }
      // Ending a call leaves the thread; the call screen is chat-only.
      if (callPhotonName) endCall();
      if (tab === "you") loadYou().then(render);
      // The wall lands at once, then takes its fresh order and badges:
      // a message sent or received since the last look must not leave
      // the Faces standing in yesterday's order, or a new message
      // unbadged (content instant, no polling).
      if (tab === "chat")
        loadThreadActivity().then(() => { if (tab === "chat" && !activePhoton) render(); });
      if (tab === "chat") loadThreadUnread().then(() => { if (tab === "chat" && !activePhoton) render(); });
      // The Faces tab opens close at hand, however it was left.
      if (tab === "chat") {
        facesShowAll = false;
        loadCloseAtHandFaces().then(() => { if (tab === "chat" && !activePhoton) render(); });
      }
      render();
      // A new place starts at its top: the last tab's scroll depth
      // must not carry over (a switch used to land mid-page).
      window.scrollTo(0, 0);
      // A jump inside the new view (the blocked-call button lands on
      // the Store's Upkeep card): scroll once the view has landed.
      if (scrollTo) {
        const el = document.getElementById(scrollTo);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    // A real tab change swaps at once and the new view settles in
    // (the Showroom charter, see fadeTo) — no chop, no dead air.
    // Staying on the same tab switches at once too.
    if (next !== tab) fadeTo(doSwitch);
    else doSwitch();
  } else if (action === "you-open") {
    youView = t.dataset.view || ""; connectionView = "";
    if (youView === "connections") loadConnected().then(render);
    if (youView === "notifications") {
      loadNotifications().then(render);
      loadThreadUnread().then(render);
    }
    render(); window.scrollTo(0, 0);
  } else if (action === "notifications-open") {
    // The header bell: the same Notifications screen the You tab
    // lists, reached from anywhere. Fresh lists load behind the swap.
    tab = "you"; youView = "notifications"; connectionView = "";
    activePhoton = null; customizePhoton = null; dayOpen = false;
    if (callPhotonName) endCall();
    loadYou().then(render);
    loadNotifications().then(render);
    loadThreadUnread().then(render);
    render(); window.scrollTo(0, 0);
  } else if (action === "you-back") {
    youView = ""; connectionView = ""; render(); window.scrollTo(0, 0);
  } else if (action === "connection-open") {
    connectionView = t.dataset.view || ""; render(); window.scrollTo(0, 0);
  } else if (action === "connection-back") {
    connectionView = ""; render(); window.scrollTo(0, 0);
  } else if (action === "store-shelf-toggle") {
    storeShelfOpen = !storeShelfOpen; render();
  } else if (action === "pricing-open") {
    // The one door prices walk through: the sheet (explanation, then
    // this item's figures and checkout) is built here, on the tap,
    // and nowhere else. Closing it re-gates; nothing is remembered.
    if (!stripeStatusData) await loadStripeStatus();
    const html = pricingSheetHtml(t.dataset.kind || "generic", t.dataset.id || "");
    if (html) openCard(html, t.closest("#card-modal") ? cardOpener || t : t);
  } else if (action === "pricing-back") {
    const kind = t.dataset.kind || ""; const id = t.dataset.id || "";
    if (kind === "photon") openPhotonCard(id, cardOpener);
    else if (kind === "atom") openAtomCard(id, cardOpener);
    else if (kind === "product" || kind === "personality") openProductCard(id, cardOpener);
    else if (kind === "tier") openTierCard(id as TierId, cardOpener);
  } else if (action === "goto-connections") {
    tab = "you"; youView = "connections"; connectionView = ""; dayOpen = false;
    loadConnected().then(render); render(); window.scrollTo(0, 0);
  } else if (action === "open-face") {
    const name = t.dataset.photon || ""; dayOpen = false; tab = "chat";
    if (name) { if (PHOTONS.some((x) => x.name === name)) openPhoton(name); else openThread(name); }
  } else if (action === "email-open") {
    // A summary row opens the whole message, one tap.
    const p = t.dataset.provider || "";
    openEmailMessage(
      p === "outlook" ? "outlook" : p === "imap" ? "imap" : "gmail",
      t.dataset.label || "",
      t.dataset.id || "",
      t,
    );
  } else if (action === "imap-disconnect") {
    // Forget an IMAP mailbox and its app-specific password. The mail
    // itself is untouched; the card goes away with it.
    t.setAttribute("disabled", "");
    const label = t.dataset.label || "";
    const r = await api.imapDisconnect(label);
    if (r && r.ok) {
      toast("Mailbox disconnected.");
      justConnected = "";
      await loadConnected();
      render();
    } else {
      toast("That mailbox didn't disconnect. Try again.", "err");
      t.removeAttribute("disabled");
    }
  } else if (action === "email-retry-open") {
    // The message didn't open: same message, one more try.
    if (emailOpenRetry) {
      openEmailMessage(emailOpenRetry.provider, emailOpenRetry.label, emailOpenRetry.id, t);
    }
  } else if (action === "inbox-retry") {
    // An inbox that didn't answer: say so on the button, then reload
    // the inboxes and re-render.
    t.setAttribute("disabled", "");
    t.textContent = "Checking…";
    loadConnected().then(render);
  } else if (action === "end-call") {
    endCall();
  } else if (action === "signin") {
    // App sign-in with Google. The server redirects to Google and back;
    // the return lands on You with a one-time session token. Say so
    // on the button first: the redirect can take a moment, and a button
    // that does nothing while Google loads reads as broken.
    t.setAttribute("disabled", "");
    t.textContent = "Taking you to Google…";
    location.href = `/api/oauth/google/start-signin?accountId=${encodeURIComponent(getAccountId())}`;
  } else if (action === "read-size") {
    const s = t.dataset.size;
    setReadSize(s === "large" || s === "xl" ? s : "normal");
  } else if (action === "read-contrast") {
    setReadContrast(!readContrast);
  } else if (action === "sound-toggle") {
    // Upkeep switch: flip the interface sounds on or off, on this
    // device. The blip is forced, so flipping them off still answers
    // the tap and flipping them on is heard at once; every other
    // sound respects the setting from the next tap on.
    const on = !soundsEnabled();
    setSoundsEnabled(on);
    playToggle(on, true);
    render();
    toast(on ? "App sounds are on." : "App sounds are off.");
  } else if (action === "nova-checkins" || action === "nova-nudges") {
    // Nova's gentler default, switched by the owner: check-ins or
    // getting-started nudges, on until turned off. Saved on the server
    // for this account, so it follows the owner across devices — and
    // the state re-read is the save, so a failed save never shows as
    // flipped.
    const key = action === "nova-checkins" ? "checkIns" : "gettingStartedNudges";
    const label = action === "nova-checkins" ? "Check-ins" : "Getting-started nudges";
    const next = !(state?.novaSettings?.[key] ?? true);
    t.setAttribute("disabled", "");
    const r = await api.novaSettings({ [key]: next });
    if (r && r.ok && r.novaSettings) {
      state.novaSettings = r.novaSettings;
      toast(`${label} ${next ? "on" : "off"}.`);
    } else {
      toast("That switch didn't save. Try again.", "err");
    }
    render();
  } else if (action === "side-pick") {
    // A door, picked in the first-open chooser or in the You tab: the
    // choice persists on this device, the chooser goes away, and the
    // Store follows the side at once.
    const picked = t.dataset.side === "personal" ? "personal" : "business";
    setSide(picked);
    hideChooser();
    render();
    toast(
      picked === "personal"
        ? "Personal side — the Novas."
        : "Business side — the Supernovas.",
    );
  } else if (action === "chooser-skip") {
    // Continue into the app without signing in — and without picking a
    // door. The dismissal is remembered on this device (Dec 27, 2026,
    // first-minute pass), so browsing first is not re-gated on every
    // open; the doors stay in the Store and in You.
    try {
      localStorage.setItem("prism5.chooserSkipped", "1");
    } catch {
      // Private mode: the chooser may return next open; nothing breaks.
    }
    hideChooser();
  } else if (action === "signout") {
    // Sign-out is local only: drop this device's account id and start
    // a fresh anonymous one. Everything stays on the server, and
    // signing back in with the same Google account brings it all back.
    clearAccountId();
    await refreshState();
    render();
    toast("Signed out. This device has a fresh, unsigned-in account now.");
  } else if (action === "retry-state") {
    // The server didn't answer on boot, and the account card said so:
    // check again. The button answers while the check runs, and a
    // second failure says so instead of going quiet.
    t.setAttribute("disabled", "");
    t.textContent = "Checking…";
    await refreshState();
    render();
    if (!state) toast("Still can't reach Prism. Check your connection and try again.", "err");
  } else if (action === "copy-account-id") {
    // The Account screen's Copy button: the account id goes to the
    // clipboard only — nothing is stored and nothing is sent.
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
    const ok = await writeTextToClipboard(getAccountId(), clipboard, legacyCopyFallback);
    toast(ok ? "Copied." : "That didn't copy. Try again.", ok ? "ok" : "err");
  } else if (action === "call-mic") {
    toggleCallMic();
  } else if (action === "check-now") {
    runProactiveCheck();
  } else if (action === "reminder-done") {
    const id = t.dataset.id || "";
    api.reminderDone(id).then(async (r: any) => {
      if (r && r.ok) {
        const rems = await api.reminders();
        if (rems && rems.ok) remindersData = rems.reminders || [];
        render();
        toast("Reminder done.");
      } else {
        toast("That didn't save. Try again.", "err");
      }
    });
  } else if (action === "day-start") {
    if (!ownsStartMyDay()) {
      toast("Start My Day is a Plug — find it in the Store.", "err");
      return;
    }
    dayOpen = true;
    dayHandled = 0;
    dayData = null;
    dayMoveOpen = false;
    loadDayBriefing();
  } else if (action === "day-back") {
    dayOpen = false;
    dayData = null;
    render();
  } else if (action === "day-confirm") {
    dayConfirmCurrent(t.dataset.confirm || "");
  } else if (action === "day-move-show") {
    dayMoveOpen = !dayMoveOpen;
    render();
  } else if (action === "day-move-quick") {
    dayMoveQuick(t.dataset.when || "later");
  } else if (action === "day-move-custom") {
    const input = document.getElementById("day-move-when") as HTMLInputElement | null;
    const value = input?.value || "";
    if (!value) {
      toast("Pick a time first.", "err");
      return;
    }
    dayMoveWith(new Date(value));
  } else if (action === "push-toggle") {
    togglePush();
  } else if (action === "msg-thread") {
    const id = t.dataset.id || "";
    if (id) openMessengerThread(id);
  } else if (action === "research-close") {
    const box = document.getElementById("research-results");
    if (box) {
      box.hidden = true;
      box.innerHTML = "";
    }
  } else if (action === "open-photon") {
    const name = t.dataset.photon || "";
    dayOpen = false;
    if (name) openPhoton(name);
  } else if (action === "photon-info") {
    // A Photon portrait in the Store: the character card, not the chat.
    // The Chat front keeps its own tap-to-open-thread behavior.
    openPhotonCard(t.dataset.photon || "", t);
  } else if (action === "atom-info") {
    // An Atom portrait in the Store: the character card, same as a
    // Photon's. An owned Atom's card carries the chat button.
    openAtomCard(t.dataset.atom || "", t);
  } else if (action === "open-atom") {
    // An owned Atom on the Chat front: open its thread, the same
    // thread view a Photon uses.
    const name = t.dataset.atom || "";
    dayOpen = false;
    if (name) openThread(name);
  } else if (action === "purchases-chat") {
    // A Face's Chat button on My Purchases: move to the Chat tab
    // first (the open-* actions assume it), then open the thread
    // the way the Chat front does.
    const photonName = t.dataset.photon || "";
    const atomName = t.dataset.atom || "";
    dayOpen = false;
    tab = "chat";
    if (photonName) openPhoton(photonName);
    else if (atomName) openThread(atomName);
    else render();
  } else if (action === "product-info") {
    openProductCard(t.dataset.slug || "", t);
  } else if (action === "tier-info") {
    openTierCard((t.dataset.tier as TierId) || "supernova", t);
  } else if (action === "card-close") {
    closeCard();
  } else if (action === "goto-messenger") {
    tab = "you"; youView = "connections"; connectionView = "messenger";
    loadConnected().then(render); render(); window.scrollTo(0, 0);
  } else if (action === "page-select") {
    // Which connected Page's threads to show. Empty id = the server's Page.
    const id = t.dataset.id || "";
    messengerSelectedPageId = id || null;
    messengerOpenId = null;
    messengerOpenMessages = null;
    messengerOpenError = "";
    await reloadMessengerThreads();
    render();
  } else if (action === "page-disconnect") {
    const id = t.dataset.id || "";
    if (!id) return;
    const r = await api.messengerDisconnect(id);
    if (r && r.ok) {
      toast("That Page is disconnected.");
      if (messengerSelectedPageId === id) {
        messengerSelectedPageId = null;
        messengerOpenId = null;
        messengerOpenMessages = null;
      }
      const pg = await api.messengerPages();
      if (pg && pg.ok) {
        messengerPagesData = pg.pages || [];
        if (!messengerSelectedPageId && (messengerPagesData || []).length) {
          messengerSelectedPageId = String((messengerPagesData || [])[0].pageId);
        }
      }
      await reloadMessengerThreads();
      render();
    } else {
      toast(r?.message || "That Page didn't disconnect. Try again.", "err");
    }
  } else if (action === "memory-import") {
    // The owner picked a file, read the summary, and tapped Import.
    // Only now is anything sent.
    if (!memoryParsed) return;
    const parsed = memoryParsed;
    const r = await api.memoryImport(parsed.source, parsed.title, parsed.content);
    if (r && r.ok) {
      memoryParsed = null;
      memoryParseError = "";
      const mem = await api.memoryList();
      if (mem && mem.ok) memoryImportsData = mem.imports || [];
      const sections = typeof r.imported?.sections === "number" ? r.imported.sections : 0;
      toast(
        sections > 1
          ? `Imported: ${parsed.title} (${sections} sections).`
          : `Imported: ${parsed.title}.`,
      );
      render();
    } else {
      toast(r?.message || "That memory didn't import. Try again.", "err");
    }
  } else if (action === "memory-discard") {
    memoryParsed = null;
    memoryParseError = "";
    render();
  } else if (action === "memory-delete") {
    const id = Number(t.dataset.id || "0");
    if (!id) return;
    const r = await api.memoryDelete(id);
    if (r && r.ok) {
      const mem = await api.memoryList();
      if (mem && mem.ok) memoryImportsData = mem.imports || [];
      toast("That memory is deleted.");
      render();
    } else {
      toast(r?.message || "That memory didn't delete. Try again.", "err");
    }
  } else if (action === "fact-delete") {
    // One remembered fact, deleted. The list comes back with the
    // answer, so the card re-renders exactly as the server holds it.
    const id = t.dataset.id || "";
    if (!id) return;
    const r = await api.factDelete(id);
    if (r && r.ok) {
      if (Array.isArray(r.facts)) factsData = r.facts;
      toast("Forgotten.");
      render();
    } else {
      toast(r?.message || "That fact didn't delete. Try again.", "err");
    }
  } else if (action === "account-delete-arm") {
    accountDeleteArmed = true;
    render();
  } else if (action === "account-delete-cancel") {
    accountDeleteArmed = false;
    render();
  } else if (action === "account-delete-confirm") {
    // Everything goes. On success the stored account id is cleared
    // and the app reloads as a fresh device account — the deleted
    // account is not recoverable, which the card said plainly.
    const r = await api.accountDelete();
    if (r && r.ok) {
      accountDeleteArmed = false;
      clearAccountId();
      try {
        localStorage.removeItem("prism5.refCode");
      } catch {
        // Nothing parked, nothing to clear.
      }
      toast("Your account is deleted.");
      window.setTimeout(() => location.reload(), 600);
    } else {
      toast(r?.message || "That delete didn't go through. Try again.", "err");
    }
  } else if (action === "trial-start") {
    // A trial start link (see trialLinkHtml): the name rides along
    // when the surface knew the assistant; beginTrialStart handles
    // the already-trialling, guest, and signed-in cases.
    void beginTrialStart(t.dataset.photon || "");
  } else if (action === "trial-pick") {
    // One tap in the trial chooser: start on the picked assistant.
    const name = t.dataset.photon || "";
    if (name) void doStartTrial(name);
  } else if (action === "card-chat") {
    // Owned Photon: close the card and open the thread. The card lives
    // in the Store, so the tap must also take the owner to the Chat
    // tab — before this fix it set the thread up and left them in the
    // Store, and "Start chatting" appeared to do nothing.
    const name = t.dataset.photon || "";
    closeCard();
    tab = "chat";
    if (name) openPhoton(name);
  } else if (action === "card-chat-atom") {
    // Owned Atom: close the card and open the thread, the same thread
    // view a Photon uses. Atoms have no customization flow, so this
    // goes straight to the thread.
    const name = t.dataset.atom || "";
    closeCard();
    tab = "chat";
    if (name) openThread(name);
  } else if (action === "back-to-front") {
    activePhoton = null;
    customizePhoton = null;
    dayOpen = false;
    render();
    // The conversation just left may be the most recent one now:
    // reload the order and the unread badges behind the wall already
    // on screen, and re-render only if the owner is still standing at it.
    loadThreadActivity().then(() => { if (tab === "chat" && !activePhoton) render(); });
    loadThreadUnread().then(() => { if (!activePhoton) render(); });
  } else if (action === "faces-all") {
    facesShowAll = true;
    render(); window.scrollTo(0, 0);
  } else if (action === "faces-close-at-hand") {
    facesShowAll = false;
    render(); window.scrollTo(0, 0);
  } else if (action === "keep-close-face" || action === "remove-close-face") {
    const name = t.dataset.photon || "";
    if (name) {
      const keeping = action === "keep-close-face";
      const r = keeping ? await api.keepClose(name) : await api.removeClose(name);
      if (r && r.ok) {
        closeAtHandFaces = Array.isArray(r.closeAtHandFaces)
          ? r.closeAtHandFaces
          : keeping
            ? [...closeAtHandFaces, name]
            : closeAtHandFaces.filter((x) => x !== name);
        toast(keeping ? `${labelForName(name)} is close at hand.` : `${labelForName(name)} removed from Close at hand.`);
      } else {
        toast(r?.message || "That didn't work. Try again.", "err");
      }
      render();
    }
  } else if (action === "mark-thread-unread") {
    const name = t.dataset.photon || "";
    if (name) {
      const r = await markThreadUnseen(name);
      if (r && r.ok) {
        toast("Marked as unread.");
      } else {
        toast(r?.message || "That didn't work. Try again.", "err");
      }
      render();
    }
  } else if (action === "starter-chip") {
    // A starter chip sends its prompt down the same path as a typed
    // message; the chips render only on an empty thread, and the
    // message they send is the thread's first, so they retire.
    const prompt = t.dataset.prompt || "";
    if (prompt) sendChat(prompt);
  } else if (action === "pin-face") {
    const name = t.dataset.photon || "";
    if (name) {
      const r = await api.pin(name);
      if (r && r.ok) {
        pinnedFaces = Array.isArray(r.pinnedFaces) ? r.pinnedFaces : [...pinnedFaces, name];
        toast(`${name} pinned.`);
      } else {
        toast(r?.message || "That didn't pin. Try again.", "err");
      }
      render();
    }
  } else if (action === "unpin-face") {
    const name = t.dataset.photon || "";
    if (name) {
      const r = await api.unpin(name);
      if (r && r.ok) {
        pinnedFaces = Array.isArray(r.pinnedFaces)
          ? r.pinnedFaces
          : pinnedFaces.filter((x) => x !== name);
        toast(`${name} unpinned.`);
      } else {
        toast(r?.message || "That didn't unpin. Try again.", "err");
      }
      render();
    }
  } else if (action === "copy-message") {
    // No re-render: copying changes nothing on the page, and a render
    // would lose the reader's scroll place for a toast's sake.
    const rawIndex = t.dataset.messageIndex;
    const index = rawIndex === undefined || rawIndex === "" ? -1 : Number(rawIndex);
    if (Number.isInteger(index) && index >= 0) await copyThreadMessage(index);
  } else if (action === "edit-message") {
    const rawIndex = t.dataset.messageIndex;
    const index = rawIndex === undefined || rawIndex === "" ? -1 : Number(rawIndex);
    if (Number.isInteger(index) && index >= 0) startEditThreadMessage(index);
  } else if (action === "cancel-edit-message") {
    cancelEditThreadMessage();
  } else if (action === "star-message" || action === "unstar-message") {
    const name = t.dataset.photon || "";
    const messageId = Number(t.dataset.messageId || "");
    if (name && Number.isInteger(messageId) && messageId > 0) {
      const r =
        action === "star-message"
          ? await api.starMessage(name, messageId)
          : await api.unstarMessage(name, messageId);
      if (r && r.ok) {
        threadStarredIds = Array.isArray(r.starredIds) ? r.starredIds : threadStarredIds;
        toast(action === "star-message" ? "Message starred." : "Message unstarred.");
        await loadStarredMessagesList();
      } else {
        toast(r?.message || "That didn't work. Try again.", "err");
      }
      render();
    }
  } else if (action === "research-toggle") {
    // The "Look something up" row opens under the composer; the
    // menu has done its job, so the re-render leaves it closed.
    researchOpen = !researchOpen;
    render();
    if (researchOpen) document.getElementById("research-input")?.focus();
  } else if (action === "edit-thread-title") {
    const name = t.dataset.photon || "";
    if (name) {
      const next = window.prompt(`Title for your conversation with ${name} — clear it to go back to the Face name:`, threadTitle);
      if (next !== null) {
        const r = await api.setThreadTitle(name, next);
        if (r && r.ok) {
          threadTitle = typeof r.title === "string" ? r.title : next.trim().slice(0, 80);
          toast(threadTitle ? "Title saved." : "Title cleared.");
          await loadThreadTitlesList();
        } else {
          toast(r?.message || "That title didn't save. Try again.", "err");
        }
        render();
      }
    }
  } else if (action === "edit-thread-note") {
    const name = t.dataset.photon || "";
    if (name) {
      const next = window.prompt(`Private note for ${name} — clear it to remove the note:`, threadNote);
      if (next !== null) {
        const r = await api.setThreadNote(name, next);
        if (r && r.ok) {
          threadNote = typeof r.note === "string" ? r.note : next.trim().slice(0, 500);
          toast(threadNote ? "Note saved." : "Note cleared.");
          await loadThreadNotesList();
        } else {
          toast(r?.message || "That note didn't save. Try again.", "err");
        }
        render();
      }
    }
  } else if (action === "add-thread-tag") {
    const name = t.dataset.photon || "";
    if (name) {
      const next = window.prompt(`Tag for your conversation with ${name} — a short label for what it is for:`, "");
      if (next !== null && next.trim()) {
        const r = await api.addThreadTag(name, next);
        if (r && r.ok) {
          threadTags = Array.isArray(r.tags) ? r.tags : [...threadTags, next.trim()];
          toast("Tag added.");
          await loadThreadTagsList();
        } else {
          toast(r?.message || "That tag didn't save. Try again.", "err");
        }
        render();
      }
    }
  } else if (action === "remove-thread-tag") {
    const name = t.dataset.photon || "";
    const tag = t.dataset.tag || "";
    if (name && tag) {
      const r = await api.removeThreadTag(name, tag);
      if (r && r.ok) {
        threadTags = Array.isArray(r.tags) ? r.tags : threadTags.filter((x) => x !== tag);
        toast("Tag removed.");
        await loadThreadTagsList();
      } else {
        toast(r?.message || "That tag didn't come off. Try again.", "err");
      }
      render();
    }
  } else if (action === "delete-thread") {
    const name = t.dataset.photon || "";
    if (!name) return;
    if (t.dataset.armed !== "1") {
      // First tap arms the button in place, inside the open menu, so
      // the owner sees exactly what will happen before anything goes:
      // out of the wall at once, held whole for 30 days. Nothing is
      // deleted until the second tap.
      t.dataset.armed = "1";
      t.textContent = "Tap again — held for 30 days";
      return;
    }
    const r = await api.threadDelete(name);
    if (r && r.ok) {
      applyConversationLists(r);
      threadNote = "";
      threadTitle = "";
      threadTags = [];
      threadStarredIds = [];
      conversationSearchQuery = "";
      conversationSearchResults = null;
      activePhoton = null;
      customizePhoton = null;
      toast(
        r.heldId === null || r.heldId === undefined
          ? `There was nothing stored with ${labelForName(name)} to delete.`
          : r.deleted > 0
            ? `Your conversation with ${labelForName(name)} is deleted — held for 30 days in Recently deleted.`
            : `What you kept with ${labelForName(name)} is deleted — held for 30 days in Recently deleted.`,
      );
      render();
    } else {
      toast(r?.message || "That conversation didn't delete. Try again.", "err");
    }
  } else if (action === "call") {
    callPhoton(t.dataset.photon || "");
  } else if (action === "report-prism") {
    reportToPrism(t.dataset.photon || "");
  } else if (action === "customize") {
    const name = t.dataset.photon || "";
    if (name) {
      customizePhoton = name;
      customizeStep = 1;
      customizeDesign = false;
      customizeTuning = {};
      render();
    }
  } else if (action === "custom-back") {
    const name = customizePhoton || "";
    if (name && customFor(name).done) openThread(name);
    else {
      customizePhoton = null;
      activePhoton = null;
      render();
    }
  } else if (action === "custom-step") {
    customizeStep = Math.max(1, Math.min(3, parseInt(t.dataset.step || "1", 10) || 1));
    customizeDesign = false;
    render();
  } else if (action === "custom-skip-step") {
    const step = customizeStep;
    saveCustom({ step }).then((ok) => {
      if (!ok) return;
      if (step < 3) {
        customizeStep = step + 1;
        customizeDesign = false;
        render();
      } else finishCustom();
    });
  } else if (action === "custom-skip-all") {
    saveCustom({ done: true }).then((ok) => {
      if (ok) finishCustom();
    });
  } else if (action === "custom-voice") {
    const voice = t.dataset.voice || "house";
    if (voice === "custom") {
      const c = customFor(customizePhoton || "");
      customizeTuning = { ...(c.tuning || {}) };
      customizeDesign = true;
      render();
      return;
    }
    saveCustom({ voice, step: 2 }).then((ok) => {
      if (!ok) return;
      customizeStep = 3;
      customizeDesign = false;
      render();
    });
  } else if (action === "custom-design-back") {
    customizeDesign = false;
    render();
  } else if (action === "custom-tune") {
    customizeTuning[t.dataset.q as string] = t.dataset.v === "yes";
    render();
  } else if (action === "custom-tune-save") {
    const missing = TUNING_QUESTIONS.filter((q) => !(q.key in customizeTuning));
    if (missing.length) {
      toast("Answer all seven questions first.", "err");
      return;
    }
    saveCustom({ voice: "custom", tuning: customizeTuning, step: 2 }).then((ok) => {
      if (!ok) return;
      customizeStep = 3;
      customizeDesign = false;
      render();
    });
  } else if (action === "custom-portrait") {
    saveCustom({ portrait: t.dataset.portrait || "" }).then((ok) => {
      if (ok) render();
    });
  } else if (action === "custom-look") {
    saveCustom({ lookSet: t.dataset.look || "" }).then((ok) => {
      if (ok) render();
    });
  } else if (action === "custom-finish") {
    saveCustom({ done: true, step: 3 }).then((ok) => {
      if (ok) finishCustom();
    });
  } else if (action === "clear-name") {
    api.setCustomName("").then(async (r: any) => {
      if (r && r.ok) {
        await refreshState();
        render();
        toast("Name cleared. You're back to Prism 5.");
      }
    });
  } else if (action === "text-send-confirm") {
    // The owner reviewed the draft and tapped Send. This is the only
    // tap that sends a text.
    if (!textDraft) return;
    const draft = textDraft;
    textDraft = null;
    const r = await api.sendText(draft.to, draft.body);
    if (r && r.ok) {
      toast(`Text sent to ${draft.toLabel}.`);
      await reloadMessages();
      render();
    } else if (r?.error === "contact_not_approved") {
      toast("That contact hasn't approved the connection yet — nothing was sent.", "err");
      render();
    } else if (r?.error === "not_connected") {
      toast("Texts aren't connected yet — nothing was sent.", "err");
      render();
    } else {
      toast(r?.message || "That text didn't send. Try again.", "err");
      textDraft = draft;
      render();
    }
  } else if (action === "text-send-edit") {
    textDraft = null;
    render();
  } else if (action === "cal-cancel") {
    // Two taps to cancel: first tap arms it, second confirms.
    confirmCancelId = t.dataset.id || null;
    render();
  } else if (action === "cal-cancel-abort") {
    confirmCancelId = null;
    render();
  } else if (action === "cal-cancel-confirm") {
    const id = t.dataset.id || "";
    confirmCancelId = null;
    const r = await api.cancelCalendar(id);
    if (r && r.ok) {
      toast("Event cancelled.");
      await reloadCalendar();
      render();
    } else {
      toast(r?.message || "That event didn't cancel. Try again.", "err");
      render();
    }
  } else if (action === "cal-book-confirm") {
    // The owner reviewed the booking and tapped Book. This is the only
    // tap that books.
    if (!bookDraft) return;
    const draft = bookDraft;
    bookDraft = null;
    const r = await api.bookCalendar(draft.title, draft.start, draft.end, draft.description || undefined, draft.attendees.length ? draft.attendees : undefined);
    if (r && r.ok) {
      toast(`Booked: ${draft.title}.`);
      await reloadCalendar();
      render();
    } else if (r?.error === "not_connected" || r?.error === "google_reauth") {
      toast("Calendar isn't connected — sign in again and try once more.", "err");
      render();
    } else {
      toast(r?.message || "That event didn't book. Try again.", "err");
      bookDraft = draft;
      render();
    }
  } else if (action === "cal-book-edit") {
    bookDraft = null;
    render();
  } else if (action === "inbox-refresh") {
    await reloadCalendar();
    render();
    toast("Calendar refreshed.");
  } else if (action === "drive-open") {
    const id = t.dataset.id || "";
    const r = await api.driveFile(id);
    state.driveFileRead = r || { ok: false, message: "That file didn't load." };
    openDriveDocument(t);
  } else if (action === "drive-close") {
    state.driveFileRead = null;
    closeCard();
    render();
  } else if (action === "drive-clear") {
    driveQuery = "";
    state.driveFileRead = null;
    const r = await api.driveSearch();
    if (r && r.ok) state.driveFiles = r.files || [];
    render();
  } else if (action === "search-open-thread") {
    const name = t.dataset.photon || "";
    dayOpen = false;
    if (name) openThread(name);
  } else if (action === "notification-open") {
    const id = Number(t.dataset.id || "");
    const row = notificationsList.find((n) => n.id === id);
    if (row && !row.read_at) {
      const r = await api.notificationRead(id);
      if (r && r.ok) {
        row.read_at = new Date().toISOString();
        if (typeof r.unread === "number") notificationsUnread = r.unread;
      }
    }
    // A reminder finding opens the Reminders screen, where the
    // reminder itself can be marked done; other findings have
    // nowhere deeper to go — the row already carries the whole item.
    if (t.dataset.kind === "reminder") {
      youView = "reminders";
      loadYou().then(render);
    }
    render();
  } else if (action === "notifications-read-all") {
    // One tap (v140): snapshot what is about to clear before it
    // clears — the unread notification ids from the list in hand,
    // and the thread markers from the clear's own answer — so the
    // Undo line can put every badge back exactly.
    const unreadIds = notificationsList.filter((n) => !n.read_at).map((n) => n.id);
    const [a, b] = await Promise.all([api.notificationsReadAll(), api.markAllThreadsRead()]);
    if (a && a.ok && b && b.ok) {
      notificationsUndo = {
        notificationIds: unreadIds,
        threadMarkers: Array.isArray(b.previous) ? b.previous : [],
      };
      if (notificationsUndoTimer) window.clearTimeout(notificationsUndoTimer);
      notificationsUndoTimer = window.setTimeout(() => {
        notificationsUndo = null;
        notificationsUndoTimer = null;
        render();
      }, 10000);
      await loadNotifications();
      await loadThreadUnread();
      toast("All caught up — every badge is clear.");
    } else {
      toast("That didn't clear. Try again.", "err");
    }
    render();
  } else if (action === "notifications-read-undo") {
    const undo = notificationsUndo;
    notificationsUndo = null;
    if (notificationsUndoTimer) {
      window.clearTimeout(notificationsUndoTimer);
      notificationsUndoTimer = null;
    }
    if (undo) {
      const [a, b] = await Promise.all([
        undo.notificationIds.length ? api.notificationsUnread(undo.notificationIds) : Promise.resolve({ ok: true }),
        undo.threadMarkers.length ? api.threadsReadRestore(undo.threadMarkers) : Promise.resolve({ ok: true }),
      ]);
      await loadNotifications();
      await loadThreadUnread();
      if (a && a.ok && b && b.ok) toast("Badges restored.");
      else toast("That didn't restore. Try again.", "err");
    }
    render();
  } else if (action === "notifications-show-more") {
    notificationsShowAll = true;
    render();
  } else if (action === "mark-all-read-arm") {
    markAllReadArmed = true;
    render();
  } else if (action === "mark-all-read-cancel") {
    markAllReadArmed = false;
    render();
  } else if (action === "mark-all-read-confirm") {
    const r = await api.markAllThreadsRead();
    markAllReadArmed = false;
    if (r && r.ok) {
      // Take the server's word for what stands, then refill the
      // snippets for anything that landed in the meantime.
      if (Array.isArray(r.unread)) threadUnreadList = r.unread;
      unreadConversations = [];
      await loadThreadUnread();
      toast(r.clearedMessages ? "All caught up — every badge is clear." : "Nothing was unread.");
    } else {
      toast("That didn't clear. Try again.", "err");
    }
    render();
  } else if (action === "deleted-restore") {
    const id = Number(t.dataset.id || "");
    if (!Number.isSafeInteger(id) || id <= 0) return;
    const r = await api.restoreDeletedThread(id);
    applyConversationLists(r);
    if (r && r.ok) {
      deleteForeverArmedId = null;
      toast(
        r.restored > 0
          ? `Your conversation with ${labelForName(String(r.name || ""))} is back.`
          : `What you kept with ${labelForName(String(r.name || ""))} is back.`,
      );
    } else {
      // A standing conversation, an unreadable snapshot, or a hold
      // that ran out: the server says which, in plain words, and the
      // lists it sent already stand above.
      toast(r?.message || "That conversation didn't come back. Try again.", "err");
    }
    render();
  } else if (action === "deleted-forever-arm") {
    const id = Number(t.dataset.id || "");
    deleteForeverArmedId = Number.isSafeInteger(id) && id > 0 ? id : null;
    render();
  } else if (action === "deleted-forever-cancel") {
    deleteForeverArmedId = null;
    render();
  } else if (action === "deleted-forever-confirm") {
    const id = Number(t.dataset.id || "");
    if (!Number.isSafeInteger(id) || id <= 0) return;
    const r = await api.deleteDeletedThreadForever(id);
    applyConversationLists(r);
    deleteForeverArmedId = null;
    if (r && r.ok) toast("Deleted for good.");
    else toast(r?.message || "That didn't delete. Try again.", "err");
    render();
  } else if (action === "search-clear") {
    conversationSearchQuery = "";
    conversationSearchResults = null;
    render();
  } else if (action === "import-add") {
    // One tap per person: files the friend-request email for that
    // contact. The import itself sent nothing.
    const idx = parseInt(t.dataset.idx || "-1", 10);
    const entry = importedContacts[idx];
    if (!entry) return;
    const owned = (state?.ownedSupernovas || []) as string[];
    const photon = owned[0] || "Prism";
    const r = await api.requestContact(photon, entry.name, entry.email, entry.phone || undefined);
    if (r && r.ok) {
      toast(`Connection request sent to ${entry.name}.`);
      importedContacts = importedContacts.filter((_, i) => i !== idx);
      await loadConnected();
      render();
    } else if (r?.error === "already_requested") {
      toast("Request already sent — still waiting on their approval.");
      importedContacts = importedContacts.filter((_, i) => i !== idx);
      render();
    } else if (r?.error === "gmail_not_connected") {
      toast("Connect Gmail in You → Connections first.", "err");
    } else {
      toast("That request didn't send. Try again.", "err");
    }
  }
});

document.addEventListener("submit", async (e) => {
  const form = e.target as HTMLFormElement;
  // A submit button is a tap too, even though it carries no
  // data-action: the click answers it. (Enter key submits count the
  // same — the tap was still the owner's.)
  playClick();
  if (form.id === "name-form") {
    e.preventDefault();
    const input = document.getElementById("name-input") as HTMLInputElement;
    const name = input.value.trim();
    const r = await api.setCustomName(name);
    if (r && r.ok) {
      await refreshState();
      render();
      toast(name ? `Your assistant is ${name} now.` : "Name cleared. You're back to Prism 5.");
    } else {
      toast("That didn't save. Try again.", "err");
    }
  } else if (form.id === "custom-name-form") {
    e.preventDefault();
    const input = document.getElementById("custom-name-input") as HTMLInputElement;
    const name = input.value.trim();
    const ok = await saveCustom({ faceName: name, step: 1 });
    if (ok) {
      customizeStep = 2;
      customizeDesign = false;
      render();
      toast(name ? `Your Face is ${name} now.` : "Name kept as it was.");
    }
  } else if (form.id === "chat-form") {
    e.preventDefault();
    const input = document.getElementById("chat-input") as HTMLInputElement;
    const text = input.value.trim();
    if (!text) return;
    // While an edit stands, the composer saves the fix to the
    // message it came from — it does not send a new message, and
    // no reply is asked for.
    if (editingMessageId !== null) {
      input.value = "";
      await saveEditedThreadMessage(text);
    } else {
      sendChat(text);
    }
  } else if (form.id === "redeem-form") {
    e.preventDefault();
    const input = document.getElementById("redeem-input") as HTMLInputElement;
    const msg = document.getElementById("redeem-msg") as HTMLElement | null;
    const code = input.value.trim();
    if (!code) return;
    const r = await api.redeem(code);
    if (r && r.ok) {
      await refreshState();
      if (msg) msg.textContent = r.message || "That's the one. Everything's yours now.";
      input.value = "";
      render();
      toast(r.message || "That's the one. Everything's yours now.");
    } else {
      if (msg) msg.textContent = r?.message || "That code doesn't match";
      toast(r?.message || "That code doesn't match", "err");
    }
  } else if (form.id === "wrist-pair-form") {
    // Pairing the watch: the code goes to the server bound to this
    // account, and the watch picks the account id up on its next
    // claim. Success and failure both say so plainly, here and in a
    // toast — the watch itself confirms on its own screen.
    e.preventDefault();
    const input = document.getElementById("wrist-pair-input") as HTMLInputElement;
    const msg = document.getElementById("wrist-pair-msg") as HTMLElement | null;
    const code = input.value.trim();
    if (!code) return;
    const r = await api.wristPairBind(code);
    if (r && r.ok) {
      if (msg) msg.textContent = r.message || "Paired — your watch is connected.";
      input.value = "";
      toast(r.message || "Paired — your watch is connected.");
    } else {
      if (msg) msg.textContent = r?.message || "That code didn't pair. Check the watch and try again.";
      toast(r?.message || "That code didn't pair. Check the watch and try again.", "err");
    }
  } else if (form.id === "text-form") {
    // Draft first: this tap only shows the review panel. Sending takes
    // a second, explicit tap on "Send text".
    e.preventDefault();
    const fd = new FormData(form);
    const to = String(fd.get("to") || "");
    const body = String(fd.get("body") || "").trim();
    if (!to || !body) return;
    const sel = form.querySelector("select[name='to']") as HTMLSelectElement | null;
    const opt = sel?.selectedOptions?.[0];
    const toLabel = opt?.dataset.label || opt?.textContent || to;
    textDraft = { to, toLabel, body };
    render();
  } else if (form.id === "cal-book-form") {
    // Draft first: this tap only shows the review panel. Booking takes
    // a second, explicit tap on "Book this event".
    e.preventDefault();
    const fd = new FormData(form);
    const title = String(fd.get("title") || "").trim();
    const start = String(fd.get("start") || "");
    const end = String(fd.get("end") || "");
    const description = String(fd.get("description") || "").trim();
    const attendees = String(fd.get("attendees") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!title || !start || !end) return;
    if (new Date(end).getTime() <= new Date(start).getTime()) {
      toast("The end time has to be after the start time.", "err");
      return;
    }
    bookDraft = { title, start, end, description, attendees };
    render();
  } else if (form.id === "conversation-search-form") {
    e.preventDefault();
    const input = document.getElementById("conversation-search-input") as HTMLInputElement | null;
    conversationSearchQuery = (input?.value || "").trim();
    if (conversationSearchQuery.length < 2) {
      toast("Type at least 2 characters to search.", "err");
      return;
    }
    const r = await api.searchThreads(conversationSearchQuery);
    if (r && r.ok) {
      conversationSearchResults = r.results || [];
      render();
    } else {
      toast(r?.error || r?.message || "That search didn't run. Try again.", "err");
    }
  } else if (form.id === "drive-search-form") {
    e.preventDefault();
    const input = document.getElementById("drive-search-input") as HTMLInputElement | null;
    driveQuery = (input?.value || "").trim();
    state.driveFileRead = null;
    const r = await api.driveSearch(driveQuery || undefined);
    if (r && r.ok) {
      state.driveFiles = r.files || [];
      render();
    } else {
      toast(r?.message || "That search didn't run. Try again.", "err");
    }
  } else if (form.classList.contains("draft-form")) {
    e.preventDefault();
    const fd = new FormData(form);
    const label = form.dataset.label || "";
    const rawProvider = form.dataset.provider || "";
    const provider = rawProvider === "outlook" ? "outlook" : rawProvider === "imap" ? "imap" : "gmail";
    const to = String(fd.get("to") || "");
    const subject = String(fd.get("subject") || "");
    const body = String(fd.get("body") || "");
    const r =
      provider === "outlook"
        ? await api.outlookDraft(label, to, subject, body)
        : provider === "imap"
          ? await api.imapDraft(label, to, subject, body)
          : await api.saveDraft(label, to, subject, body);
    if (r && r.ok) {
      toast(
        provider === "outlook"
          ? "Draft saved to Outlook drafts."
          : provider === "imap"
            ? "Draft saved to that mailbox's drafts."
            : "Draft saved to Gmail drafts.",
      );
      form.reset();
    } else {
      toast("That draft didn't save. Check the account is connected.", "err");
    }
  } else if (form.id === "imap-connect-form") {
    // Connect a Yahoo, Apple Mail, or other IMAP mailbox. The server
    // tests the app-specific password against the real mail server
    // before storing anything; a wrong password never lands in the
    // database. The custom host field only matters for Other.
    e.preventDefault();
    const fd = new FormData(form);
    const provider = String(fd.get("provider") || "");
    const email = String(fd.get("email") || "").trim();
    const password = String(fd.get("password") || "");
    const host = String(fd.get("host") || "").trim();
    if (!email || !password) return;
    imapConnectMsg = "";
    imapConnectOk = false;
    const r = await api.imapConnect(provider, email, password, host);
    if (r && r.ok) {
      imapConnectOk = true;
      imapConnectMsg = `Connected: ${r.email || email}.`;
      justConnected = "imap";
      form.reset();
      await loadConnected();
      render();
      toast(`Connected: ${r.email || email}.`);
    } else {
      imapConnectOk = false;
      imapConnectMsg = r?.message || "That mailbox didn't connect. Try again.";
      render();
      toast(imapConnectMsg, "err");
    }
  } else if (form.id === "profile-form") {
    // About you: what the owner tells Prism about themselves.
    e.preventDefault();
    const fd = new FormData(form);
    const r = await api.profileSave({
      displayName: String(fd.get("displayName") || ""),
      about: String(fd.get("about") || ""),
      preferences: String(fd.get("preferences") || ""),
      notes: String(fd.get("notes") || ""),
      title: String(fd.get("title") || ""),
      pronouns: String(fd.get("pronouns") || ""),
    });
    if (r && r.ok) {
      profileData = r.profile || profileData;
      profileSaved = true;
      toast("Saved. Your Supernovas know you now.");
      render();
    } else {
      toast(r?.message || "That didn't save. Try again.", "err");
    }
  } else if (form.id === "fact-form") {
    // Add one remembered fact by hand (You → Memory).
    e.preventDefault();
    const fd = new FormData(form);
    const text = String(fd.get("text") || "").trim();
    if (!text) return;
    const r = await api.factAdd(text);
    if (r && r.ok) {
      if (Array.isArray(r.facts)) factsData = r.facts;
      form.reset();
      toast(r.duplicate ? "Already remembered." : "Remembered.");
      render();
    } else {
      toast(r?.message || "That fact didn't save. Try again.", "err");
    }
  } else if (form.id === "invite-form") {
    // Send one invite by email (You → Invites). The server's per-person
    // status says exactly what happened; nothing is claimed here that
    // the answer did not say.
    e.preventDefault();
    const fd = new FormData(form);
    const name = String(fd.get("name") || "").trim();
    const email = String(fd.get("email") || "").trim();
    if (!email) return;
    const r = await api.inviteSend([{ name, email }]);
    if (r && r.ok) {
      if (Array.isArray(r.invites) && invitesData) invitesData.invites = r.invites;
      const status = r.results?.[0]?.status || "";
      if (status === "sent") {
        form.reset();
        toast(`Invite sent to ${email}.`);
      } else if (status === "already_invited") {
        toast(`${email} was already invited.`, "err");
      } else if (status === "already_contact") {
        toast(`${email} is already a Switchboard contact.`, "err");
      } else if (status === "gmail_not_connected") {
        toast("Connect Gmail first — invites go out from your mailbox.", "err");
      } else if (status === "self") {
        toast("That is your own email address.", "err");
      } else {
        toast("That invite didn't send. Try again.", "err");
      }
      render();
    } else {
      toast(r?.message || "That invite didn't send. Try again.", "err");
    }
  } else if (form.id === "page-connect-form") {
    // Connect a Facebook Page with a Page access token. The token is
    // tested by the server before it is stored, and never shown back.
    e.preventDefault();
    const fd = new FormData(form);
    const token = String(fd.get("token") || "").trim();
    if (!token) return;
    const r = await api.messengerConnect(token);
    if (r && r.ok) {
      toast(`Connected: ${r.pageName || r.pageId}.`);
      form.reset();
      const pg = await api.messengerPages();
      if (pg && pg.ok) {
        messengerPagesData = pg.pages || [];
        if (!messengerSelectedPageId && (messengerPagesData || []).length) {
          messengerSelectedPageId = String((messengerPagesData || [])[0].pageId);
        }
      }
      await reloadMessengerThreads();
      render();
    } else {
      toast(r?.message || "That Page didn't connect. Check the code and try again.", "err");
    }
  } else if (form.id === "research-form") {
    e.preventDefault();
    const input = document.getElementById("research-input") as HTMLInputElement;
    const box = document.getElementById("research-results") as HTMLElement | null;
    const query = input.value.trim();
    if (!query || !box) return;
    box.hidden = false;
    box.innerHTML = `<p class="fine">Looking that up…</p>`;
    const r = await api.research(query);
    if (r && r.ok) {
      const results = (r.results || []) as any[];
      box.innerHTML = results.length
        ? `<div class="research-head"><b>Live results</b><button class="btn small" type="button" data-action="research-close">Close</button></div>` +
          results
            .map(
              (res: any) =>
                `<div class="research-item"><a href="${esc(res.url)}" target="_blank" rel="noopener">${esc(res.title || res.url)}</a><p>${esc(res.snippet || "")}</p><p class="fine">Source: ${esc(res.source || res.url)}</p></div>`,
            )
            .join("")
        : `<p class="fine">Nothing came back for that one.</p><button class="btn small" type="button" data-action="research-close">Close</button>`;
    } else {
      // Research not connected (or failed): the server's plain words,
      // never a guessed answer.
      box.innerHTML = `<p>${esc(r?.message || "The search didn't come back. Try that again in a moment.")}</p><button class="btn small" type="button" data-action="research-close">Close</button>`;
    }
  } else if (form.id === "reminder-form") {
    e.preventDefault();
    const textInput = document.getElementById("reminder-text") as HTMLInputElement;
    const whenInput = document.getElementById("reminder-when") as HTMLInputElement;
    const text = textInput.value.trim();
    const when = whenInput.value;
    if (!text || !when) return;
    const remindAt = new Date(when).toISOString();
    const r = await api.reminderCreate(text, remindAt);
    if (r && r.ok) {
      const rems = await api.reminders();
      if (rems && rems.ok) remindersData = rems.reminders || [];
      render();
      toast("Reminder set.");
    } else {
      toast(r?.error || "That reminder didn't save. Try again.", "err");
    }
  } else if (form.id === "day-add-form") {
    e.preventDefault();
    const titleInput = document.getElementById("day-add-title") as HTMLInputElement;
    const whenInput = document.getElementById("day-add-when") as HTMLInputElement;
    const title = titleInput.value.trim();
    if (!title) return;
    const due = whenInput.value ? new Date(whenInput.value).toISOString() : undefined;
    const r = await api.dayAddItem(title, undefined, due);
    if (r && r.ok) {
      toast("Added to today's plan.");
      await loadDayBriefing();
    } else {
      toast(r?.error || "That didn't save. Try again.", "err");
    }
  } else if (form.classList.contains("msg-send-form")) {
    e.preventDefault();
    const fd = new FormData(form);
    const conversationId = form.dataset.id || "";
    const text = String(fd.get("text") || "").trim();
    if (!conversationId || !text) return;
    const r = await api.messengerSend(conversationId, text, messengerSelectedPageId || undefined);
    if (r && r.ok) {
      toast("Reply sent as the Page.");
      form.reset();
      await openMessengerThread(conversationId);
    } else if (r?.error === "meta_error") {
      toast(r.message || "Meta refused the send.", "err");
    } else if (r?.error === "messenger_not_configured") {
      toast("Facebook Page messaging isn't connected yet.", "err");
    } else {
      toast(r?.message || "That reply didn't send. Try again.", "err");
    }
  } else if (form.classList.contains("contact-form")) {
    e.preventDefault();
    const fd = new FormData(form);
    const name = String(fd.get("name") || "");
    const address = String(fd.get("address") || "");
    const phone = String(fd.get("phone") || "");
    const photon = String(fd.get("photon") || "Prism");
    const r = await api.requestContact(photon, name, address, phone || undefined);
    if (r && r.ok) {
      toast(
        r.status === "approved"
          ? "Already connected — you can send to them."
          : "Connection request sent. They tap Approve or Decline in the email.",
      );
      form.reset();
      await loadConnected();
      render();
    } else if (r?.error === "already_requested") {
      toast("Request already sent — still waiting on their approval.");
    } else if (r?.error === "contact_declined") {
      toast("That contact was declined.", "err");
    } else if (r?.error === "gmail_not_connected") {
      toast("Connect Gmail in You → Connections first.", "err");
    } else {
      toast("That request didn't send. Try again.", "err");
    }
  }
});

// ---------- Contact import (.vcf / .csv) ----------
// Read on this device only. Importing parses the file and lists the
// people; it sends nothing. Each person is added with their own tap.
document.addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  if (!input || input.id !== "import-file") return;
  const file = input.files?.[0];
  if (!file) return;
  let text = "";
  try {
    text = await file.text();
  } catch {
    toast("That file couldn't be read. Try again.", "err");
    return;
  }
  importSkipped = 0;
  const isVcf = /\.vcf$/i.test(file.name) || /BEGIN:VCARD/i.test(text);
  const parsed = isVcf ? parseVcf(text) : parseCsv(text);
  const fresh = dedupeImported(parsed).filter(
    (c) => !((state?.contacts || []) as any[]).some((x: any) => String(x.address || "").toLowerCase() === c.email.toLowerCase()),
  );
  const already = parsed.length - fresh.length - importSkipped;
  importedContacts = fresh;
  render();
  if (fresh.length) {
    toast(`${fresh.length} contact${fresh.length === 1 ? "" : "s"} ready — tap Request connection on each one to send their request.`);
  } else {
    toast("No new contacts in that file — they may already be in the book, or have no email address.", "err");
  }
  if (already > 0) console.info(`${already} imported contact(s) already in the address book.`);
  input.value = "";
});

// ---------- Face switch (the Chat thread's dropdown) ----------
// Picking a name in the thread head's dropdown moves the
// conversation to that Face: a Supernova opens the way its card
// does (the customization steps are offered the first time), a
// Nova opens its thread straight away. Picking the Face already
// open changes nothing.
document.addEventListener("change", (e) => {
  const sel = e.target as HTMLSelectElement;
  if (!sel || sel.id !== "face-switch") return;
  const name = sel.value;
  if (!name || name === activePhoton) return;
  dayOpen = false;
  if (PHOTONS.some((x) => x.name === name)) openPhoton(name);
  else openThread(name);
});

// ---------- IMAP provider select ----------
// The custom mail-server field only matters for Other: Yahoo and Apple
// Mail fill their own server in. Show it when Other is picked, hide it
// otherwise, so the form never asks for what it does not need.
document.addEventListener("change", (e) => {
  const sel = e.target as HTMLSelectElement;
  if (!sel || sel.id !== "imap-provider-select") return;
  const host = document.getElementById("imap-custom-host") as HTMLInputElement | null;
  if (!host) return;
  host.hidden = sel.value !== "other";
  if (sel.value !== "other") host.value = "";
});

// ---------- Memory import (.json / .md / .txt) ----------
// The file is read on this device only. Parsing shows a summary and
// waits for the owner to tap Import; nothing is sent by picking a file.
document.addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  if (!input || input.id !== "memory-file") return;
  const file = input.files?.[0];
  if (!file) return;
  let text = "";
  try {
    text = await file.text();
  } catch {
    memoryParsed = null;
    memoryParseError = "That file couldn't be read. Try again.";
    render();
    return;
  }
  const parsed = parseMemoryFile(file.name, text);
  if ("error" in parsed) {
    memoryParsed = null;
    memoryParseError = parsed.error;
  } else {
    memoryParsed = parsed;
    memoryParseError = "";
  }
  render();
  input.value = "";
});

// ---------- Keyboard-aware chat ----------
// The thread is a full-height flex column (see body.is-thread in
// styles.css): the messages area flexes to whatever space is left
// after the Photon header and the composer, so the conversation and
// the input always stay in view. When the on-screen keyboard opens,
// the layout viewport shrinks (Android Chrome, interactive-widget=
// resizes-content) or the visual viewport shrinks (iOS / older
// Android) — either way the body height follows (100dvh minus the
// measured keyboard gap --kb), the messages area shrinks with it,
// and the composer, in flow at the bottom of the thread, stays just
// above the keyboard. The bottom tab bar and the brand header are
// hidden while in a thread, so nothing but the conversation and the
// composer competes for the shrunken screen: the clean, minimal
// layout of a plain chat app.
//
// While the chat input is focused (html.kb-chat), the research row
// hides — it is clutter while typing a message — and returns when
// the input blurs. Tapping the conversation dismisses the keyboard
// (and brings the research row back).
//
// While the keyboard itself is up (html.kb-open), the thread
// furniture yields — the portrait stage collapses and the header
// drops to essentials (see styles.css) — so the messages and the
// composer own the remaining height instead of one clipped line.
// The keyboard is recognised two ways, because phones report it two
// ways: with interactive-widget=resizes-content the visual viewport
// itself shrinks by the keyboard's height; with overlays-content it
// is the gap between the layout and visual viewports. Either way a
// shrink of the visual viewport's height far beyond any browser
// chrome's (~60px) is a keyboard, so the visible height is measured
// against the tallest the viewport has stood at this width. A
// focused composer input on a touch device is the second signal:
// the keyboard is coming even before its first resize lands.
function setupKeyboardDock(): void {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  let peakH = 0;
  let peakW = 0;
  let measuredKb = false;
  let focusKb = false;
  const applyKbOpen = () => root.classList.toggle("kb-open", measuredKb || focusKb);
  const update = () => {
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    root.style.setProperty("--kb", kb + "px");
    if (vv) {
      // A width change is a rotation or a window reshape: the old
      // peak belongs to the old shape, so start the measure over.
      if (peakW && Math.abs(vv.width - peakW) > 1) peakH = 0;
      peakW = vv.width;
      if (vv.height > peakH) peakH = vv.height;
      measuredKb = peakH - vv.height > 120;
      applyKbOpen();
    }
  };
  if (vv) {
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
  }
  document.addEventListener("focusin", (e) => {
    const id = (e.target as HTMLElement)?.id;
    if (id === "chat-input" || id === "research-input") {
      root.classList.toggle("kb-chat", id === "chat-input");
      root.classList.toggle("kb-research", id === "research-input");
      if (coarse) {
        focusKb = true;
        applyKbOpen();
      }
    }
    if (id === "chat-input") {
      window.setTimeout(() => {
        document.getElementById("messages")?.scrollTo({ top: 999999, behavior: "smooth" });
      }, 350);
    }
  });
  document.addEventListener("focusout", (e) => {
    const id = (e.target as HTMLElement)?.id;
    if (id === "chat-input" || id === "research-input") {
      // Focus may just be moving between the two inputs, so only
      // clear the classes when it left both.
      const next = (e as FocusEvent).relatedTarget as HTMLElement | null;
      if (!next || (next.id !== "chat-input" && next.id !== "research-input")) {
        root.classList.remove("kb-chat", "kb-research");
        focusKb = false;
        applyKbOpen();
      }
    }
  });
  // Tap the conversation to dismiss the keyboard.
  document.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#messages") && !t.closest("input, textarea, button, a, summary")) {
      (document.activeElement as HTMLElement)?.blur?.();
    }
  });
}

// ---------- First-open chooser ----------
// Shown once, only when the account has never
// signed in and the owner has never dismissed it. It exists so the
// account benefits are offered up front instead of hiding at the
// bottom of Upkeep: the sign-in is the same Google flow as the
// Upkeep card (same endpoint, same return), and skipping is always
// possible — nothing here forces an account.
// ---------- First-open chooser ----------
// Two doors, one app (Nov 19, 2026): "For my business" / "For me,
// personally" — the website's two doors, as the front door of the app,
// before Chat / Connected / Store / You. The choice persists on this
// device (see SIDE_KEY); until a door is picked
// the chooser shows on every open, and the app shows the business side.
// This replaces the old first-run landing: the pitch and the Google
// sign-in live on the chooser card itself now, so there is one front
// door instead of two gates in a row.
let chooserShown = false;
// Set once in init on a connect return (gmail/google/outlook
// connected): the owner just finished a task, and the chooser over the
// inbox they just connected would be jarring. Only this boot is
// suppressed — a later fresh open can still show it.
let suppressChooserOnce = false;
function chooserDismissed(): boolean {
  try {
    return localStorage.getItem("prism5.chooserSkipped") === "1";
  } catch {
    return false;
  }
}
function maybeShowChooser(): void {
  if (chooserShown) return;
  if (suppressChooserOnce) return;
  // A door already picked on this device: never show it again here.
  if (loadSide() !== "") return;
  // Browsing first is a settled choice too (Dec 27, 2026, first-minute
  // pass): a visitor who tapped "Browse first" is not re-gated on
  // every open — the doors stay one tap away in the Store and in You.
  if (chooserDismissed()) return;
  // State is not loaded yet: init calls this again after render.
  if (!state) return;
  // A door already picked on the account — on another device, or on
  // the website: the account is the truth, so no asking again here.
  // (refreshState already adopted the account side into the device
  // cache above; this is the belt to its braces for a state that
  // arrived another way.)
  if ((state as any)?.side === "business" || (state as any)?.side === "personal") return;
  chooserShown = true;
  const el = document.createElement("div");
  el.id = "side-chooser";
  el.className = "chooser";
  el.innerHTML = `<div class="chooser-card">
    <div class="chooser-art" aria-hidden="true"><img src="/rooms/room-starburst.webp" alt="" decoding="async"></div>
    <img class="chooser-mark" src="/icons/icon-192.png" alt="">
    <h1>Prism 5</h1>
    <p class="chooser-lede">One assistant that does it all, and becomes a second you.</p>
    <p class="chooser-line">A Face is an assistant with a name, a voice, and a job — she learns how you work. Meet them free; no account needed to look around.</p>
    <p class="chooser-line">Novas from $79, once · Supernovas from $499, once — every price explained in plain words before you pay.</p>
    <p class="chooser-line">And every assistant starts with a 14-day free trial — no card, no charge.</p>
    <div class="chooser-doors">
      <button class="chooser-door" data-action="side-pick" data-side="business"><img src="/brand/gem.jpg" alt=""><span>For my business</span></button>
      <button class="chooser-door" data-action="side-pick" data-side="personal"><img src="/brand/starburst.jpg" alt="" loading="lazy" decoding="async"><span>For me, personally</span></button>
    </div>
    <button class="btn primary chooser-signin" data-action="signin">Sign in or create account with Google</button>
    <button class="chooser-skip" data-action="chooser-skip">Browse first — no account needed</button>
  </div>`;
  document.body.appendChild(el);
}
function hideChooser(): void {
  document.getElementById("side-chooser")?.remove();
}

// ---------- Boot screen (Dec 22, 2026) ----------
// The cover in index.html stands over the app from the first paint
// while boot loads everything behind it. It comes down once the
// first render has landed AND it has had its couple of seconds
// (Neil, Dec 22, 2026: "Make both longer even if they don't need
// to be. Couple seconds. And animate an entrance.") — the prism
// gets its moment even on a fast, cached boot. As the cover fades
// (600ms), the app itself settles in behind it: fadeBootScreen
// adds .boot-entered to the body, and styles.css answers with the
// boot entrance — header, view and nav fading and rising gently
// into place, staggered. The class is dropped again once the
// entrance has played, so nothing of it lingers over the app.
// The minimum can never become a trap: it is a floor on the fade,
// not a gate on it. Two backstops keep it from ever trapping
// anyone: the 9s timer below (boot stalled somewhere in this
// bundle — by then the minimum is long past, so the fade is
// immediate) and the independent 12s failsafe inline in
// index.html (this bundle never ran at all), which knows nothing
// of the minimum and simply brings the cover down.
const BOOT_MIN_MS = 2000;
const bootStartedAt = performance.now();
let bootScreenGone = false;
let bootFadeArmed = false;
function dismissBootScreen(): void {
  if (bootScreenGone || bootFadeArmed) return;
  const remaining = BOOT_MIN_MS - (performance.now() - bootStartedAt);
  if (remaining > 0) {
    bootFadeArmed = true;
    window.setTimeout(fadeBootScreen, remaining);
    return;
  }
  fadeBootScreen();
}
function fadeBootScreen(): void {
  if (bootScreenGone) return;
  bootScreenGone = true;
  // The entrance starts as the cover lifts, cover or no cover —
  // if the inline failsafe already took the node, the app still
  // settles in.
  document.body.classList.add("boot-entered");
  window.setTimeout(() => document.body.classList.remove("boot-entered"), 1200);
  const el = document.getElementById("boot-screen");
  if (!el) return;
  el.classList.add("boot-done");
  window.setTimeout(() => el.remove(), 700);
}
window.setTimeout(dismissBootScreen, 9000);

// ---------- Boot ----------
(async function init() {
  const params = new URLSearchParams(location.search);
  // An invite link lands here as /?ref=PRISM-…: park the code on this
  // device now, and claim it below once the account is signed in (the
  // claim is what attributes this account to its inviter). Parking
  // first matters: the sign-in round trip leaves this page, and the
  // code has to survive it.
  const refParam = params.get("ref");
  if (refParam) {
    try {
      localStorage.setItem("prism5.refCode", refParam.slice(0, 40));
    } catch {
      // Private mode: the code lasts for this page only, and the
      // claim below still runs if the account is already signed in.
    }
  }
  // A trial deep link lands here as /?trial= or /?trial=<assistant>
  // (the website's trial button points here since Jan 1, 2027): park
  // the ask exactly like the referral code, so it survives the
  // sign-in round trip, and take it up below once the account's
  // standing is known. An unknown name parks as a general ask — the
  // chooser will settle it.
  const trialParam = params.get("trial");
  if (trialParam !== null) {
    const named = [...PHOTONS, ...ATOMS].some((x) => x.name === trialParam) ? trialParam : "";
    parkTrialIntent(named);
  }
  // No opening movie (Neil, Dec 10, 2026 — saved for ads): the app
  // opens straight to Faces, with no film and no delay.
  setupKeyboardDock();
  const t = params.get("tab");
  // Old tab names still land in the right place: a bookmark or an old
  // installed copy asking for Inboxes or Upkeep gets Connected or You.
  if (t === "inboxes" || t === "connected") { tab = "you"; youView = "connections"; }
  else if (t === "purchases") { tab = "you"; youView = "own"; }
  else if (t === "upkeep") tab = "you";
  else if (t === "faces") tab = "chat";
  else if (t === "store" || t === "you" || t === "chat") tab = t as Tab;
  // The connect-return flags are set here, before the first render, so
  // the confirmation banner (or the plain-word error with its retry)
  // is already in the Connected tab the owner lands on — not painted in
  // after the fact.
  const gmailParam = params.get("gmail");
  const googleParam = params.get("google");
  const outlookParam = params.get("outlook");
  if (gmailParam === "connected") {
    justConnected = "gmail";
    suppressChooserOnce = true;
  } else if (gmailParam === "error") {
    connectError = "Gmail sign-in didn't finish. Try again.";
    connectErrorKind = "gmail";
  }
  if (googleParam === "connected") {
    justConnected = "google";
    suppressChooserOnce = true;
  } else if (googleParam === "error") {
    connectError = "Calendar and Drive sign-in didn't finish. Try again.";
    connectErrorKind = "google";
  }
  if (outlookParam === "connected") {
    justConnected = "outlook";
    suppressChooserOnce = true;
  } else if (outlookParam === "error") {
    connectError = "Outlook sign-in didn't finish. Try again.";
    connectErrorKind = "outlook";
  }
  if (gmailParam || googleParam || outlookParam) { tab = "you"; youView = "connections"; connectionView = ""; }
  // App sign-in return: the OAuth callback hands back a one-time
  // session token, spent here once for the account id. The token is
  // then dropped from the address bar so it cannot be reused.
  // The exchange runs BEFORE the first state load and first paint.
  // Before this, boot loaded state for the old anonymous account,
  // painted "You are not signed in", and only then exchanged the
  // token — fixing the state in memory without repainting, so the
  // signed-out card stayed on screen until a reload. That was the
  // "not signed in" flash after coming back from Google: the first
  // render now already carries the signed-in account.
  const signin = params.get("signin");
  const session = params.get("session");
  let signinResult: "new" | "back" | "error" | null = null;
  let signinName = "";
  if (signin === "ok" && session) {
    const r: any = await api.authSession(session);
    if (r && r.ok) {
      // The exchange is the handoff: the browser now uses the linked
      // account id, so the sign-in survives a refresh and a new device
      // is one sign-in away from the same account.
      setAccountId(r.accountId);
      state = r;
      signinResult = r.isNew ? "new" : "back";
      signinName = r.auth?.name || r.auth?.email || "";
      // The chooser must not sit over a freshly signed-in account:
      // if it showed, take it down.
      hideChooser();
    } else {
      signinResult = "error";
    }
    history.replaceState(null, "", "/?tab=you");
  } else if (signin === "error") {
    signinResult = "error";
    history.replaceState(null, "", "/?tab=you");
  }
  // Sign-in recovery: the token above may have been spent in a
  // different browsing context than this one — on Android the
  // installed app's sign-in is diverted to a browser tab, the callback
  // loads there, and the token is burned there, so this context never
  // learns the linked account id from the URL. The server recorded
  // device id -> account id at link time, so ask for it here and adopt
  // it in this context instead of making the owner sign in again.
  // This runs whenever the token exchange did not already hand us a
  // state: a failed exchange (the token was already spent elsewhere)
  // is exactly the case it rescues.
  if (!state) {
    const rec: any = await api.authRecover();
    if (rec && rec.ok && rec.linked && rec.accountId && rec.accountId !== getAccountId()) {
      setAccountId(rec.accountId);
      authRecovered = true;
    }
  }
  if (!state) await refreshState();
  if (!state) {
    // Boot reached render with no state (the server did not answer in
    // 10s — a restart, a dead connection). Say so, and retry once a
    // few seconds later so a transient restart heals itself instead
    // of leaving an empty shell with no sign-in button.
    toast("Prism didn't answer just now — checking again in a moment.", "err");
    window.setTimeout(async () => {
      await refreshState();
      render();
      maybeShowChooser();
      dismissBootScreen();
    }, 5000);
  }
  // Referral claim (Stage 3): a parked invite code is claimed once
  // this account is signed in. Attribution by email already ran at
  // sign-in itself; this is the code path, for a link opened before
  // signing in or on a device that never got the email match. The
  // server keeps the first attribution, so claiming twice is harmless;
  // the park is cleared on any answer, claimed or not, so a spent or
  // foreign code is not retried on every boot.
  try {
    const parked = localStorage.getItem("prism5.refCode") || (refParam ? refParam.slice(0, 40) : "");
    if (parked && (state as any)?.auth?.signedIn) {
      const r: any = await api.referralsClaim(parked);
      if (r && r.ok) {
        try {
          localStorage.removeItem("prism5.refCode");
        } catch {
          // Nothing to clear.
        }
      }
    }
  } catch {
    // A failed claim never blocks boot; the park stays for next time.
  }
  // Trial start, taken up (Jan 1, 2027): a parked trial ask is acted
  // on only by a boot that carried the ask (?trial= above) or that
  // completed a sign-in — the two moments the ask is live. Any other
  // boot leaves the park untouched, so an ask made days ago never
  // ambushes a later open; beginTrialStart itself settles which of
  // its three cases (already trialling, guest, signed in) applies.
  if (trialParam !== null || signinResult || authRecovered) {
    const intent = takeTrialIntent();
    if (intent && state) void beginTrialStart(intent.name);
  }
  // The tab's data loads before the first render, but it must never
  // hold the render hostage: the calls are bounded now (see req in
  // api.ts), and even so the first render lands after 8s at the
  // latest, with the load finishing in the background and re-rendering
  // when it arrives. Before this, a stalled load left a cover
  // up with nothing behind it — the "connecting forever".
  const preload = tab === "you" ? (youView === "connections" ? Promise.all([loadYou(), loadConnected()]) : loadYou()) : null;
  if (preload) {
    const settled = preload.catch(() => {});
    await Promise.race([settled, new Promise((r) => window.setTimeout(r, 8000))]);
    settled.then(() => render());
  }
  render();
  maybeShowChooser();
  // The first render has landed: the boot cover comes down.
  dismissBootScreen();
  // Faces first (Neil, Dec 10, 2026): portraits are the home screen; no thread auto-opens.
  const gmail = gmailParam;
  if (gmail === "connected") toast("Gmail account connected.");
  if (gmail === "error") toast("Gmail sign-in didn't finish. Try again.", "err");
  const google = googleParam;
  if (google === "connected") toast("Calendar and Drive connected.");
  if (google === "error") toast("Calendar and Drive sign-in didn't finish. Try again.", "err");
  const outlook = outlookParam;
  if (outlook === "connected") toast("Outlook account connected.");
  if (outlook === "error") toast("Outlook sign-in didn't finish. Try again.", "err");
  // The return params have done their job: drop them from the address
  // bar so a refresh doesn't replay the banners and toasts. The flags
  // above already carry this boot's state.
  if (gmailParam || googleParam || outlookParam) history.replaceState(null, "", "/?tab=you");
  // A failed connect drops back on Connected with the failure in the
  // Email section, where its retry goes straight back to the sign-in
  // that failed (see connectErrorKind). No chooser reopens: the retry
  // is one tap on the banner, not a hunt for a button.
  if (signinResult === "new") {
    toast(
      `Account created — welcome to Prism 5${signinName ? ", " + signinName : ""}. Your welcome offer and Prism's story are in the You tab.`,
    );
  } else if (signinResult === "back") {
    toast(`Signed in — welcome back${signinName ? ", " + signinName : ""}.`);
  } else if (signinResult === "error") {
    toast("Sign-in didn't finish. Try again.", "err");
  }
  // Boot adopted the linked account through recovery (the sign-in was
  // completed in the browser tab, not in this context): say so, so the
  // owner can see the sign-in landed instead of wondering.
  if (authRecovered && state?.auth?.signedIn) {
    toast(`Signed in — welcome back${state.auth.name ? ", " + state.auth.name : ""}.`);
  }
  if (state && !state.brain) {
    // The brain is off until a key is set; the app still works.
    console.info("Brain not connected: set ANTHROPIC_API_KEY to turn chat on.");
  }
})();

// ---------- Return from the browser ----------
// The owner just came back to the installed app — most often from the
// browser tab a sign-in or a connect opened. The app process survived
// in the background with its old in-memory state, so a sign-in
// completed in that tab would otherwise sit invisible until the next
// cold open. Ask the server whether this device id was linked to an
// account in the meantime, and adopt it now. A re-render only happens
// when nothing the owner is typing would be lost: a focused composer,
// or one holding text, holds the render until the next navigation
// (the toast still says the account is connected).
function ownerIsTyping(): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return true;
  const chatInput = document.getElementById("chat-input") as HTMLInputElement | null;
  if (chatInput && chatInput.value) return true;
  const draft = document.querySelector("#view textarea") as HTMLTextAreaElement | null;
  if (draft && draft.value) return true;
  return false;
}
async function resumeRecover(): Promise<void> {
  const before = getAccountId();
  const rec: any = await api.authRecover();
  if (!rec || !rec.ok || !rec.linked || !rec.accountId || rec.accountId === before) return;
  setAccountId(rec.accountId);
  authRecovered = true;
  await refreshState();
  if (ownerIsTyping()) {
    toast("Your Google account is connected now.");
    return;
  }
  render();
  if (state?.auth?.signedIn) {
    toast(`Signed in — welcome back${state.auth.name ? ", " + state.auth.name : ""}.`);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void resumeRecover();
});
