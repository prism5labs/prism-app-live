// Prism 5 — standalone server (Bun + TypeScript, zero npm dependencies).
// Serves the PWA shell from public/ and the JSON API under /api/.
// No @hatch/space-sdk, no artifact runtime: plain Bun.serve, bun:sqlite,
// and fetch for the brain and Gmail.

import { join, normalize, extname } from "node:path";
import { config, brainConnected, brainProvider, googleConfigured, microsoftConfigured, isOwnerEmail } from "./server/config";
import {
  getOrCreateAccount,
  getOwned,
  ownsPhoton,
  ownsAtom,
  getThread,
  searchMessages,
  listExportThreads,
  listThreadActivity,
  addMessage,
  deleteThread,
  listDeletedThreads,
  deletedThreadsForExport,
  restoreDeletedThread,
  deleteDeletedThreadForever,
  listThreadUnread,
  markThreadRead,
  markThreadUnread,
  listUnreadConversations,
  markAllThreadsRead,
  restoreThreadReads,
  listThreadReads,
  pinFace,
  unpinFace,
  listPinnedFaces,
  keepFaceCloseAtHand,
  removeFaceCloseAtHand,
  listCloseAtHandFaces,
  isFaceCloseAtHand,
  normalizeThreadTag,
  addThreadTag,
  removeThreadTag,
  listTagsForThread,
  listThreadTags,
  isFacePinned,
  getThreadNote,
  setThreadNote,
  deleteThreadNote,
  listThreadNotes,
  searchThreadNotes,
  getThreadTitle,
  setThreadTitle,
  deleteThreadTitle,
  listThreadTitles,
  starMessage,
  unstarMessage,
  editOwnMessage,
  isMessageStarred,
  listStarredMessageIds,
  listStarredMessages,
  incrementMeter,
  meterState,
  redeemFreeCode,
  trialState,
  trialActiveFor,
  startTrial,
  setCustomName,
  isUnlimited,
  getCustomization,
  getCustomizations,
  saveCustomization,
  listContacts,
  getContactByAddress,
  createContact,
  setContactPhone,
  getContactByToken,
  setContactStatus,
  markRequestSent,
  getProfile,
  saveProfile,
  getNovaSettings,
  saveNovaSettings,
  listImportedMemory,
  addImportedMemory,
  deleteImportedMemory,
  memoryDigest,
  identityBlock,
  personaSeed,
  // Stage 3 (Nov 30, 2026): structured facts, invites/referrals,
  // referral credit, the chat rate-limit counters, the daily backup,
  // and the export view of imported memory.
  listFacts,
  publicFacts,
  addFact,
  deleteFact,
  MAX_FACTS,
  MAX_FACT_CHARS,
  ensureReferralCode,
  recordInvite,
  listInvites,
  applyReferralAttribution,
  getAttribution,
  listReferrals,
  referralCreditBalanceCents,
  listReferralCredits,
  consumeChatQuota,
  bootBackup,
  importedMemoryForExport,
  type Contact,
} from "./server/db";
import {
  chatWithTools,
  WEB_SEARCH_TOOL,
  RESEARCH_SYSTEM_NOTE,
  MAX_SEARCHES_PER_CALL,
  formatSearchResults,
} from "./server/anthropic";
import { TOOL_DEFINITIONS, executeTool, getToolConnectionState } from "./server/tools";
import { chat as geminiChat, chatStream as geminiChatStream } from "./server/gemini";
import { systemPromptFor, type OwnerContext } from "./server/personas";
import { voiceById } from "./shared/voices";
import {
  PHOTONS,
  photonByName,
  PHOTON_NAMES,
} from "./shared/photons";
import { SUPERNOVA, SATELLITE, UPKEEP, NOVA, PERSONAL_UPKEEP, PRODUCTS, CATEGORIES } from "./shared/catalog";
import { productDisplayDescription } from "./shared/product-copy";
import { featureAccess, hasPersonalAccess } from "./shared/features";
import { ATOMS, atomByName } from "./shared/atoms";
import {
  authUrl,
  handleOAuthCallback,
  listInbox,
  getMessage as gmailGetMessage,
  saveDraft,
  sendFromAny,
  connectedLabels,
  isValidGmailLabel,
  gmailLabelTitle,
  type GmailLabel,
} from "./server/gmail";
// Outlook mail (Microsoft Graph): the same shape as Gmail, so an Outlook
// mailbox shows as its own card in Inboxes and can save real drafts.
import {
  authUrl as outlookAuthUrl,
  handleOAuthCallback as outlookHandleOAuthCallback,
  listInbox as outlookListInbox,
  getMessage as outlookGetMessage,
  saveDraft as outlookSaveDraft,
  connectedLabels as outlookConnectedLabels,
  isValidOutlookLabel,
  outlookLabelTitle,
  type OutlookLabel,
} from "./server/outlook";
// IMAP mail (Yahoo, Apple Mail, any other IMAP mailbox): the same shape
// as Gmail and Outlook, so an IMAP mailbox shows as its own card in
// Inboxes and can save real drafts. No OAuth client needed — the owner
// signs in with an app-specific password, tested before it is stored.
import {
  IMAP_PROVIDERS,
  connectImap,
  listInbox as imapListInbox,
  getMessage as imapGetMessage,
  saveDraft as imapSaveDraft,
  disconnectImap,
  connectedLabels as imapConnectedLabels,
  isValidImapLabel,
  imapLabelTitle,
  providerFor as imapProviderFor,
  type ImapLabel,
} from "./server/imap";
// Capability steps (design doc): each module owns its own routes and
// tables and reads its env vars directly; server.ts only mounts them.
import {
  authUrlExtra,
  handleExtraOAuthCallback,
  calendarStatus,
  listCalendarEvents,
  bookCalendarEvent,
  cancelCalendarEvent,
  freeBusy,
  driveStatus,
  searchDrive,
  readDriveFile,
} from "./server/google";
import { voiceStatus, voiceSay, voiceTranscribe } from "./server/voice";
import {
  handleWristApi,
  wristTranscribe,
  wristSpeak,
  wristVoiceGate,
  speechConfigured,
} from "./server/wrist";
import { handleMessenger } from "./server/messenger";
import {
  getTextsStatus,
  listTexts,
  sendText,
  incomingText,
  listCalls,
  dialCall,
  voiceWebhook,
  voicemailCallback,
} from "./server/telephony";
import { handleProactiveApi, startProactiveScheduler, createReminder } from "./server/proactive";
import { handleDayApi } from "./server/startmyday";
import {
  handleResearch,
  researchConfigured,
  searchWeb,
  MAX_QUERY_LENGTH,
} from "./server/research";
import { handleStripeWebhook, handleStripeStatus } from "./server/stripe";
import { buildThreadExport, buildFullExport, fullExportFilename, threadExportFilename } from "./server/threadExport";
import { recordDemoRequest, demoRequestRateLimited } from "./server/demoRequests";
// Google sign-in for the app itself: a person, not a device. Same OAuth
// client as Gmail; the account follows the owner across devices.
import {
  authUrlSignin,
  handleSigninCallback,
  exchangeSigninSession,
  recoverSignin,
  recordSigninStart,
  takeSigninStart,
  recordDownloadIntent,
  takeDownloadIntent,
  recordAppOAuthStart,
  takeAppOAuthStart,
  authStatus,
  getPerk,
  getBackstories,
  getGoogleIdentityRow,
  deleteAccountCompletely,
} from "./server/auth";
// Newsletter list: the landing promises Google sign-up also signs the
// user up for the newsletter; this module is the store and the sender.
import {
  subscribeNewsletter,
  subscribeFromWebsite,
  newsletterSignupRateLimited,
  unsubscribeNewsletter,
  listSubscribers,
  isOwnerAccount,
  sendPendingNewsletterWelcomes,
  startNewsletterScheduler,
} from "./server/newsletter";

// Switchboard is email. Reports to Prism 5 go to the Labs test inbox.
export const PRISM_REPORT_ADDRESS = "prism5labstest@gmail.com";
export const PRISM_REPORT_NAME = "Prism 5";

function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

// The connection request email: the friend request. The recipient taps
// Approve or Decline, and the link flips this account's contact row.
function contactRequestEmail(
  origin: string,
  accountId: string,
  contact: Contact,
): { subject: string; body: string } {
  const approve = `${origin}/api/contacts/approve?accountId=${encodeURIComponent(accountId)}&contact=${encodeURIComponent(contact.id)}&token=${encodeURIComponent(contact.token)}`;
  const decline = `${origin}/api/contacts/decline?accountId=${encodeURIComponent(accountId)}&contact=${encodeURIComponent(contact.id)}&token=${encodeURIComponent(contact.token)}`;
  return {
    subject: `Switchboard connection request: ${contact.photon} would like to send you reports`,
    body: [
      `Hi,`,
      ``,
      `${contact.photon}, a Launch from Prism 5 Labs running on its owner's phone, would like to connect with you on Switchboard so it can send you reports and messages by email.`,
      ``,
      `Approve this contact:`,
      approve,
      ``,
      `Decline:`,
      decline,
      ``,
      `Once you approve, ${contact.photon} can send to this inbox. If you decline, or just ignore this email, nothing is sent.`,
      ``,
      `— Prism 5 Labs Switchboard`,
    ].join("\n"),
  };
}

// How an account's owner is named in an invite: their About-you name
// first, then their Google name, then their email, then plain words.
function inviterDisplayName(accountId: string): string {
  const profile = getProfile(accountId);
  if (profile.displayName) return profile.displayName;
  const identity = getGoogleIdentityRow(accountId);
  if (identity?.name) return identity.name;
  if (identity?.email) return identity.email;
  return "A Prism 5 owner";
}

// The invite email (Stage 3, Nov 30, 2026): an invitation to try
// Prism 5 and to connect on Switchboard, carrying the inviter's
// referral link. Plain words, the house register, no prices — pricing
// lives on the website, never in an email.
function inviteEmail(
  inviterName: string,
  inviteeName: string,
  link: string,
): { subject: string; body: string } {
  return {
    subject: `${inviterName} invites you to try Prism 5 and connect on Switchboard`,
    body: [
      inviteeName ? `Hi ${inviteeName},` : `Hi,`,
      ``,
      `${inviterName} uses Prism 5, the Prism 5 Labs assistant app, and is inviting you to try it — and to connect with them on Switchboard, the app's built-in way for an assistant to reach the people its owner approves.`,
      ``,
      `Start here:`,
      link,
      ``,
      `That link carries ${inviterName}'s referral code, so Prism 5 knows you came from them.`,
      ``,
      `— Prism 5 Labs`,
    ].join("\n"),
  };
}

function decisionPage(title: string, line: string): Response {
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>body{font-family:Georgia,serif;background:#0f3d3e;color:#fdf6e3;text-align:center;padding:48px 20px}h1{font-size:28px}p{font-size:17px;line-height:1.5}</style></head><body><h1>${title}</h1><p>${line}</p></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

// The sign-in return page: the tap that gets the owner back into the
// installed app. After Google, the owner is sitting in a browser tab
// (a Custom Tab, with its bar and X). A redirect from here to the app
// would stay in that tab, so this page does not redirect: it shows one
// big button, a plain link to the app on this origin, carrying the
// one-time session token exactly as the old redirect did. Tapping a
// link to an in-scope URL is a user gesture, so Android's intent
// filters route it to the installed app window, which spends the token
// on arrival as before. If the page already loaded inside the
// installed app (display-mode standalone), it continues on its own
// with no tap. The page is self-contained on purpose: it must work in
// a bare tab with no app code loaded.
// Prism's own Android shell (Dec 13, 2026). The APK lives in the
// private downloads/ directory, outside public/; serveStatic only
// reads public/, so GET /api/download/android behind a signed-in
// Prism account is the one way to its bytes. It is a simple native
// WebView shell around this same web app — no Chrome, Custom Tab, or
// TWA — and it needs a connection. Nova and Supernova serve their own
// downloads on their own origins; old slugs here only redirect to the
// bare fixed URLs below, never carrying a Prism token or query.
// Loremaster is not a Labs surface and has no route or file here.
const PRISM_ANDROID_APK = join(import.meta.dir, "..", "downloads", "prism.apk");
const NOVA_DOWNLOAD_URL = "https://nova.prism5labs.com/api/download/android";
const SUPERNOVA_DOWNLOAD_URL = "https://supernova.prism5labs.com/api/download/android";

// The server-chosen Prism origin for an Android OAuth hand-back. The
// shell starts OAuth on app.prism5labs.com, while the registered
// callback may land on Render, so the start origin is recorded. It is
// derived only from the request host (loopback in tests), never from
// a query parameter, and the return path is always fixed.
function appOriginFor(req: Request): string {
  const url = new URL(req.url);
  if (url.hostname === "app.prism5labs.com") return "https://app.prism5labs.com";
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return url.origin;
  return "https://app.prism5labs.com";
}

function noteAppOAuthStart(req: Request, url: URL, accountId: string): void {
  if (url.searchParams.get("app") === "1") recordAppOAuthStart(accountId, appOriginFor(req));
}

// Fallback when the verified App Link does not fire by itself: one tap
// on the same path-scoped URL. The one-time code is not consumed here;
// only the Prism client spends it after /auth/exchange.
function appReturnPage(url: URL): Response {
  const code = url.searchParams.get("code") || "";
  const failed = url.searchParams.get("status") === "error";
  const target = code
    ? `/auth/app-return?code=${encodeURIComponent(code)}`
    : `/auth/app-return?status=${failed ? "error" : "ok"}`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const title = failed ? "That didn't finish" : "You're signed in";
  const line = failed
    ? "Tap below to return to the Prism 5 app and try again."
    : "Tap below to return to the Prism 5 app.";
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>body{font-family:Georgia,serif;background:#FFF3DC;color:#0F5257;text-align:center;padding:48px 20px}h1{font-size:28px}p{font-size:17px;line-height:1.5;max-width:420px;margin:0 auto}a.btn{display:inline-block;margin-top:28px;padding:16px 36px;background:#D62828;color:#FFF3DC;font-size:20px;text-decoration:none;border-radius:999px}</style></head><body><h1>${title}</h1><p>${line}</p><a class="btn" href="${esc(target)}">Return to Prism 5</a></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

function oauthReturnPage(url: URL): Response {
  const session = url.searchParams.get("session") || "";
  const ok = url.searchParams.get("status") === "ok" && session.length > 0;
  const target = ok
    ? `/?tab=you&signin=ok&session=${encodeURIComponent(session)}`
    : "/?tab=you";
  const title = ok ? "You're signed in" : "Sign-in didn't finish";
  const line = ok
    ? "Tap below to open Prism 5. If the app doesn't open, reopen Prism 5 in your browser — you're signed in."
    : "Tap below to try again.";
  const button = ok ? "Open Prism 5" : "Try again";
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>body{font-family:Georgia,serif;background:#FFF3DC;color:#0F5257;text-align:center;padding:48px 20px}h1{font-size:28px}p{font-size:17px;line-height:1.5;max-width:420px;margin:0 auto}a.btn{display:inline-block;margin-top:28px;padding:16px 36px;background:#D62828;color:#FFF3DC;font-size:20px;text-decoration:none;border-radius:12px}</style></head><body><h1>${title}</h1><p>${line}</p><a class="btn" href="${esc(target)}">${button}</a><script>if(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches){window.location.replace(${JSON.stringify(target)});}</script></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

const PUBLIC_DIR = join(import.meta.dir, "..", "public");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function bad(message: string, status = 400): Response {
  // The wrist line (and any other small client) reads `message` for
  // what to show its human; `error` alone left those clients with
  // nothing to say. Both fields carry the words now.
  return json({ ok: false, error: message, message }, status);
}

async function readBody(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

function accountIdFrom(req: Request, body: any): string {
  const fromBody = typeof body?.accountId === "string" ? body.accountId.trim() : "";
  if (fromBody) return fromBody;
  const fromHeader = req.headers.get("x-account-id") || "";
  if (fromHeader.trim()) return fromHeader.trim();
  const url = new URL(req.url);
  const fromQuery = url.searchParams.get("accountId") || "";
  if (fromQuery.trim()) return fromQuery.trim();
  // The shared session cookie (prism5_account) is the LAST resort,
  // after body, header, and query — never the first source. It lets
  // the website, which cannot read the app's localStorage, present the
  // account the app already minted a cookie for.
  return cookieValue(req, ACCOUNT_COOKIE).trim();
}

// --- Cross-origin website leg (Nov 19, 2026) ---
// The website (prism5labs.com) reads the account's side from GET
// /api/state and writes it with POST /api/profile, but it lives on a
// different origin than the app and cannot read the app's localStorage
// (prism5.accountId). CORS is opened ONLY on /api/state and /api/profile,
// only for the two prism5labs.com origins and loopback dev origins, and
// only ever echoes the exact request origin — never * — with
// credentials. No other endpoint gets CORS. The shared session cookie
// (prism5_account) is minted only on a successful GET /api/state or
// POST /api/profile for a caller who already presented a valid
// accountId; it is never minted for an unauthenticated caller and never
// hands an account id to anyone who does not already have it.
const CORS_ALLOWED_ORIGINS = ["https://prism5labs.com", "https://www.prism5labs.com"];
const CORS_ALLOWED_PATHS = ["/api/state", "/api/profile"];
const CORS_LOOPBACK_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const ACCOUNT_COOKIE = "prism5_account";

// The exact origin to echo, or null when the origin is not allowed.
function corsOriginFor(req: Request): string | null {
  const origin = req.headers.get("origin") || "";
  if (!origin) return null;
  if (CORS_ALLOWED_ORIGINS.includes(origin)) return origin;
  if (CORS_LOOPBACK_ORIGIN.test(origin)) return origin;
  return null;
}

function corsHeaders(req: Request): Record<string, string> | null {
  const origin = corsOriginFor(req);
  if (!origin) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

// Apply the CORS headers to a response on /api/state or /api/profile.
// When accountId is given and the response succeeded, also mint the
// shared session cookie — only for a caller who already presented a
// valid accountId.
function corsResponse(req: Request, res: Response, accountId?: string): Response {
  const headers = new Headers(res.headers);
  const cors = corsHeaders(req);
  if (cors) for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  if (accountId && isValidAccountId(accountId) && res.status >= 200 && res.status < 300) {
    headers.append("Set-Cookie", accountCookieValue(req, accountId));
  }
  return new Response(res.body, { status: res.status, headers });
}

function accountCookieValue(req: Request, accountId: string): string {
  const url = new URL(req.url);
  // Secure only when the client-facing request is https. Behind Render
  // the request to Bun is plain http, so the proxy's X-Forwarded-Proto
  // is how that is known; local http dev stays without Secure.
  const isHttps = url.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const parts = [
    `${ACCOUNT_COOKIE}=${accountId}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    "Max-Age=31536000",
  ];
  if (isHttps) parts.push("Secure");
  if (url.hostname.endsWith(".prism5labs.com")) parts.push("Domain=.prism5labs.com");
  return parts.join("; ");
}

function cookieValue(req: Request, name: string): string {
  const cookie = req.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return "";
}

function isValidAccountId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(id);
}

// Plain words for a brain failure, shared by the chat endpoints.
function brainErrorMessage(error: string): string {
  return error === "brain_unreachable" || error === "brain_error"
    ? "Something went wrong on my end. Try that again in a moment."
    : "I can't answer just now. Try that again in a moment.";
}

// Chat serves both rosters: the Photons (business) and the Atoms
// (personal). A name is a chat name when it is on either roster. The
// thread store keys on the name either way, so an Atom's thread lives
// beside a Photon's with no second store.
function isChatName(name: string): boolean {
  return !!photonByName(name) || !!atomByName(name);
}

// Recently deleted conversations the chat can still name. A held
// snapshot under a name no longer on either roster is left out of
// every list and refused by id, exactly as the activity and unread
// lists leave such a name out.
function recentlyDeletedList(accountId: string) {
  return listDeletedThreads(accountId).filter((x) => isChatName(x.name));
}

// Every Faces-front list a delete, a restore, or a delete-for-good
// can change, in the shapes the client's own loaders read. The
// answer to each of those taps carries the lot, so the wall, the
// badges, and the overflow cards stand on the server's word at once
// instead of on a patched copy of what the client held before.
function conversationLists(accountId: string) {
  return {
    pinnedFaces: listPinnedFaces(accountId),
    activity: listThreadActivity(accountId).filter((x) => isChatName(x.name)),
    notes: listThreadNotes(accountId),
    titles: listThreadTitles(accountId),
    tags: listThreadTags(accountId),
    starred: listStarredMessages(accountId),
    unreadConversations: listUnreadConversations(accountId).filter((x) => isChatName(x.name)),
    recentlyDeleted: recentlyDeletedList(accountId),
  };
}

// Ownership for one chat name — or a live trial on that name, which
// counts as ownership for chat while it lasts (see the trial clause
// inside). A Photon: its own owned row (or the free
// code, which ownsPhoton already honors). An Atom: its own owned row
// (kind 'atom'; ownsAtom likewise honors the free code, and redeeming
// the free code writes every Atom row besides) OR the Nova product row
// (kind 'product', ref 'nova' — the generic Nova purchase in stripe.ts
// grants no single Atom, so it opens every Atom's chat). This is
// per-Atom on purpose: hasPersonalAccess in shared/features.ts opens
// the personal FEATURE SET (any Atom, a Nova, or a business Launch),
// which is a wider gate than "may chat with this Atom" and is not
// reused here.
function ownsChatName(accountId: string, name: string): boolean {
  // The trial clause (Jan 1, 2027): a live trial opens its one
  // assistant's chat exactly as ownership does, and closes it again
  // the moment day 14 passes — trialState computes that from the
  // start stamp on every call, so no job has to run to end a trial.
  if (trialActiveFor(getOrCreateAccount(accountId), name)) return true;
  if (photonByName(name)) return ownsPhoton(accountId, name);
  if (atomByName(name)) {
    if (ownsAtom(accountId, name)) return true;
    return getOwned(accountId).products.includes("nova");
  }
  return false;
}

// Everything both chat endpoints check before the brain is called:
// the account, the Photon, ownership, the monthly meter, and that a brain
// is connected. Returns the error response to send, or the pieces the
// brain call needs.
async function prepareChat(
  req: Request,
  body: any,
): Promise<
  | { error: Response }
  | {
      error?: undefined;
      accountId: string;
      photon: string;
      message: string;
      system: string;
      history: { role: "user" | "assistant"; content: string }[];
    }
> {
  const accountId = accountIdFrom(req, body);
  if (!isValidAccountId(accountId)) return { error: bad("accountId required", 400) };
  const photon = String(body.photon || "");
  const message = String(body.message || "").trim();
  if (!isChatName(photon)) return { error: bad("unknown photon", 400) };
  if (!message) return { error: bad("message required", 400) };
  if (message.length > 4000) return { error: bad("message too long", 400) };

  if (!ownsChatName(accountId, photon)) {
    // An expired trial on this very assistant gets its own answer
    // (Jan 1, 2027): the day-14 line Neil approved, word for word,
    // with the assistant's name in it. Everything from the trial is
    // still here — only the chatting has stopped.
    const trial = trialState(getOrCreateAccount(accountId));
    if (trial.started && !trial.active && trial.photon === photon) {
      return {
        error: json({
          ok: false,
          error: "trial_expired",
          message: `Your 14 days are up — ${photon} has stopped, and everything from your trial is still here. Keep ${photon} from the Store whenever you're ready.`,
        }),
      };
    }
    return {
      error: json({
        ok: false,
        error: "not_owned",
        message: `You don't own ${photon} yet. You can buy ${photon} in the Store, redeem a code in the You tab, or start the 14-day free trial every assistant starts with — no card, no charge.`,
      }),
    };
  }
  const a = getOrCreateAccount(accountId);
  if (!isUnlimited(a) && a.meter_used >= 300) {
    return {
      error: json({
        ok: false,
        error: "meter_exhausted",
        message:
          "You've used your 300 chats for this month. Upkeep gives you unlimited chat — Understand our pricing in the Store shows what it costs — or your allowance resets next month.",
      }),
    };
  }
  // Rate limit (Stage 3, Nov 30, 2026): the abuse ceiling, a separate
  // thing from the meter above. The meter is the entitlement rule —
  // 300 chats a month for accounts without Upkeep. The ceiling — 60
  // chats an hour, 300 a day — applies to every account, Upkeep or
  // not, and exists only to stop abuse and runaway loops; a normal
  // owner's day reaches neither. It runs after the ownership and
  // meter gates, so a refused chat never counts against it. Owner
  // accounts (OWNER_EMAILS) are exempt and uncounted, as on Nova and
  // Supernova. The count stands either way once counted.
  const identityRow = getGoogleIdentityRow(accountId);
  if (!identityRow || !isOwnerEmail(identityRow.email)) {
    const quota = consumeChatQuota(accountId);
    if (quota.limited) {
      return {
        error: json(
          {
            ok: false,
            error: "rate_limited",
            message:
              "You're sending chats faster than the app allows — the ceiling is 60 chats an hour and 300 a day, and it is there to stop abuse, not to ration you. Give it a little time and try again; nothing was saved and this didn't use one of your monthly chats.",
          },
          429,
        ),
      };
    }
  }
  if (!brainConnected()) {
    return {
      error: json({
        ok: false,
        error: "brain_not_connected",
        message:
          "I can't answer that one just now. Your message wasn't saved and it didn't use any of your chats.",
      }),
    };
  }
  const history = getThread(accountId, photon).map((m) => ({
    role: m.role,
    content: m.content,
  }));
  // The Photon's saved customization (if any) names the Face and sets how
  // it talks. No customization row means chat behaves exactly as before.
  const c = getCustomization(accountId, photon);
  // What the owner told Prism about themselves, and what they brought
  // from another AI. Both ride in the system prompt so the Photons know
  // the owner instead of starting cold. The profile is the owner's own
  // words; the identity block is the always-on core of their import
  // (who they are, so Prism knows them on sight); the digest is the
  // sections that answer this message, framed as background, never as
  // instructions; and the persona seed is who Prism is to them, from
  // their own export. The owner's name falls back to the name on their
  // signed-in Google identity when they never filled in a display name,
  // so a signed-in owner is never a stranger.
  const profile = getProfile(accountId);
  const auth = authStatus(accountId);
  const ownerContext: OwnerContext = {
    name: profile.displayName || auth.name || null,
    about: profile.about,
    preferences: profile.preferences,
    notes: profile.notes,
    title: profile.title,
    pronouns: profile.pronouns,
    facts: listFacts(accountId).map((f) => f.text),
    memoryDigest: memoryDigest(accountId, message),
    personaSeed: personaSeed(accountId),
    identityBlock: identityBlock(accountId),
  };
  // An Atom has no customization Face and no account custom name of its
  // own: the account's custom_name belongs to Prism, so an Atom is
  // addressed by its own name unless a customization row renames it.
  const displayName = atomByName(photon)
    ? c?.faceName || photon
    : c?.faceName || a.custom_name || photon;
  // Tools ride only on the Anthropic path: when it is active, the
  // prompt carries the account's live connection state and the tools
  // block, and the chat handlers below call chatWithTools. On the
  // Gemini / no-brain paths toolContext stays null and the prompt and
  // the chat call are exactly as before (plain chat, no tools).
  const toolContext =
    brainProvider() === "anthropic" ? getToolConnectionState(accountId) : null;
  const system = systemPromptFor(photon, displayName, c, ownerContext, toolContext);
  return { accountId, photon, message, system, history };
}

// Web search rides along with the Photon tools whenever a Brave key is
// configured: offered first, capped per message, and a failed search
// reaches the brain as plain words, never an upstream error. Without a
// key the definitions, executor, and prompt are exactly as before.
function chatToolSetup(accountId: string, system: string) {
  if (!researchConfigured()) {
    return {
      system,
      definitions: TOOL_DEFINITIONS,
      execute: (name: string, input: any) => executeTool(accountId, name, input),
    };
  }
  let searches = 0;
  const execute = async (name: string, input: any): Promise<string> => {
    if (name !== WEB_SEARCH_TOOL.name) return executeTool(accountId, name, input);
    if (searches >= MAX_SEARCHES_PER_CALL) {
      return "The search limit for this message was reached.";
    }
    searches++;
    const query =
      typeof input?.query === "string"
        ? input.query.trim().slice(0, MAX_QUERY_LENGTH)
        : "";
    if (!query) return "That search had no query to run.";
    try {
      const results = await searchWeb(query);
      return formatSearchResults(query, results);
    } catch (e) {
      console.error("Brain web search failed:", e);
      return `The search for "${query}" did not come back.`;
    }
  };
  return {
    system: `${system}\n\n${RESEARCH_SYSTEM_NOTE}`,
    definitions: [WEB_SEARCH_TOOL, ...TOOL_DEFINITIONS],
    execute,
  };
}

// --- State ---
function stateFor(accountId: string) {
  const a = getOrCreateAccount(accountId);
  const owned = getOwned(accountId);
  const displayName = a.custom_name || "Prism 5";
  // Sign-in: who this account belongs to, the welcome offer, and the
  // Photons' backstories. All empty for an account that never signed
  // in — the perks belong to account creation, not to a device.
  const auth = authStatus(accountId);
  const profile = getProfile(accountId);
  const ownerName = profile.displayName || auth.name || "neighbor";
  return {
    accountId,
    displayName,
    customName: a.custom_name,
    ownedSupernovas: owned.photons,
    ownedProducts: owned.products,
    ownedNovas: owned.atoms,
    // Nova feature sets (Nov 19, 2026): personal open with a Nova (or a
    // business Launch, or the free code); business open only with a
    // business Launch (or the free code). The client shows locked sets
    // as locked from this, and never invents its own gate.
    features: featureAccess(owned.products, a.free_code, owned.atoms),
    // Nova's gentler default: check-ins and getting-started nudges on
    // for Nova owners until the owner saves a choice in the You tab.
    novaSettings: getNovaSettings(accountId),
    // The Business-or-Personal side, from the account profile (Nov 19,
    // 2026) — the chooser's choice, remembered on the account, not the
    // device. Null when never chosen: the chooser shows until a door is
    // picked. THE WEBSITE LEG READS THIS: GET /api/state returns
    // `side` ("business" | "personal" | null) for the account, so a
    // signed-in visitor lands on their chosen door; the side is saved
    // with POST /api/profile { side }. The device copy (prism.side.v1)
    // is a cache — this field is the truth.
    side: profile.side,
    // The 14-day free trial (Jan 1, 2027): started/photon/endsAt/
    // daysLeft, computed fresh from the start stamp on every state
    // read, so the client shows the trial's standing without a second
    // endpoint — and `active` says whether the door is open today.
    trial: trialState(a),
    meter: meterState(a),
    upkeep: a.upkeep,
    freeCode: a.free_code,
    brain: brainConnected(),
    googleConfigured: googleConfigured(),
    microsoftConfigured: microsoftConfigured(),
    auth,
    perk: getPerk(accountId),
    backstories: getBackstories(accountId, ownerName, a.created_at),
    customizations: getCustomizations(accountId),
    supernovas: PHOTONS.map((p) => ({
      name: p.name,
      pronoun: p.pronoun,
      tagline: p.tagline,
      focus: p.focus,
      owned: owned.photons.includes(p.name),
    })),
  };
}

async function handleApi(req: Request, path: string): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method;

  // CORS preflight, ONLY on /api/state and /api/profile, no auth
  // needed. An allowed origin gets the full preflight answer; any
  // other origin gets a bare 204 with no Access-Control-Allow-Origin,
  // so the browser refuses the call.
  if (method === "OPTIONS" && CORS_ALLOWED_PATHS.includes(path)) {
    const origin = corsOriginFor(req);
    const headers: Record<string, string> = { Vary: "Origin" };
    if (origin) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
      headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "content-type, x-account-id";
      headers["Access-Control-Max-Age"] = "86400";
    }
    return new Response(null, { status: 204, headers });
  }

  // Step 10 — Stripe webhook. Mounted FIRST and routed straight to the
  // handler: it reads the raw body itself (req.text()) for the HMAC
  // signature, so nothing here may call readBody(req) for this path.
  if (path === "/api/stripe/webhook" && method === "POST") {
    return await handleStripeWebhook(req);
  }

  // GET /api/stripe/status — is the webhook secret set?
  if (path === "/api/stripe/status" && method === "GET") {
    return await handleStripeStatus(req);
  }

  // Website demo requests (Nov 23, 2026) — CORS preflight. The demo
  // form on prism5labs.com posts cross-origin with no credentials, so
  // this path gets its own preflight: exact-origin echo only (the
  // same allowlist as /api/state and /api/profile), POST and
  // content-type only, no credentials.
  if (method === "OPTIONS" && path === "/api/demo-request") {
    const origin = corsOriginFor(req);
    const headers: Record<string, string> = { Vary: "Origin" };
    if (origin) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "content-type";
      headers["Access-Control-Max-Age"] = "86400";
    }
    return new Response(null, { status: 204, headers });
  }

  // Website newsletter signup (Nov 26, 2026) — CORS preflight. The
  // "Stay in the loop" form on prism5labs.com posts cross-origin with
  // no credentials, so this path gets its own preflight, exactly like
  // /api/demo-request: exact-origin echo only, POST and content-type
  // only, no credentials.
  if (method === "OPTIONS" && path === "/api/newsletter/subscribe") {
    const origin = corsOriginFor(req);
    const headers: Record<string, string> = { Vary: "Origin" };
    if (origin) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "content-type";
      headers["Access-Control-Max-Age"] = "86400";
    }
    return new Response(null, { status: 204, headers });
  }

  // Step 10 — POST /api/research — live web search with sources.
  if (path === "/api/research" && method === "POST") {
    return await handleResearch(req);
  }

  // POST /api/demo-request — the website's "Text me the demo" form.
  // Public on purpose: the visitor has no account. The handler
  // validates the number, this route rate-limits by client address,
  // and the request is stored and emailed to the business inbox in
  // the shape the old mailto flow composed (src/server/demoRequests.ts).
  // A honeypot field rides along: a submission with anything in it
  // is a bot's, and it gets a quiet ok with no row and no email.
  if (path === "/api/demo-request" && method === "POST") {
    const withCors = (res: Response): Response => {
      const origin = corsOriginFor(req);
      if (!origin) return res;
      const headers = new Headers(res.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
      return new Response(res.body, { status: res.status, headers });
    };
    const body = await readBody(req);
    if (typeof body.website === "string" && body.website.trim() !== "") {
      return withCors(json({ ok: true }));
    }
    const ipKey =
      (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "noip";
    if (demoRequestRateLimited(ipKey)) {
      return withCors(
        json(
          {
            ok: false,
            error: "too_many_attempts",
            message: "Too many tries. Wait a few minutes and try again.",
          },
          429,
        ),
      );
    }
    const result = await recordDemoRequest(String(body.phone || ""));
    if (!result.ok) {
      return withCors(
        json(
          {
            ok: false,
            error: result.error,
            message:
              "That number doesn't look like a US cell number — check it and try again.",
          },
          400,
        ),
      );
    }
    return withCors(
      json({
        ok: true,
        already: result.already,
        message: result.already
          ? `Your demo request is already in — we'll text the demo to ${result.display}. Every text includes the opt-out: reply STOP to opt out.`
          : `Your demo request is in — we'll text the demo to ${result.display}. Every text includes the opt-out: reply STOP to opt out.`,
      }),
    );
  }

  // POST /api/newsletter/subscribe — the website's "Stay in the loop"
  // form. Public on purpose: the visitor has no account. The address
  // is validated, stored on the newsletter list (source "website",
  // src/server/newsletter.ts), and the welcome drain is kicked in the
  // background so the acknowledgement goes out at once — the signup
  // never waits on mail and never fails on it; a welcome that cannot
  // send yet stays pending for the hourly drain. A repeat signup
  // answers already = true and writes no second row. A honeypot
  // field rides along, exactly as on /api/demo-request: a submission
  // with anything in it is a bot's, and it gets a quiet ok with no
  // row and no email.
  if (path === "/api/newsletter/subscribe" && method === "POST") {
    const withCors = (res: Response): Response => {
      const origin = corsOriginFor(req);
      if (!origin) return res;
      const headers = new Headers(res.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
      return new Response(res.body, { status: res.status, headers });
    };
    const body = await readBody(req);
    if (typeof body.website === "string" && body.website.trim() !== "") {
      return withCors(json({ ok: true }));
    }
    const ipKey =
      (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "noip";
    if (newsletterSignupRateLimited(ipKey)) {
      return withCors(
        json(
          {
            ok: false,
            error: "too_many_attempts",
            message: "Too many tries. Wait a few minutes and try again.",
          },
          429,
        ),
      );
    }
    const result = subscribeFromWebsite(String(body.email || ""));
    if (!result.ok) {
      return withCors(
        json(
          {
            ok: false,
            error: result.error,
            message: "That email doesn't look right — check it and try again.",
          },
          400,
        ),
      );
    }
    if (!result.already) {
      void sendPendingNewsletterWelcomes().catch((e) =>
        console.error("newsletter welcome drain failed:", e),
      );
    }
    return withCors(
      json({
        ok: true,
        already: result.already,
        message: result.already
          ? "You're already on the list — no need to sign up twice. Welcome back."
          : "You're on the list — welcome! A short welcome email is on its way to " +
            result.email +
            ".",
      }),
    );
  }

  // Step 9 — Messenger (Facebook Pages only). The module returns null
  // for paths it does not own, so this never swallows another route.
  if (path.startsWith("/api/messenger")) {
    const r = await handleMessenger(req, path);
    if (r) return r;
  }

  // GET /api/state
  if (path === "/api/state" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return corsResponse(req, bad("accountId required", 400));
    return corsResponse(req, json({ ok: true, ...stateFor(accountId) }), accountId);
  }

  // GET /api/store — the full catalog (the client also bundles it).
  if (path === "/api/store" && method === "GET") {
    return json({
      ok: true,
      supernova: SUPERNOVA,
      satellite: SATELLITE,
      upkeep: UPKEEP,
      nova: NOVA,
      personalUpkeep: PERSONAL_UPKEEP,
      novas: ATOMS.map((a) => ({
        name: a.name,
        pronoun: a.pronoun,
        tagline: a.tagline,
        focus: a.focus,
      })),
      categories: CATEGORIES,
      products: PRODUCTS.map((p) => ({ ...p, description: productDisplayDescription(p) })),
      supernovaNames: PHOTON_NAMES,
    });
  }

  // GET /api/seed — the deployed Prism starts with her persona, not the
  // Original's private memory. The full seed is never copied into this repo.
  if (path === "/api/seed" && method === "GET") {
    return json({
      ok: true,
      seeded: false,
      persona: "distilled",
      note: "Prism starts with her persona, not the Original's private memory.",
    });
  }

  // POST /api/redeem — friends-and-family code, checked server-side only.
  if (path === "/api/redeem" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const code = String(body.code || "").replace(/\s+/g, "");
    if (!code) return bad("code required", 400);
    if (code === config.freeCode.replace(/\s+/g, "")) {
      redeemFreeCode(accountId);
      return json({
        ok: true,
        message: "That's the one. Everything's yours now.",
        ...stateFor(accountId),
      });
    }
    return json({ ok: false, message: "That code doesn't match" });
  }

  // POST /api/trial/start — the 14-day free trial, started in the app
  // (Jan 1, 2027). Before this route the trial existed only as a form
  // on the website that opened the visitor's email app; there was no
  // way to grant one at all. The rules, Neil's rulings of Jan 1, 2027:
  // a Google-signed-in account only (the trial follows the person, so
  // the 14 days can be counted and cannot be farmed by clearing
  // browser data); ONE assistant, the one named in the body; the
  // standard 300-chat meter (isUnlimited untouched); one trial per
  // person, ever — startTrial's UPDATE only lands while no trial was
  // ever started on the account; no card, and nothing here touches
  // Stripe. On start, the day-11 reminder the copy promises is written
  // into the reminders table, which the notifications feed surfaces
  // when it comes due — in-app only, no email, no new sender.
  if (path === "/api/trial/start" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "");
    if (!isChatName(photon)) return bad("unknown photon", 400);
    if (!authStatus(accountId).signedIn) {
      return json(
        {
          ok: false,
          error: "signin_required",
          message:
            "Sign in with Google first — the trial follows you to any device, so it starts on your account, not on this browser.",
        },
        403,
      );
    }
    const before = getOrCreateAccount(accountId);
    if (before.trial_started_at) {
      return json({
        ok: false,
        error: "trial_used",
        message: "Your 14-day free trial has already been started — one trial per person, and it is already on your account.",
        ...stateFor(accountId),
      });
    }
    if (!startTrial(accountId, photon)) {
      // Lost a race with a second start tap: the account has its
      // trial now, which is the answer either way.
      return json({
        ok: false,
        error: "trial_used",
        message: "Your 14-day free trial has already been started — one trial per person, and it is already on your account.",
        ...stateFor(accountId),
      });
    }
    const started = getOrCreateAccount(accountId);
    const day11 = new Date(Date.parse(started.trial_started_at!) + 11 * 24 * 60 * 60 * 1000).toISOString();
    createReminder(
      accountId,
      "Your free trial ends in 3 days — it stops on day 14 unless you say go",
      day11,
    );
    return json({
      ok: true,
      message: `Your 14-day free trial of ${photon} has started.`,
      ...stateFor(accountId),
    });
  }

  // GET /api/customize?photon= — the saved customization for one Photon.
  // POST /api/customize — save one step (or the whole flow) for one Photon.
  // Progress is per Photon, so the owner picks up where they left off.
  if (path === "/api/customize" && method === "GET") {
    const url = new URL(req.url);
    const photon = String(url.searchParams.get("photon") || "");
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!photonByName(photon)) return bad("unknown photon", 400);
    if (!ownsPhoton(accountId, photon)) return bad("not_owned", 403);
    const c = getCustomization(accountId, photon);
    return json({
      ok: true,
      customization: c || {
        photon,
        faceName: null,
        voice: "house",
        tuning: null,
        lookSet: null,
        portrait: null,
        step: 0,
        done: false,
      },
    });
  }
  if (path === "/api/customize" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "");
    if (!photonByName(photon)) return bad("unknown photon", 400);
    if (!ownsPhoton(accountId, photon)) return bad("not_owned", 403);
    const c = saveCustomization(accountId, photon, {
      faceName: body.faceName !== undefined ? body.faceName : undefined,
      voice: typeof body.voice === "string" ? body.voice : undefined,
      tuning:
        body.tuning && typeof body.tuning === "object" && !Array.isArray(body.tuning)
          ? body.tuning
          : undefined,
      lookSet: typeof body.lookSet === "string" || body.lookSet === null ? body.lookSet : undefined,
      portrait:
        typeof body.portrait === "string" || body.portrait === null ? body.portrait : undefined,
      step: typeof body.step === "number" ? body.step : undefined,
      done: typeof body.done === "boolean" ? body.done : undefined,
    });
    return json({ ok: true, customization: c });
  }

  // POST /api/custom-name — "Make it yours". Empty clears it.
  if (path === "/api/custom-name" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const name = String(body.name || "").trim().slice(0, 40);
    setCustomName(accountId, name ? name : null);
    return json({ ok: true, displayName: name || "Prism 5", customName: name || null });
  }


  // GET /api/threads/export-all — every conversation this account
  // holds, in one downloadable Markdown file. Mounted BEFORE
  // /api/threads/:name, whose pattern would otherwise swallow
  // "export-all" as a name. An account with no messages at all gets
  // the same clean 404 the single-thread export gives an empty thread.
  if (path === "/api/threads/export-all" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const threads = listExportThreads(accountId).filter((x) => isChatName(x.photon));
    if (threads.length === 0) return bad("no messages to export", 404);
    const exportedAt = new Date();
    const sections = threads.map((x) => ({ photon: x.photon, messages: getThread(accountId, x.photon) }));
    return new Response(buildFullExport(sections, exportedAt), {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${fullExportFilename(exportedAt)}"`,
      },
    });
  }

  // GET /api/threads/search?q= — search across all of this account's
  // conversations. Mounted BEFORE /api/threads/:name, whose pattern
  // would otherwise swallow "search" as a Photon name. Same account
  // resolution as the thread export route. The query is required and
  // must be at least 2 characters; results are account-scoped
  // snippets only, never full message bodies. Private thread notes
  // are searched too: a query that hits only a conversation's note
  // returns that conversation, its hit marked role "note", merged
  // with the message hits newest first under the same cap.
  if (path === "/api/threads/search" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const query = (url.searchParams.get("q") || "").trim();
    if (query.length < 2) return bad("search query must be at least 2 characters", 400);
    const messageResults = searchMessages(accountId, query);
    const results = [...messageResults, ...searchThreadNotes(accountId, query)]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .slice(0, 50);
    return json({ ok: true, query, results });
  }

  // GET /api/threads/notes — every conversation carrying one of this
  // account's private notes, most recently noted first: the index
  // behind the Chat front's notes view across Faces. Mounted BEFORE
  // /api/threads/:name for the same reason as search above — "notes"
  // would otherwise be swallowed as a Photon name.
  if (path === "/api/threads/notes" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, notes: listThreadNotes(accountId) });
  }

  // GET /api/threads/titles — every conversation carrying one of this
  // account's custom titles, most recently titled first: the index
  // behind the Chat front showing a conversation under its custom
  // title. Mounted BEFORE /api/threads/:name for the same reason as
  // notes above — "titles" would otherwise be swallowed as a name.
  if (path === "/api/threads/titles" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, titles: listThreadTitles(accountId) });
  }

  // GET /api/threads/tags — every tag this account has put on a
  // conversation, grouped for the Chat front's Tags card. Mounted
  // BEFORE /api/threads/:name for the same reason as notes above —
  // "tags" would otherwise be read as a Face name.
  if (path === "/api/threads/tags" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, tags: listThreadTags(accountId) });
  }

  // GET /api/threads/deleted — this account's recently deleted
  // conversations, newest deletion first: what a mistaken delete
  // can still bring back, and until when. Summaries only — no
  // message words leave through this list. Mounted BEFORE
  // /api/threads/:name for the same reason as notes above.
  if (path === "/api/threads/deleted" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, recentlyDeleted: recentlyDeletedList(accountId) });
  }

  // POST /api/threads/deleted/:id/restore and .../delete-forever —
  // bring one held conversation back whole, or destroy it before
  // its 30 days run out. Account-scoped throughout: another
  // account's held row, a missing id, and a name the chat no longer
  // knows all answer the same 404. A restore refuses with 409 while
  // anything stands in that Face's place, so it can never overwrite
  // a conversation made since the delete; a snapshot that will not
  // read whole answers 422 and stays held.
  const deletedThreadMatch = path.match(/^\/api\/threads\/deleted\/(\d+)\/(restore|delete-forever)$/);
  if (deletedThreadMatch && method === "POST") {
    const id = Number(deletedThreadMatch[1]);
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const held = listDeletedThreads(accountId).find((x) => x.id === id);
    if (!held || !isChatName(held.name)) {
      return json(
        { ok: false, error: "not_found", message: "That deleted conversation is no longer held.", ...conversationLists(accountId) },
        404,
      );
    }
    if (deletedThreadMatch[2] === "delete-forever") {
      if (!deleteDeletedThreadForever(accountId, id)) {
        return json(
          { ok: false, error: "not_found", message: "That deleted conversation is no longer held.", ...conversationLists(accountId) },
          404,
        );
      }
      return json({ ok: true, id, name: held.name, deletedForever: true, ...conversationLists(accountId) });
    }
    const restored = restoreDeletedThread(accountId, id);
    if (!restored.ok) {
      const standing = restored.reason === "standing";
      return json(
        {
          ok: false,
          error: restored.reason,
          name: restored.name || held.name,
          message: standing
            ? `A conversation with ${held.name} already stands, so the deleted one stays held — nothing was overwritten.`
            : restored.reason === "unreadable"
              ? "That deleted conversation will not read whole, so nothing was restored. It stays held."
              : "That deleted conversation is no longer held.",
          ...conversationLists(accountId),
        },
        standing ? 409 : restored.reason === "unreadable" ? 422 : 404,
      );
    }
    return json({
      ok: true,
      id,
      name: restored.name,
      restored: restored.restored,
      ...conversationLists(accountId),
    });
  }

  // GET /api/threads/unread — how many of each Face's messages this
  // account has not seen yet, most recently active first: the badges
  // on the Faces wall, so a proactive briefing or check-in is never
  // left sitting unseen. Only conversations with something unread
  // appear, and only under names the chat knows. Mounted BEFORE
  // /api/threads/:name for the same reason as notes above.
  if (path === "/api/threads/unread" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const unread = listThreadUnread(accountId).filter((x) => isChatName(x.name));
    return json({ ok: true, unread, total: unread.reduce((n, x) => n + x.count, 0) });
  }

  // GET /api/threads/unread-list — the unread list behind the
  // badges: each conversation holding unseen messages, with the
  // newest unseen line as a short snippet, most recent first, so a
  // briefing that landed while the owner was away can be found and
  // opened in one tap instead of hunted for tile by tile.
  if (path === "/api/threads/unread-list" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const conversations = listUnreadConversations(accountId).filter((x) => isChatName(x.name));
    return json({
      ok: true,
      conversations,
      total: conversations.reduce((n, x) => n + x.count, 0),
    });
  }

  // POST /api/threads/read-all — mark every unread conversation
  // read at once, for the owner who has caught up elsewhere and
  // wants the wall clear. One transaction, known Faces only, and a
  // message landing afterwards badges again. The answer carries
  // what was cleared and what (if anything) is still unread.
  if (path === "/api/threads/read-all" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const cleared = markAllThreadsRead(accountId, isChatName);
    return json({
      ok: true,
      clearedConversations: cleared.conversations,
      clearedMessages: cleared.messages,
      // The markers as they stood before the clear, so the client
      // can offer an exact Undo for a few seconds (v140).
      previous: cleared.previous,
      unread: listThreadUnread(accountId).filter((x) => isChatName(x.name)),
    });
  }

  // POST /api/threads/read-restore — the Undo behind mark-all-read:
  // put the caller's read markers back where the clear found them.
  // Only markers for known Faces are accepted, each either null (no
  // marker stood — delete the row) or a non-negative message id.
  if (path === "/api/threads/read-restore" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const markers = (Array.isArray(body.markers) ? body.markers : [])
      .filter(
        (m: any) =>
          m &&
          typeof m.name === "string" &&
          isChatName(m.name) &&
          (m.last_read_message_id === null ||
            (Number.isInteger(m.last_read_message_id) && m.last_read_message_id >= 0)),
      )
      .map((m: any) => ({ name: m.name, last_read_message_id: m.last_read_message_id }));
    restoreThreadReads(accountId, markers);
    return json({
      ok: true,
      unread: listThreadUnread(accountId).filter((x) => isChatName(x.name)),
    });
  }

  // GET /api/starred — every starred message for this account,
  // across all conversations, most recently starred first: the index
  // behind the Chat front's Starred view. Mounted BEFORE
  // /api/threads/:name for the same reason as notes above.
  if (path === "/api/starred" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, starred: listStarredMessages(accountId) });
  }

  // GET /api/threads/activity — this account's conversations, most
  // recently active first, so the Faces wall can put the people the
  // owner is actually talking with first. Mounted BEFORE
  // /api/threads/:name for the same reason as notes above. Names,
  // times and counts only; a name that is no longer a Face is left
  // out, exactly as the export leaves it out.
  if (path === "/api/threads/activity" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({
      ok: true,
      activity: listThreadActivity(accountId).filter((x) => isChatName(x.name)),
    });
  }

  // GET /api/threads/:name — a Photon or an Atom name; the thread store
  // keys on the name either way.
  const threadMatch = path.match(/^\/api\/threads\/([A-Za-z]+)$/);
  if (threadMatch && method === "GET") {
    const photon = threadMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    return json({
      ok: true,
      photon,
      owned: ownsChatName(accountId, photon),
      messages: getThread(accountId, photon),
    });
  }

  // GET /api/threads/:name/export — the same thread as a downloadable
  // Markdown transcript, so the owner can take their own conversation
  // back out. Same account and name checks as GET /api/threads/:name.
  // An empty thread has nothing to export: a clean 404 in the same
  // { ok: false, error } shape as every other error here.
  const threadExportMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/export$/);
  if (threadExportMatch && method === "GET") {
    const photon = threadExportMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const messages = getThread(accountId, photon);
    if (messages.length === 0) return bad("no messages to export", 404);
    const exportedAt = new Date();
    const filename = threadExportFilename(photon, exportedAt);
    return new Response(buildThreadExport(photon, messages, exportedAt), {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
      },
    });
  }

  // GET /api/pinned — the account's pinned Faces, in pinned order.
  if (path === "/api/pinned" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, pinned: listPinnedFaces(accountId) });
  }

  // POST /api/threads/:name/pin and /unpin — pin or unpin a Photon or
  // Atom conversation. Same account and name checks as the thread
  // export route. Pinning is idempotent.
  const threadPinMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/(pin|unpin)$/);
  if (threadPinMatch && method === "POST") {
    const photon = threadPinMatch[1];
    const verb = threadPinMatch[2];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    if (verb === "pin") pinFace(accountId, photon);
    else unpinFace(accountId, photon);
    return json({
      ok: true,
      photon,
      pinned: isFacePinned(accountId, photon),
      pinnedFaces: listPinnedFaces(accountId),
    });
  }

  // GET /api/close-at-hand — the account's Close at hand Faces.
  if (path === "/api/close-at-hand" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, closeAtHand: listCloseAtHandFaces(accountId) });
  }

  // POST /api/threads/:name/keep-close and /remove-close — keep an
  // owned Face close at hand, or take one off the shortlist. Same
  // account and name checks as the pin route; keeping also requires
  // ownership, since the shortlist is drawn from the owned lot.
  // Removing needs no ownership, so a stale row can always be
  // cleared. Both verbs are idempotent.
  const threadCloseMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/(keep-close|remove-close)$/);
  if (threadCloseMatch && method === "POST") {
    const photon = threadCloseMatch[1];
    const verb = threadCloseMatch[2];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    if (verb === "keep-close") {
      if (!ownsChatName(accountId, photon))
        return json(
          { ok: false, error: "not_owned", message: `You don't own ${photon} yet.` },
          403,
        );
      keepFaceCloseAtHand(accountId, photon);
    } else removeFaceCloseAtHand(accountId, photon);
    return json({
      ok: true,
      photon,
      closeAtHand: isFaceCloseAtHand(accountId, photon),
      closeAtHandFaces: listCloseAtHandFaces(accountId),
    });
  }

  // POST /api/threads/:name/read — mark one Photon or Atom
  // conversation read through its newest stored message. Same
  // account and name checks as the pin route. An empty conversation
  // is a clean no-op; the answer carries the standing marker and the
  // account's remaining unread, so the client never has to guess.
  const threadReadMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/read$/);
  if (threadReadMatch && method === "POST") {
    const photon = threadReadMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const lastReadMessageId = markThreadRead(accountId, photon);
    return json({
      ok: true,
      photon,
      lastReadMessageId,
      unread: listThreadUnread(accountId).filter((x) => isChatName(x.name)),
    });
  }

  // POST /api/threads/:name/unread — mark one Photon or Atom
  // conversation unread again: the marker moves back to just
  // before its newest assistant message, so exactly that message
  // counts as unread. Same account and name checks as the read
  // route. A conversation with no assistant message is a clean
  // no-op; the answer carries the standing marker and the
  // account's remaining unread, so the client never has to guess.
  const threadUnreadMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/unread$/);
  if (threadUnreadMatch && method === "POST") {
    const photon = threadUnreadMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const lastReadMessageId = markThreadUnread(accountId, photon);
    return json({
      ok: true,
      photon,
      lastReadMessageId,
      unread: listThreadUnread(accountId).filter((x) => isChatName(x.name)),
    });
  }

  // GET /api/threads/:name/starred — the ids of this account's
  // starred messages in one conversation, in starred order, so the
  // thread view can mark each starred message. Same account and
  // name checks as the pin route.
  const threadStarredMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/starred$/);
  if (threadStarredMatch && method === "GET") {
    const photon = threadStarredMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    return json({ ok: true, photon, starred: listStarredMessageIds(accountId, photon) });
  }

  // POST /api/threads/:name/star and /unstar — star or unstar one
  // message in a Photon or Atom conversation. The body carries the
  // message id; it must be a positive integer. Starring is
  // idempotent (starring twice is the same star) and the message
  // must belong to this account and this conversation, else a 404.
  // Unstarring a never-starred message is a clean no-op.
  const threadStarMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/(star|unstar)$/);
  if (threadStarMatch && method === "POST") {
    const photon = threadStarMatch[1];
    const verb = threadStarMatch[2];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const messageId = Number((body as any).messageId ?? (body as any).message_id);
    if (!Number.isInteger(messageId) || messageId <= 0) return bad("messageId required", 400);
    if (verb === "star") {
      if (!starMessage(accountId, photon, messageId)) return bad("message not found", 404);
    } else {
      unstarMessage(accountId, photon, messageId);
    }
    return json({
      ok: true,
      photon,
      messageId,
      starred: isMessageStarred(accountId, photon, messageId),
      starredIds: listStarredMessageIds(accountId, photon),
    });
  }

  // POST /api/threads/:name/edit-message — change the words of one
  // message the signed-in account itself sent in this conversation.
  // The body carries the message id and the new content. The store
  // refuses anything that is not this account's own ("user") message
  // in this conversation — a Face's message, another account's, or
  // another conversation's all answer 404, the same as a message
  // that is not there. Empty replacement words answer 400 (an edit
  // may not blank a message out) and words over the chat cap answer
  // 400 as too long. The answer carries the saved message whole, with
  // its edited_at stamp. Marking-read behaviour is untouched.
  const threadEditMessageMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/edit-message$/);
  if (threadEditMessageMatch && method === "POST") {
    const photon = threadEditMessageMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const messageId = Number((body as any).messageId ?? (body as any).message_id);
    if (!Number.isInteger(messageId) || messageId <= 0) return bad("messageId required", 400);
    const edited = editOwnMessage(accountId, photon, messageId, (body as any).content);
    if (!edited.ok) {
      if (edited.reason === "empty") return bad("content required", 400);
      if (edited.reason === "too-long") return bad("content too long", 400);
      return bad("message not found", 404);
    }
    return json({ ok: true, photon, message: edited.message });
  }

  // GET /api/threads/:name/note — this account's private note on a
  // Photon or Atom conversation. Same account and name checks as pin.
  const threadNoteGetMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/note$/);
  if (threadNoteGetMatch && method === "GET") {
    const photon = threadNoteGetMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    return json({ ok: true, name: photon, note: getThreadNote(accountId, photon) });
  }

  // POST /api/threads/:name/note — set, edit, or clear (empty note)
  // this account's private note on a conversation.
  const threadNoteMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/note$/);
  if (threadNoteMatch && method === "POST") {
    const photon = threadNoteMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const note = setThreadNote(accountId, photon, String(body.note ?? ""));
    return json({ ok: true, name: photon, note });
  }

  // GET /api/threads/:name/title — this account's custom title for a
  // Photon or Atom conversation. Same account and name checks as note.
  const threadTitleGetMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/title$/);
  if (threadTitleGetMatch && method === "GET") {
    const photon = threadTitleGetMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    return json({ ok: true, name: photon, title: getThreadTitle(accountId, photon) });
  }

  // POST /api/threads/:name/title — set, edit, or clear (empty title)
  // this account's custom title for a conversation.
  const threadTitleMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/title$/);
  if (threadTitleMatch && method === "POST") {
    const photon = threadTitleMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const title = setThreadTitle(accountId, photon, String(body.title ?? ""));
    return json({ ok: true, name: photon, title });
  }

  // GET /api/threads/:name/tags — this account's tags on one Photon
  // or Atom conversation, in the order they were added, so the
  // thread view can show them. Same account and name checks as pin.
  const threadTagsGetMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/tags$/);
  if (threadTagsGetMatch && method === "GET") {
    const photon = threadTagsGetMatch[1];
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    return json({ ok: true, name: photon, tags: listTagsForThread(accountId, photon) });
  }

  // POST /api/threads/:name/tag and /untag — put a tag on a Photon
  // or Atom conversation, or take one off. The body carries the tag;
  // it is normalized (trimmed, whitespace collapsed, 24 characters)
  // and an empty tag is a 400. Tagging is idempotent, and untagging
  // a tag the conversation does not carry is a clean no-op.
  const threadTagMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/(tag|untag)$/);
  if (threadTagMatch && method === "POST") {
    const photon = threadTagMatch[1];
    const verb = threadTagMatch[2];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const tag = normalizeThreadTag(String((body as any).tag ?? ""));
    if (!tag) return bad("tag required", 400);
    if (verb === "tag") addThreadTag(accountId, photon, tag);
    else removeThreadTag(accountId, photon, tag);
    return json({
      ok: true,
      photon,
      tag,
      tags: listTagsForThread(accountId, photon),
      allTags: listThreadTags(accountId),
    });
  }

  // POST /api/threads/:name/delete — delete this account's whole
  // conversation with a Photon or an Atom from the standing tables,
  // and hold the whole of it (messages, thread row, pin, note,
  // title, tags, stars, read marker) for 30 days in recently
  // deleted, so a mistaken delete can be brought back. Same account
  // and name checks as the pin route. A Face with nothing stored at
  // all is a clean no-op that holds nothing and reports zero
  // removed; a note or a pin alone is still held. The answer names
  // the held row and carries every list the delete changed.
  const threadDeleteMatch = path.match(/^\/api\/threads\/([A-Za-z]+)\/delete$/);
  if (threadDeleteMatch && method === "POST") {
    const photon = threadDeleteMatch[1];
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const result = deleteThread(accountId, photon);
    return json({
      ok: true,
      photon,
      deleted: result.deleted,
      heldId: result.heldId,
      heldUntil: result.heldUntil,
      pinned: isFacePinned(accountId, photon),
      ...conversationLists(accountId),
    });
  }

  // POST /api/chat — server-side gating, meter, then the brain.
  if (path === "/api/chat" && method === "POST") {
    const body = await readBody(req);
    const prep = await prepareChat(req, body);
    if (prep.error) return prep.error;
    const { accountId, photon, message, system, history } = prep;
    // Anthropic takes precedence; Gemini is only the free bridge when no
    // Anthropic key is set. Gating and the meter already ran above and wrap
    // this call either way.
    const toolSetup = chatToolSetup(accountId, system);
    const result =
      brainProvider() === "anthropic"
        ? await chatWithTools(
            toolSetup.system,
            history,
            message,
            toolSetup.definitions,
            toolSetup.execute,
          )
        : await geminiChat(system, history, message);
    if (!result.ok) {
      return json({ ok: false, error: result.error, message: brainErrorMessage(result.error) });
    }
    addMessage(accountId, photon, "user", message);
    addMessage(accountId, photon, "assistant", result.reply);
    incrementMeter(accountId);
    const after = getOrCreateAccount(accountId);
    return json({ ok: true, reply: result.reply, meter: meterState(after) });
  }

  // POST /api/chat/stream — the same chat, streamed. The reply arrives as
  // server-sent events, {"delta": "..."} as each piece lands, then
  // {"done": true, "reply": "...", "meter": {...}}. The thread and the
  // meter are only touched once the whole reply is in, exactly like
  // /api/chat, so a failed stream saves nothing and charges nothing.
  // Anthropic has no streaming client here, so it answers in one delta.
  if (path === "/api/chat/stream" && method === "POST") {
    const body = await readBody(req);
    const prep = await prepareChat(req, body);
    if (prep.error) return prep.error;
    const { accountId, photon, message, system, history } = prep;
    const stream = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        let closed = false;
        const sendRaw = (text: string) => {
          if (closed) return;
          try {
            controller.enqueue(enc.encode(text));
          } catch {
            closed = true;
          }
        };
        const send = (obj: unknown) => sendRaw(`data: ${JSON.stringify(obj)}\n\n`);
        // Heartbeat: the free Gemini bridge can sit silent for minutes
        // before its first token, and an idle SSE connection is closed
        // after ~10s (Bun's default idleTimeout, and proxies in front).
        // A comment line every 5s keeps the stream alive while the brain
        // thinks. SSE comments are ignored by the client parser.
        sendRaw(": connected\n\n");
        const heartbeat = setInterval(() => sendRaw(": ping\n\n"), 5000);
        let full = "";
        try {
          if (brainProvider() === "anthropic") {
            // Anthropic has no streaming client here, so the tool loop
            // runs to completion and the whole reply goes out as one
            // delta, exactly the shape this handler already used.
            const toolSetup = chatToolSetup(accountId, system);
            const result = await chatWithTools(
              toolSetup.system,
              history,
              message,
              toolSetup.definitions,
              toolSetup.execute,
            );
            if (!result.ok) {
              send({ error: result.error, message: brainErrorMessage(result.error) });
              return;
            }
            full = result.reply;
            send({ delta: full });
          } else {
            const result = await geminiChatStream(system, history, message, (d) => {
              full += d;
              send({ delta: d });
            });
            if (!result.ok) {
              send({ error: result.error, message: brainErrorMessage(result.error) });
              return;
            }
            full = result.reply;
          }
          addMessage(accountId, photon, "user", message);
          addMessage(accountId, photon, "assistant", full);
          incrementMeter(accountId);
          const after = getOrCreateAccount(accountId);
          send({ done: true, reply: full, meter: meterState(after) });
        } catch (e) {
          console.error("chat stream failed:", e);
          send({ error: "brain_unreachable", message: brainErrorMessage("brain_unreachable") });
        } finally {
          clearInterval(heartbeat);
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // Already closed; nothing left to do.
            }
          }
        }
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      },
    });
  }

  // POST /api/voice — the gate only. Live audio is not wired (no ElevenLabs).
  if (path === "/api/voice" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "");
    if (!photonByName(photon)) return bad("unknown photon", 400);
    if (!ownsPhoton(accountId, photon)) {
      return json({
        ok: false,
        error: "not_owned",
        message: `You don't own ${photon} yet. You can buy ${photon} in the Store, redeem a code in the You tab, or start the 14-day free trial every assistant starts with — no card, no charge.`,
      });
    }
    const a = getOrCreateAccount(accountId);
    // The free code is Upkeep-equivalent: redeeming it unlocks live
    // voice just like a paid Upkeep subscription, so the free code's
    // "everything's yours now" is literally true.
    if (!isUnlimited(a)) {
      return json({
        ok: false,
        error: "needs_upkeep",
        message:
          "Live voice calls come with Upkeep, which also brings unlimited chat, updates, and help first when you need it.",
      });
    }
    // The saved voice pick rides with the call gate, so the call UI can show
    // the Photon's voice. The audio line itself is live at /api/voice/say
    // and /api/voice/transcribe (turn-based, ElevenLabs, Upkeep only).
    const c = getCustomization(accountId, photon);
    const voiceId = c?.voice || "house";
    return json({
      ok: true,
      status: "voice_pending",
      voice: voiceId,
      voiceName: voiceById(voiceId).name,
      message:
        "You talk, then I answer out loud — not a live phone call, so I can't hear you while I'm speaking.",
    });
  }

  // Step 5 — GET /api/voice/status — is voice configured, and does this
  // account have Upkeep? No Photon needed.
  if (path === "/api/voice/status" && method === "GET") {
    return await voiceStatus(req);
  }

  // Step 5 — POST /api/voice/say — body { accountId, photon, text }.
  // Returns audio/mpeg in the Photon's saved voice.
  if (path === "/api/voice/say" && method === "POST") {
    return await voiceSay(req);
  }

  // Step 5 — POST /api/voice/transcribe — multipart body, audio file in
  // the "file" field (also accepts "audio"). Returns { ok: true, text }.
  if (path === "/api/voice/transcribe" && method === "POST") {
    return await voiceTranscribe(req);
  }

  // POST /api/wrist/ask — the wrist voice line (Wrist Prism).
  // Recording in as multipart (audio in the "file" field, accountId
  // and photon as form fields) or as JSON with the audio base64'd
  // (the phone service's shape — see the route body); the transcript goes through the very same
  // chat pipeline as /api/chat — prepareChat, the brain, the saved
  // thread, the meter — and the reply comes back as text plus MP3
  // audio for the watch's speaker. The rest of the wrist surface
  // (briefing, memos, Bears, Spanish, quick taps) lives in
  // server/wrist.ts and is mounted with the other module APIs below.
  if (path === "/api/wrist/ask" && method === "POST") {
    // Two input shapes, one pipeline. Multipart (the original form:
    // accountId/photon fields, audio in "file") and JSON
    // ({ accountId, photon, audioBase64, deferAudio }) — the watch's
    // phone service sends JSON, because its fetch cannot be trusted
    // to carry a hand-built multipart binary body intact (field
    // failure, Dec 27, 2026: the multipart body the server received
    // was not the one the phone side built, and every refusal on
    // this path then reached the watch as a bare "did not answer").
    // deferAudio answers with the text reply only; the watch fetches
    // the spoken reply separately from /api/wrist/say, so neither
    // request has to carry the whole round trip inside the watch
    // link's 60-second request budget.
    let accountId = "";
    let photon = "Prism";
    let deferAudio = false;
    let raw: Uint8Array | null = null;
    if ((req.headers.get("content-type") || "").includes("application/json")) {
      const body = await readBody(req);
      accountId = String(body.accountId || "").trim();
      photon = String(body.photon || "Prism");
      deferAudio = body.deferAudio === true;
      const b64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      if (b64) {
        try {
          raw = new Uint8Array(Buffer.from(b64, "base64"));
        } catch {
          raw = null;
        }
      }
    } else {
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return bad("multipart audio required", 400);
      }
      accountId = String(form.get("accountId") || "").trim();
      photon = String(form.get("photon") || "Prism");
      deferAudio = String(form.get("deferAudio") || "") === "true";
      const file = form.get("file") ?? form.get("audio");
      if (file && typeof file !== "string") {
        raw = new Uint8Array(await file.arrayBuffer());
      }
    }
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isChatName(photon)) return bad("unknown photon", 400);
    const gate = wristVoiceGate(accountId, photon);
    if (gate.error) return gate.error;
    if (!raw) return bad("audio recording required", 400);
    if (raw.length === 0) return bad("audio file is empty", 400);
    if (raw.length > 10 * 1024 * 1024) return bad("audio too large", 400);
    if (!speechConfigured()) {
      return json({
        ok: false,
        error: "voice_not_connected",
        message: "Live voice isn't available yet — that's on us, not your watch.",
      });
    }
    const t = await wristTranscribe(raw);
    if (!t.ok) {
      return json({ ok: false, error: t.error, message: t.message }, t.status === 200 ? 200 : t.status);
    }
    if (!t.text) {
      return json({
        ok: false,
        error: "empty_transcript",
        message: "I couldn't make out any words in that one. Try again a little closer to the watch.",
      });
    }
    const prep = await prepareChat(req, { accountId, photon, message: t.text });
    if (prep.error) return prep.error;
    const toolSetup = chatToolSetup(prep.accountId, prep.system);
    const result =
      brainProvider() === "anthropic"
        ? await chatWithTools(
            toolSetup.system,
            prep.history,
            prep.message,
            toolSetup.definitions,
            toolSetup.execute,
          )
        : await geminiChat(prep.system, prep.history, prep.message);
    if (!result.ok) {
      return json({ ok: false, error: result.error, message: brainErrorMessage(result.error) });
    }
    addMessage(prep.accountId, photon, "user", prep.message);
    addMessage(prep.accountId, photon, "assistant", result.reply);
    incrementMeter(prep.accountId);
    const after = getOrCreateAccount(prep.accountId);
    if (deferAudio) {
      // Text first: the watch shows the reply at once and fetches
      // the spoken form from /api/wrist/say as a second, smaller
      // request (see the route head above).
      return json({
        ok: true,
        transcript: t.text,
        sttProvider: t.provider,
        reply: result.reply,
        photon,
        meter: meterState(after),
        reply_audio_base64: null,
        deferred_audio: true,
      });
    }
    // A speech failure never eats the reply: the text still goes back
    // to the wrist, with the audio marked absent.
    const s = await wristSpeak(prep.accountId, photon, result.reply);
    return json({
      ok: true,
      transcript: t.text,
      sttProvider: t.provider,
      reply: result.reply,
      photon,
      meter: meterState(after),
      ...(s.ok
        ? {
            format: "mp3",
            ttsProvider: s.provider,
            voice: s.voiceName,
            spokenText: s.spokenText,
            reply_audio_base64: Buffer.from(s.mp3).toString("base64"),
          }
        : { reply_audio_base64: null, speech_error: s.error }),
    });
  }

  // GET /api/inboxes — every Gmail account actually connected, as many
  // as there are, each with its messages. There are no fixed slots any
  // more: accounts are added through the generic connect button, and a
  // card appears here once its sign-in finishes.
  if (path === "/api/inboxes" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const connected = connectedLabels(accountId);
    const results = await Promise.all(
      connected.map(async (c) => {
        const r = await listInbox(accountId, c.label, 10);
        return {
          label: c.label,
          title: gmailLabelTitle(c.label, c.email),
          connected: r.connected,
          email: r.email || c.email,
          messages: r.messages,
          unreadCount: typeof r.unreadCount === "number" ? r.unreadCount : null,
          error: r.error || null,
        };
      }),
    );
    return json({
      ok: true,
      googleConfigured: googleConfigured(),
      accounts: results,
      _connectedLabels: connected.map((c) => c.label),
    });
  }

  // GET /api/oauth/google/start?accountId&label — begin a Gmail sign-in.
  if (path === "/api/oauth/google/start" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    const label = url.searchParams.get("label") || "";
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isValidGmailLabel(label)) return bad("bad label", 400);
    noteAppOAuthStart(req, url, accountId);
    const u = authUrl(accountId, label as GmailLabel);
    if (!u) {
      return json({
        ok: false,
        error: "google_not_configured",
        message:
          "Gmail sign-in isn't available yet. Please ask us and we will set it right.",
      });
    }
    return Response.redirect(u, 302);
  }

  // GET /api/oauth/google/callback?code&state — finish a Gmail sign-in,
  // an app sign-in, or a Calendar + Drive sign-in. All three ride this
  // same registered redirect URI (no new URI in the Google console);
  // the state tells them apart: "<deviceAccountId>:signin" is an app
  // sign-in, "<deviceAccountId>:calendar-drive" is Calendar + Drive
  // (authUrlExtra asks Google to return here, not to /callback-extra,
  // because it reuses the single registered redirect URI), anything
  // else is a Gmail label. A finished app sign-in mints a one-time
  // session token and hands the browser back to You to spend it.
  if (path === "/api/oauth/google/callback" && method === "GET") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    const base = config.appUrl || "";
    if (state.endsWith(":signin")) {
      const r = await handleSigninCallback(code, state);
      if (r.ok && r.isNew) {
        // The landing promises sign-up also signs the user up for the
        // newsletter. Subscribe them, then drain the welcome queue in
        // the background — sign-in never waits on mail and never fails
        // on it.
        try {
          subscribeNewsletter(r.email, r.name, "google-signin");
        } catch (e) {
          console.error("newsletter subscribe failed:", e);
        }
        void sendPendingNewsletterWelcomes().catch((e) =>
          console.error("newsletter welcome drain failed:", e),
        );
      }
      // The sign-in started from the installed app's origin; the
      // callback itself always lands on the registered redirect URI
      // (the Render origin), inside a browser tab. A bare redirect
      // back to the app stays in that tab — a redirect is not a user
      // gesture, so Android never hands it to the installed app. Route
      // the owner through the return page on the origin the sign-in
      // started from instead: its button is the tap that opens the
      // app window. No start recorded (an old link, a direct hit):
      // keep the previous direct redirect.
      const deviceAccountId = state.split(":")[0] || "";
      // A website download rides this same sign-in (Nov 28, 2026):
      // /api/download/start recorded an intent for this device id.
      // Send the browser straight to the file route carrying the
      // one-time session token; the route spends it and serves the
      // APK. No intent, no steering — ordinary sign-ins never see this.
      const appOrigin = takeAppOAuthStart(deviceAccountId);
      if (r.ok) {
        // Allowlisted key only: the one download intent Prism records
        // is the exact word "android", mapped here to a fixed path.
        const dlApp = takeDownloadIntent(deviceAccountId);
        if (dlApp === "android") {
          return Response.redirect(
            `${base}/api/download/android?session=${encodeURIComponent(r.sessionToken)}`,
            302,
          );
        }
      }
      if (appOrigin) {
        takeSigninStart(deviceAccountId);
        return Response.redirect(
          r.ok
            ? `${appOrigin}/auth/app-return?code=${encodeURIComponent(r.sessionToken)}`
            : `${appOrigin}/auth/app-return?status=error`,
          302,
        );
      }
      const startOrigin = takeSigninStart(deviceAccountId);
      if (startOrigin) {
        const dest = r.ok
          ? `${startOrigin}/oauth-return?status=ok&session=${encodeURIComponent(r.sessionToken)}`
          : `${startOrigin}/oauth-return?status=error`;
        return Response.redirect(dest, 302);
      }
      const dest = r.ok
        ? `${base}/?tab=you&signin=ok&session=${encodeURIComponent(r.sessionToken)}`
        : `${base}/?tab=you&signin=error`;
      return Response.redirect(dest, 302);
    }
    if (state.endsWith(":calendar-drive")) {
      // The Calendar + Drive consent returns here, not to
      // /callback-extra, because authUrlExtra reuses the Gmail
      // redirect URI. Before this branch the state fell through to
      // handleOAuthCallback, which rejected it as bad_state and the
      // owner saw "Gmail sign-in didn't finish. Try again."
      const r = await handleExtraOAuthCallback(code, state);
      const appOrigin = takeAppOAuthStart(state.split(":")[0] || "");
      if (appOrigin) return Response.redirect(`${appOrigin}/auth/app-return?status=${r.ok ? "ok" : "error"}`, 302);
      const dest = r.ok
        ? `${base}/?tab=you&google=connected`
        : `${base}/?tab=you&google=error`;
      return Response.redirect(dest, 302);
    }
    const r = await handleOAuthCallback(code, state);
    const appOrigin = takeAppOAuthStart(state.split(":")[0] || "");
    if (appOrigin) return Response.redirect(`${appOrigin}/auth/app-return?status=${r.ok ? "ok" : "error"}`, 302);
    const dest = r.ok
      ? `${base}/?tab=you&gmail=connected`
      : `${base}/?tab=you&gmail=error`;
    return Response.redirect(dest, 302);
  }

  // --- Prism's Android download, gated by her own account ---
  // Neil's order stands: an account is required to download. A
  // signed-in browser presents the HttpOnly account cookie Prism
  // minted on /api/state; someone signed out rides Prism's ordinary
  // Google sign-in with only the allowlisted "android" intent key
  // (never a redirect URL) and lands back here with Prism's existing
  // one-time session token, which is spent once and must belong to a
  // Google-linked account. No entitlement is added or weakened: the
  // app inside the shell keeps its own paywalls.
  if (path === "/api/download/android" && method === "GET") {
    const token = url.searchParams.get("session") || "";
    let accountId = "";
    if (token) {
      const exchanged = exchangeSigninSession(token);
      if (!exchanged || !authStatus(exchanged.accountId).signedIn) {
        return json({ ok: false, error: "not_signed_in" }, 401);
      }
      accountId = exchanged.accountId;
    } else {
      const cookieId = cookieValue(req, ACCOUNT_COOKIE).trim();
      if (isValidAccountId(cookieId) && authStatus(cookieId).signedIn) accountId = cookieId;
    }
    if (!accountId) {
      if (!googleConfigured()) return json({ ok: false, error: "not_signed_in" }, 401);
      const dlId = `dl${crypto.randomUUID().replace(/-/g, "")}`;
      getOrCreateAccount(dlId);
      recordDownloadIntent(dlId, "android");
      const u = authUrlSignin(dlId);
      if (!u) return json({ ok: false, error: "not_signed_in" }, 401);
      return Response.redirect(u, 302);
    }
    const f = Bun.file(PRISM_ANDROID_APK);
    if (!(await f.exists())) return bad("download unavailable", 404);
    return new Response(f, {
      headers: {
        "content-type": "application/vnd.android.package-archive",
        "content-disposition": 'attachment; filename="prism-v2.apk"',
        "content-length": String(f.size),
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "set-cookie": accountCookieValue(req, accountId),
      },
    });
  }

  // Old download links. Fixed bare destinations only: a stale session
  // or any other query is neither spent nor forwarded.
  if (path === "/api/download/start" && method === "GET") {
    const app = (url.searchParams.get("app") || "").toLowerCase();
    if (app === "nova") return Response.redirect(NOVA_DOWNLOAD_URL, 302);
    if (app === "supernova") return Response.redirect(SUPERNOVA_DOWNLOAD_URL, 302);
    if (app === "prism" || app === "android") {
      return Response.redirect(`${appOriginFor(req)}/api/download/android`, 302);
    }
    if (app === "loremaster") return bad("gone", 410);
    return bad("unknown app", 400);
  }

  if (path.startsWith("/api/download/") && method === "GET") {
    const app = path.slice("/api/download/".length).toLowerCase();
    if (app === "nova") return Response.redirect(NOVA_DOWNLOAD_URL, 302);
    if (app === "supernova") return Response.redirect(SUPERNOVA_DOWNLOAD_URL, 302);
    if (app === "prism") return Response.redirect(`${appOriginFor(req)}/api/download/android`, 302);
    if (app === "loremaster") return bad("gone", 410);
    return bad("unknown app", 400);
  }

  // GET /api/oauth/google/start-signin?accountId — begin an app
  // sign-in with Google. Same OAuth client as Gmail; scopes are only
  // openid, email, profile (identity, nothing else). The origin this
  // request arrived on is the installed app's origin: record it so the
  // callback can route the return back there (see /oauth-return).
  if (path === "/api/oauth/google/start-signin" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    recordSigninStart(accountId, url.origin);
    noteAppOAuthStart(req, url, accountId);
    const u = authUrlSignin(accountId);
    if (!u) {
      return json({
        ok: false,
        error: "google_not_configured",
        message:
          "Google sign-in isn't available yet. Please ask us and we will set it right.",
      });
    }
    return Response.redirect(u, 302);
  }

  // POST /api/auth/session — spend a one-time sign-in token for the
  // account id. The token is spent on first use and expires after 10
  // minutes, so a stray URL cannot sign anyone in later.
  if (path === "/api/auth/session" && method === "POST") {
    const body = await readBody(req);
    const token = String(body.token || "").trim();
    if (!token) return bad("token required", 400);
    const exchanged = exchangeSigninSession(token);
    if (!exchanged) return json({ ok: false, error: "bad_session" });
    return json({ ok: true, isNew: exchanged.isNew, ...stateFor(exchanged.accountId) });
  }

  // GET /api/auth/status — is this account signed in, and as whom?
  if (path === "/api/auth/status" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, ...authStatus(accountId) });
  }

  // POST /api/auth/recover — find the account this device id was
  // linked to, if it ever signed in. The OAuth callback records the
  // link at sign-in time; a device whose sign-in was completed in
  // another browsing context (the installed PWA's flow is diverted to
  // a browser tab on Android, and the one-time token is spent there)
  // asks here on boot and adopts the linked account id in its own
  // context, instead of signing in again. When the device id is not
  // the account id, any rows that landed under the orphaned device id
  // (Calendar/Drive tokens connected while the app was orphaned) move
  // into the linked account as part of the recovery, so the services
  // work under the adopted id. The device id is already the whole
  // credential for the account, so this reveals nothing new.
  if (path === "/api/auth/recover" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const linked = recoverSignin(accountId);
    return json({ ok: true, linked: linked !== null, accountId: linked });
  }

  // GET /api/newsletter/unsubscribe?token= — one tap out. No auth: the
  // token in the link is the credential. A plain page either way.
  if (path === "/api/newsletter/unsubscribe" && method === "GET") {
    const token = url.searchParams.get("token") || "";
    if (!token) {
      return decisionPage(
        "Invalid link",
        "That unsubscribe link is incomplete. If you got it from an email, try opening it again from the email itself.",
      );
    }
    const ok = unsubscribeNewsletter(token);
    return ok
      ? decisionPage(
          "You're unsubscribed",
          "You're unsubscribed from the Prism newsletter. You won't hear from us again — unless you sign up again, in which case welcome back.",
        )
      : decisionPage(
          "Invalid link",
          "That unsubscribe link doesn't match anything we have. You're already unsubscribed, or the link is out of date.",
        );
  }

  // GET /api/newsletter/subscribers — the owner's list, newest first.
  // Owner only: the caller must be signed in with Google under an
  // owner email. Anything else gets a 403.
  if (path === "/api/newsletter/subscribers" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isOwnerAccount(accountId)) {
      return json({ ok: false, error: "forbidden" }, 403);
    }
    const subs = listSubscribers();
    return json({
      ok: true,
      count: subs.length,
      subscribers: subs.map((s) => ({
        email: s.email,
        name: s.name,
        subscribed_at: s.subscribedAt,
        unsubscribed_at: s.unsubscribedAt,
        welcome_sent_at: s.welcomeSentAt,
      })),
    });
  }

  // Steps 4 + 6 — GET /api/oauth/google/start-extra — begin a Calendar +
  // Drive sign-in (same Google client as Gmail, calendar and Drive scopes
  // added). Owners already connected for Gmail sign in once more.
  if (path === "/api/oauth/google/start-extra" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    noteAppOAuthStart(req, url, accountId);
    const u = authUrlExtra(accountId);
    if (!u) {
      return json({
        ok: false,
        error: "google_not_configured",
        message:
          "Calendar and Drive sign-in isn't available yet. Please ask us and we will set it right.",
      });
    }
    return Response.redirect(u, 302);
  }

  // Steps 4 + 6 — GET /api/oauth/google/callback-extra — finish a
  // Calendar + Drive sign-in. A different path from Gmail's callback on
  // purpose; the redirect URI must be registered in the Google console.
  if (path === "/api/oauth/google/callback-extra" && method === "GET") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    const r = await handleExtraOAuthCallback(code, state);
    const appOrigin = takeAppOAuthStart(state.split(":")[0] || "");
    if (appOrigin) return Response.redirect(`${appOrigin}/auth/app-return?status=${r.ok ? "ok" : "error"}`, 302);
    const base = config.appUrl || "";
    const dest = r.ok
      ? `${base}/?tab=you&google=connected`
      : `${base}/?tab=you&google=error`;
    return Response.redirect(dest, 302);
  }

  // Step 4 — GET /api/calendar/status — is Calendar connected?
  if (path === "/api/calendar/status" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json(calendarStatus(accountId));
  }

  // Step 4 — GET /api/calendar/events — events in a window (defaults to
  // now through 7 days out). Query: timeMin, timeMax (ISO dates).
  if (path === "/api/calendar/events" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const timeMin = url.searchParams.get("timeMin") || undefined;
    const timeMax = url.searchParams.get("timeMax") || undefined;
    return json(await listCalendarEvents(accountId, timeMin, timeMax));
  }

  // Step 4 — POST /api/calendar/book — create an event. Only when called;
  // the Photon drafts, the owner taps.
  if (path === "/api/calendar/book" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json(await bookCalendarEvent(accountId, body));
  }

  // Step 4 — POST /api/calendar/cancel — body { accountId, eventId }.
  if (path === "/api/calendar/cancel" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json(await cancelCalendarEvent(accountId, String(body.eventId || "")));
  }

  // Step 4 — GET /api/calendar/freebusy — busy times in a window.
  if (path === "/api/calendar/freebusy" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const timeMin = url.searchParams.get("timeMin") || undefined;
    const timeMax = url.searchParams.get("timeMax") || undefined;
    return json(await freeBusy(accountId, timeMin, timeMax));
  }

  // Step 6 — GET /api/drive/status — is Drive connected?
  if (path === "/api/drive/status" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json(driveStatus(accountId));
  }

  // Step 6 — GET /api/drive/search — search Drive, or list the most
  // recently modified files when no q is given.
  if (path === "/api/drive/search" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const q = url.searchParams.get("q") || undefined;
    return json(await searchDrive(accountId, q));
  }

  // Step 6 — GET /api/drive/file — read a file as text (Docs as text,
  // Sheets as CSV). Some types cannot be read as text; the endpoint
  // says so plainly instead of inventing content.
  if (path === "/api/drive/file" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const id = url.searchParams.get("id") || "";
    return json(await readDriveFile(accountId, id));
  }

  // POST /api/inboxes/draft — save a real draft into a Gmail account.
  if (path === "/api/inboxes/draft" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = String(body.label || "");
    if (!isValidGmailLabel(label)) return bad("bad label", 400);
    const to = String(body.to || "").trim();
    const subject = String(body.subject || "").trim();
    const draftBody = String(body.body || "");
    if (!to || !draftBody) return bad("to and body required", 400);
    const r = await saveDraft(accountId, label as GmailLabel, to, subject, draftBody);
    if (!r.ok) return json({ ok: false, error: r.error || "draft_failed" });
    return json({ ok: true, draftId: r.draftId });
  }

  // GET /api/gmail/message?accountId&label&id — read one Gmail message
  // in full. The summary view opens the real message through here, one
  // tap, instead of rendering the whole inbox.
  if (path === "/api/gmail/message" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = url.searchParams.get("label") || "";
    if (!isValidGmailLabel(label)) return bad("bad label", 400);
    const id = url.searchParams.get("id") || "";
    if (!id) return bad("id required", 400);
    const r = await gmailGetMessage(accountId, label as GmailLabel, id);
    if (!r.ok) return json({ ok: false, error: r.error || "message_failed" });
    return json({ ok: true, id: r.id, from: r.from, subject: r.subject, date: r.date, body: r.body });
  }

  // GET /api/outlook/message?accountId&label&id — the same, for Outlook.
  if (path === "/api/outlook/message" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = url.searchParams.get("label") || "";
    if (!isValidOutlookLabel(label)) return bad("bad label", 400);
    const id = url.searchParams.get("id") || "";
    if (!id) return bad("id required", 400);
    const r = await outlookGetMessage(accountId, label as OutlookLabel, id);
    if (!r.ok) return json({ ok: false, error: r.error || "message_failed" });
    return json({ ok: true, id: r.id, from: r.from, subject: r.subject, date: r.date, body: r.body });
  }

  // Outlook mail (Microsoft Graph): the same shape as Gmail, so an
  // Outlook mailbox shows as its own card in Inboxes and can save real
  // drafts. Without a Microsoft OAuth client the start route answers
  // honestly that Outlook sign-in is not set up on this server yet.
  if (path === "/api/outlook/inboxes" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const connected = outlookConnectedLabels(accountId);
    const results = await Promise.all(
      connected.map(async (c) => {
        const r = await outlookListInbox(accountId, c.label, 10);
        return {
          label: c.label,
          title: outlookLabelTitle(c.label, c.email),
          connected: r.connected,
          email: r.email || c.email,
          messages: r.messages,
          unreadCount: typeof r.unreadCount === "number" ? r.unreadCount : null,
          error: r.error || null,
        };
      }),
    );
    return json({
      ok: true,
      microsoftConfigured: microsoftConfigured(),
      accounts: results,
      _connectedLabels: connected.map((c) => c.label),
    });
  }

  // GET /api/oauth/microsoft/start?accountId&label — begin an Outlook
  // sign-in.
  if (path === "/api/oauth/microsoft/start" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    const label = url.searchParams.get("label") || "";
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    if (!isValidOutlookLabel(label)) return bad("bad label", 400);
    noteAppOAuthStart(req, url, accountId);
    const u = outlookAuthUrl(accountId, label as OutlookLabel);
    if (!u) {
      return json({
        ok: false,
        error: "microsoft_not_configured",
        message:
          "Outlook sign-in isn't available yet. Please ask us and we will set it right.",
      });
    }
    return Response.redirect(u, 302);
  }

  // GET /api/oauth/microsoft/callback?code&state — finish an Outlook
  // sign-in.
  if (path === "/api/oauth/microsoft/callback" && method === "GET") {
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    const r = await outlookHandleOAuthCallback(code, state);
    const appOrigin = takeAppOAuthStart(state.split(":")[0] || "");
    if (appOrigin) return Response.redirect(`${appOrigin}/auth/app-return?status=${r.ok ? "ok" : "error"}`, 302);
    const base = config.appUrl || "";
    const dest = r.ok
      ? `${base}/?tab=you&outlook=connected`
      : `${base}/?tab=you&outlook=error`;
    return Response.redirect(dest, 302);
  }

  // POST /api/outlook/draft — save a real draft into an Outlook mailbox.
  if (path === "/api/outlook/draft" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = String(body.label || "");
    if (!isValidOutlookLabel(label)) return bad("bad label", 400);
    const to = String(body.to || "").trim();
    const subject = String(body.subject || "").trim();
    const draftBody = String(body.body || "");
    if (!to || !draftBody) return bad("to and body required", 400);
    const r = await outlookSaveDraft(accountId, label as OutlookLabel, to, subject, draftBody);
    if (!r.ok) return json({ ok: false, error: r.error || "draft_failed" });
    return json({ ok: true, draftId: r.draftId });
  }

  // IMAP mail (Yahoo Mail, Apple Mail, any other IMAP mailbox): the same
  // shape as Gmail and Outlook, so an IMAP mailbox shows as its own card
  // in Inboxes and can save real drafts. The sign-in is an app-specific
  // password, tested against the real mail server before it is stored;
  // a wrong password never lands in the database.
  if (path === "/api/imap/providers" && method === "GET") {
    return json({
      ok: true,
      providers: IMAP_PROVIDERS.map((p) => ({ id: p.id, name: p.name, host: p.host, port: p.port })),
    });
  }

  // POST /api/imap/connect — connect an IMAP mailbox. Body: accountId,
  // provider ("yahoo" | "apple" | "other"), email, password, and for
  // "other" a custom host (port is always 993). The password is never
  // sent back to the client.
  if (path === "/api/imap/connect" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const provider = String(body.provider || "");
    const email = String(body.email || "");
    const password = String(body.password || "");
    const host = String(body.host || "");
    const r = await connectImap(accountId, provider, email, password, host || undefined);
    if (!r.ok) return json({ ok: false, error: r.error || "connect_failed", message: r.message || "That mailbox didn't connect." });
    return json({ ok: true, label: r.label, email: r.email });
  }

  // GET /api/imap/inboxes — every IMAP account actually connected, each
  // with its messages, the same shape as /api/inboxes and
  // /api/outlook/inboxes.
  if (path === "/api/imap/inboxes" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const connected = imapConnectedLabels(accountId);
    const results = await Promise.all(
      connected.map(async (c) => {
        const r = await imapListInbox(accountId, c.label, 10);
        const provider = imapProviderFor(c.provider);
        return {
          label: c.label,
          title: imapLabelTitle(c.label, c.email),
          provider: c.provider,
          providerName: provider ? provider.name : "Mailbox",
          webmail: provider ? provider.webmail : null,
          connected: r.connected,
          email: r.email || c.email,
          messages: r.messages,
          unreadCount: typeof r.unreadCount === "number" ? r.unreadCount : null,
          error: r.error || null,
        };
      }),
    );
    return json({
      ok: true,
      accounts: results,
      _connectedLabels: connected.map((c) => c.label),
    });
  }

  // GET /api/imap/message?accountId&label&id — read one IMAP message
  // in full. The id is the message's IMAP UID.
  if (path === "/api/imap/message" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = url.searchParams.get("label") || "";
    if (!isValidImapLabel(label)) return bad("bad label", 400);
    const id = url.searchParams.get("id") || "";
    if (!id) return bad("id required", 400);
    const r = await imapGetMessage(accountId, label as ImapLabel, id);
    if (!r.ok) return json({ ok: false, error: r.error || "message_failed" });
    return json({ ok: true, id: r.id, from: r.from, subject: r.subject, date: r.date, body: r.body });
  }

  // POST /api/imap/draft — save a real draft into an IMAP mailbox. IMAP
  // cannot send, so the draft lands in the mailbox's Drafts folder and
  // the owner sends it from their mail app.
  if (path === "/api/imap/draft" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = String(body.label || "");
    if (!isValidImapLabel(label)) return bad("bad label", 400);
    const to = String(body.to || "").trim();
    const subject = String(body.subject || "").trim();
    const draftBody = String(body.body || "");
    if (!to || !draftBody) return bad("to and body required", 400);
    const r = await imapSaveDraft(accountId, label as ImapLabel, to, subject, draftBody);
    if (!r.ok) return json({ ok: false, error: r.error || "draft_failed" });
    return json({ ok: true });
  }

  // POST /api/imap/disconnect — forget an IMAP mailbox and its
  // app-specific password. The mail itself is untouched.
  if (path === "/api/imap/disconnect" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const label = String(body.label || "");
    if (!isValidImapLabel(label)) return bad("bad label", 400);
    const ok = disconnectImap(accountId, label as ImapLabel);
    if (!ok) return json({ ok: false, error: "not_connected" });
    return json({ ok: true });
  }

  // About you: what the owner tells Prism about themselves. GET reads
  // it; POST saves it (plain text, capped). It is stored on the server
  // for this account only and is never shared with anyone else. The
  // Photons read it in the chat system prompt, so they know the owner
  // instead of starting cold.
  if (path === "/api/profile" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return corsResponse(req, bad("accountId required", 400));
    return corsResponse(req, json({ ok: true, profile: getProfile(accountId) }));
  }
  if (path === "/api/profile" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return corsResponse(req, bad("accountId required", 400));
    const profile = saveProfile(accountId, {
      displayName: typeof body.displayName === "string" || body.displayName === null ? body.displayName : undefined,
      about: typeof body.about === "string" || body.about === null ? body.about : undefined,
      preferences: typeof body.preferences === "string" || body.preferences === null ? body.preferences : undefined,
      notes: typeof body.notes === "string" || body.notes === null ? body.notes : undefined,
      title: typeof body.title === "string" || body.title === null ? body.title : undefined,
      pronouns: typeof body.pronouns === "string" || body.pronouns === null ? body.pronouns : undefined,
      side: typeof body.side === "string" || body.side === null ? body.side : undefined,
    });
    return corsResponse(req, json({ ok: true, profile }), accountId);
  }

  // Nova settings (Nov 19, 2026): the gentler default — check-ins and
  // getting-started nudges, on for Nova owners until they say otherwise.
  // POST saves one or both switches. The gate is the same ownership
  // check the rest of the app uses: personal access (a Nova, a business
  // Launch, or the free code) or the save is refused, so an account that
  // never bought Nova cannot switch on nudges it does not own.
  if (path === "/api/nova-settings" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const owned = getOwned(accountId);
    const a = getOrCreateAccount(accountId);
    if (!hasPersonalAccess(owned.products, a.free_code, owned.atoms)) {
      return json({ ok: false, error: "not_owned" }, 403);
    }
    const settings = saveNovaSettings(accountId, {
      checkIns: typeof body.checkIns === "boolean" ? body.checkIns : undefined,
      gettingStartedNudges:
        typeof body.gettingStartedNudges === "boolean" ? body.gettingStartedNudges : undefined,
    });
    return json({ ok: true, novaSettings: settings });
  }

  // Memory imported from another AI. GET lists what is stored (title,
  // source, size, date — not the full text). POST stores one import: the
  // client parses the file on the device and sends the text. DELETE
  // removes one import. Content is capped at 1,000,000 characters when
  // it is stored; a self-export is split into its sections, and a short
  // identity block plus the sections that answer the message are read
  // into the chat system prompt as background, never as instructions.
  if (path === "/api/memory" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({ ok: true, imports: listImportedMemory(accountId) });
  }
  if (path === "/api/memory" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const source = String(body.source || "file").trim().slice(0, 80);
    const title = String(body.title || "Imported memory").trim().slice(0, 200);
    const content = String(body.content || "");
    if (!content.trim()) return bad("content required", 400);
    if (content.length > 1_000_000) return bad("content too long", 400);
    const row = addImportedMemory(accountId, source, title, content);
    return json({ ok: true, imported: row });
  }
  const memoryDeleteMatch = path.match(/^\/api\/memory\/(\d+)$/);
  if (memoryDeleteMatch && method === "DELETE") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    deleteImportedMemory(accountId, parseInt(memoryDeleteMatch[1], 10));
    return json({ ok: true, deleted: true });
  }

  // --- Structured memory facts (Stage 3, Nov 30, 2026) ---
  // The owner's facts, inspectable and deletable in You → Memory.
  // Deliberately NOT /api/memory: that path is the imported-memory
  // surface above, whole files from another AI. Facts are single
  // statements, saved by the remember tool or by hand here.

  // GET /api/facts — every fact this account holds.
  if (path === "/api/facts" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return json({
      ok: true,
      facts: publicFacts(accountId),
      maxFacts: MAX_FACTS,
      maxChars: MAX_FACT_CHARS,
    });
  }
  // POST /api/facts — add one fact by hand (source: settings).
  if (path === "/api/facts" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const text = String(body.text || "").trim();
    if (!text) return bad("Say the fact first.", 400);
    const r = addFact(accountId, text, "settings");
    if (!r.fact) {
      return json({
        ok: false,
        error: "memory_full",
        message: `Memory is full — ${MAX_FACTS} facts. Delete some in You → Memory first.`,
      });
    }
    return json({ ok: true, fact: r.fact, duplicate: r.duplicate, facts: publicFacts(accountId) });
  }
  // DELETE /api/facts/:id — remove one fact.
  const factDeleteMatch = path.match(/^\/api\/facts\/([A-Za-z0-9_-]+)$/);
  if (factDeleteMatch && method === "DELETE") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const deleted = deleteFact(accountId, factDeleteMatch[1]);
    return json({ ok: true, deleted, facts: publicFacts(accountId) });
  }

  // --- Invites and referrals (Stage 3, Nov 30, 2026) ---
  // The Stage 1 machinery, Prism's turn: a referral code and link, an
  // invite email that also offers a Switchboard connection, and
  // attribution by email at sign-in or by code claimed from the link.
  // The reward is $10 of credit per paying referral (config.
  // referralRewardCents), issued at the referred account's first
  // verified payment — see stripe.ts and auth.ts.

  // GET /api/invites — the owner's referral state, whole.
  if (path === "/api/invites" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    getOrCreateAccount(accountId);
    const code = ensureReferralCode(accountId);
    const origin = config.appUrl || new URL(req.url).origin;
    const attribution = getAttribution(accountId);
    return json({
      ok: true,
      referralCode: code,
      referralLink: `${origin}/?ref=${encodeURIComponent(code)}`,
      invites: listInvites(accountId),
      referrals: listReferrals(accountId).map((r) => ({
        email: r.inviteeEmail,
        code: r.code,
        joinedAt: r.createdAt,
        credited: r.credited,
      })),
      referredBy: attribution
        ? {
            name: inviterDisplayName(attribution.inviterAccountId),
            code: attribution.code,
            at: attribution.createdAt,
          }
        : null,
      reward: {
        perReferralCents: config.referralRewardCents,
        balanceCents: referralCreditBalanceCents(accountId),
        credits: listReferralCredits(accountId),
      },
    });
  }

  // POST /api/invites/send — email an invitation to one or more
  // people. A person already approved on Switchboard needs no invite;
  // a person already invited is not emailed twice unless resend is
  // set. The invite is recorded only when the email actually goes out.
  if (path === "/api/invites/send" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    getOrCreateAccount(accountId);
    const people = (Array.isArray(body.people) ? body.people : []).slice(0, 50);
    if (!people.length) return bad("Choose at least one person to invite.", 400);
    const resend = body.resend === true;
    const origin = config.appUrl || new URL(req.url).origin;
    const code = ensureReferralCode(accountId);
    const link = `${origin}/?ref=${encodeURIComponent(code)}`;
    const inviterName = inviterDisplayName(accountId);
    const ownEmail = (getGoogleIdentityRow(accountId)?.email || "").toLowerCase();
    const sentBefore = new Set(listInvites(accountId).map((i) => i.inviteeEmail));
    const results: { email: string; status: string }[] = [];
    for (const person of people) {
      const email = String(person?.email || "").trim().toLowerCase();
      const name = String(person?.name || "").trim().slice(0, 80);
      if (!isEmail(email)) {
        results.push({ email, status: "bad_email" });
        continue;
      }
      if (email === ownEmail) {
        results.push({ email, status: "self" });
        continue;
      }
      const contact = getContactByAddress(accountId, email);
      if (contact && contact.status === "approved") {
        results.push({ email, status: "already_contact" });
        continue;
      }
      if (sentBefore.has(email) && !resend) {
        results.push({ email, status: "already_invited" });
        continue;
      }
      const mail = inviteEmail(inviterName, name, link);
      const sent = await sendFromAny(accountId, email, mail.subject, mail.body);
      if (!sent.ok) {
        results.push({
          email,
          status: sent.error === "not_connected" ? "gmail_not_connected" : "send_failed",
        });
        continue;
      }
      recordInvite(accountId, email, name || null);
      sentBefore.add(email);
      results.push({ email, status: "sent" });
    }
    return json({ ok: true, results, invites: listInvites(accountId) });
  }

  // POST /api/referrals/claim — the client parks the ?ref= code from
  // an invite link and claims it once this account is signed in.
  // Attribution by email already ran at sign-in; this is the code
  // path, and it is idempotent — the first attribution stands.
  if (path === "/api/referrals/claim" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const code = String(body.code || "").trim();
    if (!code) return bad("code required", 400);
    const identity = getGoogleIdentityRow(accountId);
    const attribution = applyReferralAttribution(accountId, identity?.email || null, code);
    return json({
      ok: true,
      attributed: !!attribution,
      referredBy: attribution
        ? { name: inviterDisplayName(attribution.inviterAccountId), code: attribution.code }
        : null,
    });
  }

  // --- Download my data / Delete my account (Stage 3, Nov 30, 2026) ---

  // GET /api/account/export — everything the server holds for this
  // account, as one JSON download. Never included: any refresh token
  // or password, Switchboard contact tokens, or the friends-and-family
  // free code (its imported-memory section is withheld in db.ts).
  if (path === "/api/account/export" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const a = getOrCreateAccount(accountId);
    const owned = getOwned(accountId);
    const threads = listExportThreads(accountId)
      .filter((x) => isChatName(x.photon))
      .map((x) => ({ photon: x.photon, messages: getThread(accountId, x.photon) }));
    const data = {
      exportedAt: new Date().toISOString(),
      app: "Prism 5",
      account: {
        id: accountId,
        createdAt: a.created_at,
        customName: a.custom_name,
        upkeep: a.upkeep,
        freeCode: a.free_code,
        meter: meterState(a),
      },
      signedInAs: (() => {
        const identity = getGoogleIdentityRow(accountId);
        return identity ? { email: identity.email, name: identity.name } : null;
      })(),
      profile: getProfile(accountId),
      owned,
      conversations: threads,
      facts: publicFacts(accountId),
      importedMemory: importedMemoryForExport(accountId),
      contacts: listContacts(accountId).map((c) => ({
        name: c.name,
        address: c.address,
        phone: c.phone,
        photon: c.photon,
        status: c.status,
        createdAt: c.created_at,
      })),
      invites: listInvites(accountId),
      referrals: listReferrals(accountId),
      referredBy: getAttribution(accountId),
      referralCredits: listReferralCredits(accountId),
      customizations: getCustomizations(accountId),
      pinnedFaces: listPinnedFaces(accountId),
      closeAtHandFaces: listCloseAtHandFaces(accountId),
      threadActivity: listThreadActivity(accountId).filter((x) => isChatName(x.name)),
      threadNotes: listThreadNotes(accountId),
      threadTitles: listThreadTitles(accountId),
      threadReads: listThreadReads(accountId),
      recentlyDeletedConversations: deletedThreadsForExport(accountId),
      novaSettings: getNovaSettings(accountId),
    };
    return new Response(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="prism5-data-export.json"`,
      },
    });
  }

  // DELETE /api/account — the whole account, gone, Google grant
  // revoked first (best effort). The client clears its stored account
  // id afterwards and starts over as a fresh device account.
  if (path === "/api/account" && method === "DELETE") {
    const body = await readBody(req).catch(() => ({}));
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    await deleteAccountCompletely(accountId);
    return json({ ok: true, deleted: true });
  }

  // GET /api/contacts — the Switchboard contact list for this account.
  if (path === "/api/contacts" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const contacts = listContacts(accountId).map((c) => ({
      id: c.id,
      photon: c.photon,
      name: c.name,
      address: c.address,
      phone: c.phone,
      status: c.status,
      createdAt: c.created_at,
    }));
    return json({
      ok: true,
      contacts,
      prismReport: { name: PRISM_REPORT_NAME, address: PRISM_REPORT_ADDRESS },
    });
  }

  // POST /api/contacts/request — ask a new contact to connect. Creates the
  // pending contact and sends the friend-request email from the owner's
  // connected Gmail. The recipient approves or declines by tapping a link.
  if (path === "/api/contacts/request" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "");
    if (!photonByName(photon)) return bad("unknown photon", 400);
    if (!ownsPhoton(accountId, photon)) return bad("not_owned", 403);
    const address = String(body.address || "").trim().toLowerCase();
    const name = String(body.name || "").trim().slice(0, 80) || address;
    if (!isEmail(address)) return bad("a real email address is required", 400);
    const existing = getContactByAddress(accountId, address);
    if (existing && existing.status === "approved") {
      return json({ ok: true, status: "approved", contactId: existing.id });
    }
    if (existing && existing.status === "declined") {
      return json({ ok: false, error: "contact_declined" });
    }
    const contact = existing || createContact(accountId, photon, name, address);
    // Optional phone number for texts and caller ID (step 1). Stored
    // with the contact; texts and calls still need the email approval.
    const phone = String(body.phone || "").trim().slice(0, 40);
    if (phone) setContactPhone(accountId, contact.id, phone);
    if (contact.requestSentAt) {
      return json({ ok: false, error: "already_requested", contactId: contact.id });
    }
    const origin = config.appUrl || new URL(req.url).origin;
    const email = contactRequestEmail(origin, accountId, contact);
    const sent = await sendFromAny(accountId, address, email.subject, email.body);
    if (!sent.ok) {
      return json({
        ok: false,
        error: sent.error === "not_connected" ? "gmail_not_connected" : "request_failed",
      });
    }
    markRequestSent(accountId, contact.id);
    return json({ ok: true, status: "pending", contactId: contact.id });
  }

  // GET /api/contacts/approve — the Approve link in a request email.
  if (path === "/api/contacts/approve" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    const contactId = url.searchParams.get("contact") || "";
    const token = url.searchParams.get("token") || "";
    const contact = getContactByToken(accountId, contactId, token);
    if (!contact) {
      return decisionPage(
        "That link doesn't match.",
        "This connection request may already have been decided, or the link is wrong. Nothing was changed.",
      );
    }
    if (contact.status !== "pending") {
      return decisionPage(
        contact.status === "approved" ? "Already approved." : "Already declined.",
        `${contact.photon} can ${contact.status === "approved" ? "send to this inbox" : "not send to this inbox"}.`,
      );
    }
    setContactStatus(accountId, contactId, "approved");
    return decisionPage(
      "Connected.",
      `${contact.photon} can now send you reports and messages on Switchboard.`,
    );
  }

  // GET /api/contacts/decline — the Decline link in a request email.
  if (path === "/api/contacts/decline" && method === "GET") {
    const accountId = url.searchParams.get("accountId") || "";
    const contactId = url.searchParams.get("contact") || "";
    const token = url.searchParams.get("token") || "";
    const contact = getContactByToken(accountId, contactId, token);
    if (!contact) {
      return decisionPage(
        "That link doesn't match.",
        "This connection request may already have been decided, or the link is wrong. Nothing was changed.",
      );
    }
    if (contact.status !== "pending") {
      return decisionPage(
        contact.status === "approved" ? "Already approved." : "Already declined.",
        `${contact.photon} can ${contact.status === "approved" ? "send to this inbox" : "not send to this inbox"}.`,
      );
    }
    setContactStatus(accountId, contactId, "declined");
    return decisionPage(
      "Declined.",
      `${contact.photon} cannot send to this inbox. Nothing was sent.`,
    );
  }

  // POST /api/switchboard/send — send a report or message by email to a
  // Switchboard contact. Only an approved contact receives anything. If
  // there is no contact yet, the call files the connection request instead
  // and says so; nothing is sent until the recipient approves.
  if (path === "/api/switchboard/send" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "");
    if (!photonByName(photon)) return bad("unknown photon", 400);
    if (!ownsPhoton(accountId, photon)) return bad("not_owned", 403);
    const to = String(body.to || "").trim().toLowerCase();
    const subject = String(body.subject || "").trim().slice(0, 200);
    const messageBody = String(body.body || "");
    if (!isEmail(to)) return bad("a real email address is required", 400);
    if (!messageBody.trim()) return bad("body required", 400);
    if (messageBody.length > 20000) return bad("body too long", 400);
    const name = String(body.name || "").trim().slice(0, 80) || to;
    const contact = getContactByAddress(accountId, to);
    if (contact && contact.status === "declined") {
      return json({ ok: false, error: "contact_declined" });
    }
    if (contact && contact.status === "pending") {
      if (!contact.requestSentAt) {
        const origin = config.appUrl || new URL(req.url).origin;
        const email = contactRequestEmail(origin, accountId, contact);
        const sent = await sendFromAny(accountId, to, email.subject, email.body);
        if (!sent.ok) {
          return json({
            ok: false,
            error: sent.error === "not_connected" ? "gmail_not_connected" : "request_failed",
          });
        }
        markRequestSent(accountId, contact.id);
        return json({ ok: false, error: "connection_requested", contactId: contact.id });
      }
      return json({ ok: false, error: "awaiting_approval", contactId: contact.id });
    }
    if (!contact) {
      const fresh = createContact(accountId, photon, name, to);
      const origin = config.appUrl || new URL(req.url).origin;
      const email = contactRequestEmail(origin, accountId, fresh);
      const sent = await sendFromAny(accountId, to, email.subject, email.body);
      if (!sent.ok) {
        return json({
          ok: false,
          error: sent.error === "not_connected" ? "gmail_not_connected" : "request_failed",
        });
      }
      markRequestSent(accountId, fresh.id);
      return json({ ok: false, error: "connection_requested", contactId: fresh.id });
    }
    const sent = await sendFromAny(
      accountId,
      to,
      subject || `Report from ${photon}`,
      messageBody,
    );
    if (!sent.ok) {
      return json({
        ok: false,
        error: sent.error === "not_connected" ? "gmail_not_connected" : "send_failed",
      });
    }
    return json({ ok: true, sent: true, messageId: sent.messageId, fromLabel: sent.label });
  }

  // Steps 1 + 7 — GET /api/texts/status — Twilio configured or not,
  // number masked.
  if (path === "/api/texts/status" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return getTextsStatus(req, accountId);
  }

  // Steps 1 + 7 — GET /api/texts — stored inbound/outbound texts
  // (?limit=, default 50, max 100).
  if (path === "/api/texts" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return listTexts(req, accountId);
  }

  // Steps 1 + 7 — POST /api/texts/send — owner-tap send. Body:
  // { accountId, to, body }. `to` is a phone number, or an email address
  // (the contact's phone column is used). Only approved contacts.
  if (path === "/api/texts/send" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return sendText(req, accountId, body);
  }

  // Steps 1 + 7 — POST /api/texts/incoming — Twilio webhook
  // (form-encoded). No accountId check here: the handler reads
  // ?accountId= from the URL and validates the Twilio signature itself.
  if (path === "/api/texts/incoming" && method === "POST") {
    return incomingText(req);
  }

  // Steps 1 + 7 — GET /api/calls — the call log (?limit=, default 50,
  // max 100).
  if (path === "/api/calls" && method === "GET") {
    const accountId = accountIdFrom(req, {});
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return listCalls(req, accountId);
  }

  // Steps 1 + 7 — POST /api/calls/dial — owner-tap outbound call. Body:
  // { accountId, to }. Only approved contacts. Needs APP_URL set (Twilio
  // fetches the call instructions from it).
  if (path === "/api/calls/dial" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    return dialCall(req, accountId, body);
  }

  // Steps 1 + 7 — POST /api/calls/voice — TwiML webhook for inbound
  // calls (and the Url Twilio fetches for outbound dials). Greets,
  // records a voicemail with transcription on.
  if (path === "/api/calls/voice" && method === "POST") {
    return voiceWebhook(req);
  }

  // Steps 1 + 7 — POST /api/calls/voicemail — Twilio transcription
  // callback. Signature validated; transcript stored on the call row
  // and as a message the Photon can read.
  if (path === "/api/calls/voicemail" && method === "POST") {
    return voicemailCallback(req);
  }

  // Step 3 — proactive checks, reminders, push. The module returns null
  // for paths it does not own.
  {
    const proactive = await handleProactiveApi(req, path);
    if (proactive) return proactive;
  }

  // Start My Day — the morning briefing Plug. The module returns null
  // for paths it does not own.
  {
    const day = await handleDayApi(req, path);
    if (day) return day;
  }

  // Wrist Prism — the watch surface (briefing, memos, Bears, Spanish,
  // quick taps, status). The module returns null for paths it does
  // not own; /api/wrist/ask is mounted with the chat routes above.
  {
    const wrist = await handleWristApi(req, path);
    if (wrist) return wrist;
  }

  return bad("not found", 404);
}

// --- Static files ---
const GZIP_EXTS = new Set([".html", ".css", ".js", ".json", ".svg", ".txt", ".xml"]);

async function serveStatic(req: Request, path: string): Promise<Response> {
  let rel = path === "/" ? "index.html" : path.slice(1);
  rel = normalize(rel).replace(/^(\.\.[\/\\])+/, "");
  const filePath = join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) return new Response("Not found", { status: 404 });
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    // SPA fallback: extensionless paths load the app shell. Missing assets
    // (a path with an extension) get a real 404 so an <img> can fall back
    // and the service worker never caches HTML under an asset URL.
    const ext = extname(filePath);
    if (!path.startsWith("/api/") && !ext) {
      const index = Bun.file(join(PUBLIC_DIR, "index.html"));
      return new Response(index, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response("Not found", { status: 404 });
  }
  const ext = extname(filePath);
  const headers: Record<string, string> = {
    "content-type": CONTENT_TYPES[ext] || "application/octet-stream",
  };
  if (rel === "sw.js") {
    headers["service-worker-allowed"] = "/";
    headers["cache-control"] = "no-cache";
  }
  if (ext === ".mp4") {
    // Films are version-named and never change under a name, so let
    // the CDN edge cache them for a year (Nov 21, 2026): a reader's
    // phone then pulls the film from a nearby edge instead of
    // streaming every byte from this origin on a possibly thin
    // residential path, which froze the films mid-play.
    headers["cache-control"] = "public, max-age=31536000, immutable";
  }
  if ([".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif", ".ico"].includes(ext)) {
    // Images carried no Cache-Control at all before the Nov 22, 2026
    // speed pass, so every load outside the service worker paid full
    // price again (a single portrait is ~3.5 MB). A month is long
    // enough to make repeat loads free and short enough that a swapped
    // portrait still lands within a reasonable window; inside the app
    // the service worker's asset cache serves them first anyway.
    headers["cache-control"] = "public, max-age=2592000";
  }
  if (rel === "favicon.ico" || rel.startsWith("icons/")) {
    // The install icons and the favicon are exempt from the
    // month-long image cache above (Nov 26, 2026): that header is
    // what kept phones serving the retired pyramid icon long after
    // the Card Mark shipped at v79, because the icon URLs never
    // changed and a reinstall does not bust an HTTP cache. Icon
    // addresses are also versioned (?v=<sw version>) in
    // manifest.json and index.html; a day is the longest a stale
    // icon can now survive even if a version bump is ever missed.
    headers["cache-control"] = "public, max-age=86400";
  }
  if (rel === "manifest.json") {
    // The manifest names the icon URLs; like sw.js it always
    // revalidates, so a new icon set is picked up on the next visit
    // instead of whenever a cached copy happens to expire.
    headers["cache-control"] = "no-cache";
  }
  // Text assets travel gzipped when the client accepts it (lightweight
  // pass, Nov 23, 2026): the shell's HTML/CSS/JS is the cold-open cost
  // on every first visit and every version bump, and gzip takes roughly
  // two-thirds off it. Images and films are already compressed formats
  // and are never gzipped; Range requests (film slicing) always get the
  // plain file; sw.js is served plain so the open-time version check
  // reads exactly the bytes on disk.
  if (
    rel !== "sw.js" &&
    !req.headers.has("range") &&
    GZIP_EXTS.has(ext) &&
    (req.headers.get("accept-encoding") || "").includes("gzip")
  ) {
    const raw = Buffer.from(await file.arrayBuffer());
    const zipped = Bun.gzipSync(raw);
    if (zipped.length < raw.length) {
      headers["content-encoding"] = "gzip";
      headers["vary"] = "accept-encoding";
      return new Response(zipped, { headers });
    }
  }
  return new Response(file, { headers });
}

const server = Bun.serve({
  port: config.port,
  // Chat replies can take minutes on the free bridge, and the stream
  // endpoint holds its connection open that whole time. Bun's default
  // 10s idle timeout would cut an SSE stream that sits quiet waiting
  // for the first token, so raise it to the 255s maximum; the 5s
  // heartbeat in the stream handler keeps it alive past that.
  idleTimeout: 255,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (path === "/healthz") {
        return json({ ok: true, brain: brainConnected(), provider: brainProvider() });
      }
      // GET /oauth-return — the sign-in return page (see oauthReturnPage).
      // Not under /api/, and it must not fall through to the SPA shell.
      if (path === "/oauth-return") {
        return oauthReturnPage(url);
      }
      // Android shell hand-back. The manifest App Link claims only
      // /auth/app-return; if it does not fire, this page's tap does.
      // /auth/exchange consumes nothing itself: it hands the one-time
      // code to the normal Prism client, which spends it once through
      // POST /api/auth/session in the WebView's own storage.
      if (path === "/auth/app-return") return appReturnPage(url);
      if (path === "/auth/exchange") {
        const code = url.searchParams.get("code") || "";
        const dest = code
          ? `${appOriginFor(req)}/?tab=you&signin=ok&session=${encodeURIComponent(code)}`
          : `${appOriginFor(req)}/?tab=you&signin=error`;
        return Response.redirect(dest, 302);
      }
      if (path.startsWith("/api/")) {
        return await handleApi(req, path);
      }
      return await serveStatic(req, path);
    } catch (e) {
      console.error("request failed:", req.method, path, e);
      return json({ ok: false, error: "server_error" }, 500);
    }
  },
});

console.log(`Prism 5 standalone listening on http://localhost:${server.port}`);
console.log(`Brain: ${brainProvider()} (set ANTHROPIC_API_KEY for Claude, GEMINI_API_KEY for the free Gemini bridge)`);
console.log(`Google OAuth configured: ${googleConfigured()}`);
console.log(`Data dir: ${config.dataDir}`);

// Daily database backup (Stage 3, Nov 30, 2026): one copy of app.db
// per day beside the live file, newest three kept. Runs at boot; a
// no-op when today's copy already exists.
bootBackup();

// Schedulers (capability step 3). It does not auto-start on import; it
// runs only while the server is awake, so on the free tier it runs
// while the app is in use and stops when it sleeps.
startProactiveScheduler();

// Newsletter welcome drain: one cycle at startup, then hourly. Same
// deal — it only runs while the server is awake.
startNewsletterScheduler();
