// Server configuration, all from the environment. Nothing secret is committed:
// API keys and OAuth credentials come from env vars (set in the Render
// dashboard), never from files in this repo.

// Anthropic retired Claude Sonnet 4.5 on Nov 30, 2026. The code default
// moved to the replacement on Nov 15, 2026 (commit 308154b), but a stale
// ANTHROPIC_MODEL override in the Render dashboard naming the retired
// model would still send every chat call to a dead model — the same
// stacked fault that broke Supernova on Dec 19, 2026. Normalise the
// override exactly as Nova and Supernova do: unset, empty, or a retired
// model (alias or dated id) resolves to the current default; any other
// deliberate model choice passes through untouched.
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
const RETIRED_ANTHROPIC_MODELS = new Set([
  "claude-sonnet-4-5",
  "claude-sonnet-4-5-20250929",
]);
export const resolveAnthropicModel = (raw: string | undefined): string => {
  const model = (raw ?? "").trim();
  return !model || RETIRED_ANTHROPIC_MODELS.has(model)
    ? DEFAULT_ANTHROPIC_MODEL
    : model;
};

export const config = {
  port: Number(process.env.PORT || 10000),
  dataDir: process.env.DATA_DIR || "./data",
  nodeEnv: process.env.NODE_ENV || "development",
  // Anthropic: the chat brain. No key means the app serves the shell and
  // history, and new replies say the brain is not connected. Never commit a key.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  anthropicModel: resolveAnthropicModel(process.env.ANTHROPIC_MODEL),
  anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com",
  // Google Gemini: a temporary free bridge brain. The free tier needs no
  // card (key from Google AI Studio) and is only used when no Anthropic
  // key is set, so the app switches to Anthropic automatically once the
  // credits land and ANTHROPIC_API_KEY is set. Never commit a key.
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  geminiBaseUrl:
    process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com",
  // Friends-and-family free code, checked server-side only. There is no
  // default and no code value lives in this repo: set FREE_CODE in the
  // Render dashboard (the value itself is handed out by Neil, never
  // committed). When it is unset, no free code works.
  freeCode: process.env.FREE_CODE || "",
  // Owner emails: Google accounts that get Upkeep free, so the owner
  // can test the app with the upgraded features. Comma-separated,
  // matched case-insensitively. Set OWNER_EMAILS in the Render
  // dashboard; empty when unset.
  ownerEmails: (process.env.OWNER_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0),
  // Google OAuth for the Inboxes tab (Gmail read + drafts). Without these the
  // Inboxes tab reports honestly that no accounts are connected.
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI || "",
  // Microsoft OAuth for Outlook mail (Microsoft Graph). Same shape as
  // Google: without these the Inboxes tab reports honestly that Outlook
  // sign-in is not set up on this server yet. Register the app in the
  // Microsoft Entra admin center (Azure) and set the redirect URI there.
  microsoftClientId: process.env.MICROSOFT_CLIENT_ID || "",
  microsoftClientSecret: process.env.MICROSOFT_CLIENT_SECRET || "",
  microsoftRedirectUri: process.env.MICROSOFT_REDIRECT_URI || "",
  // Public base URL of this deployment (used for the OAuth redirect).
  appUrl: process.env.APP_URL || "",
  // Twilio (steps 1 + 7): texts and calls. Without these the telephony
  // endpoints answer not_connected in plain words.
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioPhoneNumber: process.env.TWILIO_PHONE_NUMBER || "",
  // ElevenLabs (step 5): live voice, turn-based. Without a key the voice
  // endpoints answer voice_not_connected.
  elevenLabsApiKey: process.env.ELEVENLABS_API_KEY || "",
  // Meta (step 9): Facebook Page messaging. Without these the Messenger
  // endpoints answer messenger_not_configured. Personal Messenger has no
  // supported API and is never connected.
  metaPageId: process.env.META_PAGE_ID || "",
  metaPageAccessToken: process.env.META_PAGE_ACCESS_TOKEN || "",
  metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN || "",
  // VAPID (step 3): Web Push. Without these, checks and reminders still
  // run but no push is sent.
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || "",
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || "",
  vapidSubject: process.env.VAPID_SUBJECT || "",
  // Brave Search (step 10): live web research. Without a key the research
  // endpoint answers research_not_connected.
  braveSearchApiKey: process.env.BRAVE_SEARCH_API_KEY || "",
  // Stripe (step 10): the webhook signing secret (whsec_...). The webhook
  // secret alone proves an event came from Stripe; no Stripe API key.
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  // Chat rate limits (Stage 3, Nov 30, 2026): the abuse ceiling, per
  // account — 60 chats an hour, 300 a day, the same figures Nova and
  // Supernova run. Separate from the ownership meter (300 chats a
  // month for accounts without Upkeep, in db.ts): the meter is the
  // entitlement rule, these limits are the abuse ceiling, and a normal
  // owner's day reaches neither. Env-overridable for tests and
  // incidents. Owner accounts (OWNER_EMAILS) are exempt and uncounted.
  chatHourlyLimit: Number(process.env.CHAT_HOURLY_LIMIT || 60),
  chatDailyLimit: Number(process.env.CHAT_DAILY_LIMIT || 300),
  // Referral reward (ruled Nov 30, 2026): $10 of credit per paying
  // referral, credited to the inviter when a referred account becomes
  // a verified paying customer — the same figure Nova and Supernova
  // carry, for programme consistency. Recorded in cents.
  referralRewardCents: 1000,
};

export type BrainProvider = "anthropic" | "gemini" | "none";

// Anthropic takes precedence: when its key is set the app uses it, and
// Gemini is only a fallback bridge. When neither key is set there is no brain.
export const brainProvider = (): BrainProvider =>
  config.anthropicApiKey.length > 0
    ? "anthropic"
    : config.geminiApiKey.length > 0
      ? "gemini"
      : "none";

export const brainConnected = () => brainProvider() !== "none";
export const googleConfigured = () =>
  config.googleClientId.length > 0 &&
  config.googleClientSecret.length > 0 &&
  config.googleRedirectUri.length > 0;

// True when the Google account's email belongs to the owner: those
// accounts get Upkeep free (see the owner grant in auth.ts).
export const isOwnerEmail = (email: string): boolean =>
  config.ownerEmails.includes(email.trim().toLowerCase());

export const microsoftConfigured = () =>
  config.microsoftClientId.length > 0 &&
  config.microsoftClientSecret.length > 0 &&
  config.microsoftRedirectUri.length > 0;
