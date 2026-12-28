// Prism 5 — the wrist line (Wrist Prism, for the Amazfit Bip Max).
//
// Everything the watch app talks to lives here, additive only: the
// existing voice module (Step 5) and chat routes are untouched. The
// watch speaks through its phone-side service, which calls these
// endpoints with the owner's account id — the same credential every
// other endpoint in this app takes. Nothing here is open: every route
// but the config status and the pairing handshake (start/claim, which
// move nothing until a signed-in owner binds the code) requires a
// real account that owns Prism, and
// the two routes that spend speech money (ask lives in server.ts,
// memo and say here) additionally require Upkeep, exactly like
// /api/voice/say and /api/voice/transcribe.
//
// Speech providers, in order:
//   STT — ElevenLabs Scribe when ELEVENLABS_API_KEY is set (the same
//         provider and model as /api/voice/transcribe); otherwise
//         Gemini (GEMINI_API_KEY) reading the audio directly.
//   TTS — ElevenLabs when its key is set (the Photon's saved voice,
//         resolved exactly as voice.ts resolves it); otherwise Gemini
//         TTS, whose raw PCM is encoded to MP3 here so the watch's
//         player can play it.
// When neither key is set the speech routes answer voice_not_connected
// in plain words, like the rest of the app.
//
// The watch's recorder does not write Ogg-Opus: it writes Zepp's own
// frame container (4-byte big-endian length + 4 flag bytes + one Opus
// packet, 16 kHz mono, 20 ms frames). normalizeToOgg below re-wraps
// those packets into a standard Ogg-Opus stream any speech provider
// (and any player) understands. A recording that already starts with
// "OggS" passes through untouched.

import { db, getOrCreateAccount, ownsPhoton, isUnlimited, getCustomization } from "./db";
import { config } from "./config";
import { resolveElevenLabsVoice } from "./voice";
import { voiceById } from "../shared/voices";
import { listReminders, markReminderDone, recordNotifications } from "./proactive";
import { buildBriefing, createDayItem } from "./startmyday";

// --- Tables (module-owned, created at import, like proactive.ts) ------

db.exec(`
CREATE TABLE IF NOT EXISTS wrist_memos (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wrist_memos_account ON wrist_memos (account_id, created_at DESC);
CREATE TABLE IF NOT EXISTS wrist_pairings (
  code TEXT PRIMARY KEY,
  account_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
`);

// --- Small local helpers (mirrors the other modules) -------------------

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function bad(message: string, status = 400): Response {
  // See server.ts: small clients read `message`; carry it alongside.
  return json({ ok: false, error: message, message }, status);
}

function isValidAccountId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(id);
}

function accountIdFrom(req: Request, body: any): string {
  const fromBody = typeof body?.accountId === "string" ? body.accountId.trim() : "";
  if (fromBody) return fromBody;
  const fromHeader = req.headers.get("x-account-id") || "";
  if (fromHeader.trim()) return fromHeader.trim();
  const url = new URL(req.url);
  return (url.searchParams.get("accountId") || "").trim();
}

async function readBody(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

// --- Gates ---------------------------------------------------------------
// Read gate: a real account that owns Prism. Every wrist route stands
// behind this — the watch carries the owner's account id and nothing
// else, and a stranger's id owns nothing and gets nothing.

function readGate(req: Request, body: any): { error: Response } | { error?: undefined; accountId: string } {
  const accountId = accountIdFrom(req, body);
  if (!isValidAccountId(accountId)) return { error: bad("accountId required", 400) };
  if (!ownsPhoton(accountId, "Prism")) {
    return {
      error: json({
        ok: false,
        error: "not_owned",
        message: "This account doesn't own Prism yet, so the wrist line stays closed.",
      }),
    };
  }
  return { accountId };
}

// Voice gate: the read gate plus Upkeep — the same rule the existing
// voice endpoints apply to the routes that actually speak.
export function wristVoiceGate(
  accountId: string,
  photon: string,
): { error: Response } | { error?: undefined } {
  if (!ownsPhoton(accountId, photon)) {
    return {
      error: json({
        ok: false,
        error: "not_owned",
        message: `You don't own ${photon} yet. You can buy ${photon} in the Store, or redeem a code in You.`,
      }),
    };
  }
  const a = getOrCreateAccount(accountId);
  if (!isUnlimited(a)) {
    return {
      error: json({
        ok: false,
        error: "needs_upkeep",
        message:
          "Live voice comes with Upkeep, which also brings unlimited chat, updates, and help first when you need it.",
      }),
    };
  }
  return {};
}

// --- Zepp frame container -> Ogg-Opus ------------------------------------
// Port of the known-good converter shape: OpusHead + OpusTags pages,
// then audio pages packing whole packets, granule counting 320 samples
// (20 ms at 16 kHz) per packet past the 312-sample pre-skip.

const OGG_CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let i = 0; i < 256; i++) {
    let val = i << 24;
    for (let j = 0; j < 8; j++) {
      val = val & 0x80000000 ? ((val << 1) ^ 0x04c11db7) >>> 0 : (val << 1) >>> 0;
    }
    table.push(val >>> 0);
  }
  return table;
})();

function oggCrc(data: Uint8Array): number {
  let crc = 0;
  for (const b of data) {
    crc = (((crc << 8) >>> 0) ^ OGG_CRC_TABLE[((crc >>> 24) & 0xff) ^ b]) >>> 0;
  }
  return crc >>> 0;
}

function oggPage(
  headerType: number,
  granule: number,
  serial: number,
  seq: number,
  packetSizes: number[],
  payload: Uint8Array,
): Uint8Array {
  const segTable: number[] = [];
  for (const size of packetSizes) {
    let s = size;
    while (s >= 255) {
      segTable.push(255);
      s -= 255;
    }
    segTable.push(s);
  }
  const page = new Uint8Array(27 + segTable.length + payload.length);
  const view = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  page[4] = 0;
  page[5] = headerType;
  view.setBigInt64(6, BigInt(granule), true);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, seq >>> 0, true);
  view.setUint32(22, 0, true); // CRC placeholder
  page[26] = segTable.length;
  page.set(segTable, 27);
  page.set(payload, 27 + segTable.length);
  view.setUint32(22, oggCrc(page), true);
  return page;
}

export function parseZeppFrames(data: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 0;
  while (offset + 8 <= data.length) {
    const len = view.getUint32(offset, false); // big-endian
    offset += 8;
    if (len <= 0 || offset + len > data.length) break;
    frames.push(data.subarray(offset, offset + len));
    offset += len;
  }
  return frames;
}

export function zeppFramesToOgg(frames: Uint8Array[]): Uint8Array {
  const serial = 0x50524953; // "PRIS"
  const pages: Uint8Array[] = [];
  let seq = 0;
  const head = new Uint8Array(19);
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // "OpusHead"
  const hv = new DataView(head.buffer);
  head[8] = 1; // version
  head[9] = 1; // channels
  hv.setUint16(10, 312, true); // pre-skip
  hv.setUint32(12, 16000, true); // input sample rate
  hv.setInt16(16, 0, true); // output gain
  head[18] = 0; // mapping family
  pages.push(oggPage(0x02, 0, serial, seq++, [head.length], head));
  const vendor = new TextEncoder().encode("Prism Wrist");
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0); // "OpusTags"
  const tv = new DataView(tags.buffer);
  tv.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  tv.setUint32(12 + vendor.length, 0, true);
  pages.push(oggPage(0x00, 0, serial, seq++, [tags.length], tags));

  const PRE_SKIP = 312;
  const SAMPLES_PER_FRAME = 320;
  let granule = PRE_SKIP;
  let payloadParts: Uint8Array[] = [];
  let payloadLen = 0;
  let sizes: number[] = [];
  const flush = (last: boolean) => {
    if (!sizes.length) return;
    const payload = new Uint8Array(payloadLen);
    let o = 0;
    for (const p of payloadParts) {
      payload.set(p, o);
      o += p.length;
    }
    pages.push(oggPage(last ? 0x04 : 0x00, granule, serial, seq++, sizes, payload));
    payloadParts = [];
    payloadLen = 0;
    sizes = [];
  };
  frames.forEach((frame, i) => {
    payloadParts.push(frame);
    payloadLen += frame.length;
    sizes.push(frame.length);
    granule += SAMPLES_PER_FRAME;
    if (payloadLen > 3000 || i === frames.length - 1) flush(i === frames.length - 1);
  });

  const total = pages.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of pages) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// Whatever the watch sent, hand the speech providers a standard
// Ogg-Opus stream. Returns the Ogg bytes, or null when the upload is
// neither Ogg nor a parseable Zepp container.
export function normalizeToOgg(data: Uint8Array): Uint8Array | null {
  if (
    data.length >= 4 &&
    data[0] === 0x4f && data[1] === 0x67 && data[2] === 0x67 && data[3] === 0x53
  ) {
    return data; // already "OggS"
  }
  const frames = parseZeppFrames(data);
  if (!frames.length) return null;
  return zeppFramesToOgg(frames);
}

// --- Speech providers ------------------------------------------------------

const ELEVENLABS_BASE = "https://api.elevenlabs.io/v1";
const STT_MODEL_ELEVENLABS = "scribe_v2";
const TTS_MODEL_ELEVENLABS = "eleven_multilingual_v2";

const geminiSttModel = () => process.env.WRIST_STT_MODEL || "gemini-3-flash-preview";
const geminiTtsModel = () => process.env.WRIST_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const geminiTtsVoice = () => process.env.WRIST_TTS_VOICE || "Kore";

// Fallback models (Dec 27, 2026 field failure): production voice
// rides the free-tier Gemini key alone (no ElevenLabs key is set),
// and that tier answers the primary models intermittently — 429
// RESOURCE_EXHAUSTED on gemini-3-flash-preview inside a minute of
// identical successful calls, and stalls of a minute-plus on
// sibling models. One refusal used to kill the whole ask. Each leg
// now falls back ONCE to a second model on a different quota bucket
// (both verified live against the fixture clip and a spoken line:
// gemini-3.1-flash-lite transcribed exactly in ~1.4 s while the
// primary was 429ing; gemini-3.1-flash-tts-preview answered with
// the same L16/24 kHz PCM the MP3 encoder already takes), and the
// primary's timeout is short, so a stall becomes a quick fallback
// instead of the watch's whole wait. The fallback's timeout is the
// longer one: it is the last attempt, so it gets the fuller budget.
const geminiSttFallbackModel = () =>
  process.env.WRIST_STT_FALLBACK_MODEL || "gemini-3.1-flash-lite";
const geminiTtsFallbackModel = () =>
  process.env.WRIST_TTS_FALLBACK_MODEL || "gemini-3.1-flash-tts-preview";
const STT_PRIMARY_TIMEOUT_MS = 30000;
const STT_FALLBACK_TIMEOUT_MS = 45000;
const TTS_PRIMARY_TIMEOUT_MS = 30000;
const TTS_FALLBACK_TIMEOUT_MS = 45000;

// The one-line gist of a provider error body, for the server log:
// the next field failure must be diagnosable from the log alone
// (before this, a Gemini refusal's status and body were discarded
// and the log held nothing at all).
function providerErrorGist(bodyText: string): string {
  try {
    const data: any = JSON.parse(bodyText);
    const msg = data?.error?.message;
    if (typeof msg === "string" && msg) return msg.slice(0, 200);
  } catch {
    // Not JSON: fall through to the raw slice.
  }
  return bodyText.slice(0, 200);
}

export function speechProviders(): { elevenlabs: boolean; gemini: boolean } {
  return {
    elevenlabs: config.elevenLabsApiKey.trim().length > 0,
    gemini: config.geminiApiKey.trim().length > 0,
  };
}

export function speechConfigured(): boolean {
  const p = speechProviders();
  return p.elevenlabs || p.gemini;
}

function notConnected(): Response {
  return json({
    ok: false,
    error: "voice_not_connected",
    message: "Live voice isn't available yet — that's on us, not your watch.",
  });
}

export type TranscribeResult =
  | { ok: true; text: string; provider: string }
  | { ok: false; status: number; error: string; message: string };

async function transcribeElevenLabs(ogg: Uint8Array): Promise<TranscribeResult> {
  const upstream = new FormData();
  upstream.append("model_id", STT_MODEL_ELEVENLABS);
  upstream.append("file", new File([ogg.buffer as ArrayBuffer], "wrist.ogg", { type: "audio/ogg" }));
  let res: Response;
  try {
    res = await fetch(`${ELEVENLABS_BASE}/speech-to-text`, {
      method: "POST",
      headers: { "xi-api-key": config.elevenLabsApiKey.trim() },
      body: upstream,
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    console.error("wrist transcribe: ElevenLabs request failed:", e);
    return { ok: false, status: 502, error: "voice_unreachable", message: "I couldn't reach the voice service just now. Try again in a moment." };
  }
  if (!res.ok) {
    await res.text().catch(() => "");
    return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service didn't answer properly just now. Try again in a moment." };
  }
  const data: any = await res.json().catch(() => ({}));
  const text = typeof data.text === "string" ? data.text.trim() : "";
  return { ok: true, text, provider: "elevenlabs" };
}

async function transcribeGeminiModel(
  ogg: Uint8Array,
  model: string,
  timeoutMs: number,
): Promise<TranscribeResult> {
  const base = config.geminiBaseUrl.replace(/\/$/, "");
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [
      {
        parts: [
          { text: "Transcribe this audio exactly. Return only the transcript text, nothing else." },
          { inlineData: { mimeType: "audio/ogg", data: Buffer.from(ogg).toString("base64") } },
        ],
      },
    ],
    generationConfig: { temperature: 0 },
  };
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": config.geminiApiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    console.error(`wrist transcribe: Gemini (${model}) request failed:`, e);
    return { ok: false, status: 502, error: "voice_unreachable", message: "I couldn't reach the voice service just now. Try again in a moment." };
  }
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    console.error(
      `wrist transcribe: Gemini (${model}) answered ${res.status}: ${providerErrorGist(bodyText)}`,
    );
    return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service didn't answer properly just now. Try again in a moment." };
  }
  const data: any = await res.json().catch(() => ({}));
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.filter((p: any) => typeof p?.text === "string").map((p: any) => p.text).join("").trim()
    : "";
  return { ok: true, text, provider: "gemini" };
}

// One Gemini transcription with the model fallback described at the
// model getters above: any failure of the primary model — refusal,
// quota, or a stall cut by its shorter timeout — earns exactly one
// attempt on the fallback model before the failure is reported.
async function transcribeGemini(ogg: Uint8Array): Promise<TranscribeResult> {
  const primary = await transcribeGeminiModel(ogg, geminiSttModel(), STT_PRIMARY_TIMEOUT_MS);
  if (primary.ok) return primary;
  const fallbackModel = geminiSttFallbackModel();
  if (fallbackModel === geminiSttModel()) return primary;
  console.error(
    `wrist transcribe: Gemini primary (${geminiSttModel()}) failed (${primary.error}), falling back to ${fallbackModel}`,
  );
  return transcribeGeminiModel(ogg, fallbackModel, STT_FALLBACK_TIMEOUT_MS);
}

// Transcribe one uploaded recording (raw bytes as the watch sent
// them). The Zepp container is re-wrapped to Ogg-Opus first.
export async function wristTranscribe(raw: Uint8Array): Promise<TranscribeResult> {
  const providers = speechProviders();
  if (!providers.elevenlabs && !providers.gemini) {
    return { ok: false, status: 200, error: "voice_not_connected", message: "Live voice isn't available yet — that's on us, not your watch." };
  }
  const ogg = normalizeToOgg(raw);
  if (!ogg) {
    return { ok: false, status: 400, error: "audio_type_not_supported", message: "That recording isn't in a shape I can transcribe." };
  }
  if (providers.elevenlabs) {
    const r = await transcribeElevenLabs(ogg);
    if (r.ok) return r;
    if (!providers.gemini) return r;
    console.error("wrist transcribe: ElevenLabs failed, falling back to Gemini:", r.error);
  }
  return transcribeGemini(ogg);
}

export type SpeakResult =
  | { ok: true; mp3: Uint8Array; provider: string; voiceName: string; spokenText: string }
  | { ok: false; status: number; error: string; message: string };

// Keep a spoken reply to a length a wrist should carry: whole
// sentences up to the cap, then stop.
export function trimForSpeech(text: string, cap = 1400): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= cap) return clean;
  const slice = clean.slice(0, cap);
  const stop = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  return (stop > cap / 2 ? slice.slice(0, stop + 1) : slice).trim();
}

async function speakElevenLabs(
  accountId: string,
  photon: string,
  text: string,
): Promise<SpeakResult> {
  const c = getCustomization(accountId, photon);
  const pick = c?.voice || "house";
  const resolved = resolveElevenLabsVoice(pick);
  let res: Response;
  try {
    res = await fetch(
      `${ELEVENLABS_BASE}/text-to-speech/${encodeURIComponent(resolved.elevenLabsId)}?output_format=mp3_22050_32`,
      {
        method: "POST",
        headers: {
          "xi-api-key": config.elevenLabsApiKey.trim(),
          accept: "audio/mpeg",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          text,
          model_id: TTS_MODEL_ELEVENLABS,
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
        signal: AbortSignal.timeout(60000),
      },
    );
  } catch (e) {
    console.error("wrist say: ElevenLabs request failed:", e);
    return { ok: false, status: 502, error: "voice_unreachable", message: "I couldn't reach the voice service just now. Try again in a moment." };
  }
  if (!res.ok) {
    await res.text().catch(() => "");
    return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service didn't answer properly just now. Try again in a moment." };
  }
  const audio = new Uint8Array(await res.arrayBuffer());
  return { ok: true, mp3: audio, provider: "elevenlabs", voiceName: voiceById(pick).name, spokenText: text };
}

// Gemini TTS answers with raw PCM (audio/L16, usually 24 kHz mono).
// The watch's player takes MP3, so the PCM is encoded here — after
// two conditioning steps that exist because of what the field taught:
//
//   Level. The provider's PCM level varies reply to reply, so the
//   samples are peak-normalised to just under full scale (boost
//   capped at +12 dB so a quiet reply is lifted, never so far that
//   room noise becomes the programme). A watch speaker has no
//   headroom to spare; the file itself must arrive loud.
//
//   Rate. The encode runs at 16 kHz / 24 kbps, wideband speech at
//   three-quarters of the previous payload. The rate is also a
//   correctness matter, not just size: the bundled lamejs encoder
//   (verified by measurement, Dec 27, 2026) silently encodes
//   DIGITAL SILENCE at (24 kHz in, 32 kbps) — it drops to 22050 Hz
//   and outputs a mean level of -91 dB, which is exactly the
//   "plays, but no volume at all" the owner reported from the
//   wrist. (22050, 24) and (32000, 32) fail the same way;
//   (16000, 24), (16000, 32), (22050, 32) and (24000, 40+)
//   measure healthy. The constants below stay in the measured-
//   healthy set, and the wrist tests pin them there.
export const SPEECH_SAMPLE_RATE = 16000;
export const SPEECH_BITRATE_KBPS = 24;
export const WRIST_SPEECH_CAP = 400;
const SPEECH_PEAK_TARGET = 0.89; // ≈ -1 dBFS
const SPEECH_MAX_BOOST = 4; // +12 dB, no more

export function normalizeSpeechSamples(samples: Int16Array): Int16Array {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  const out = new Int16Array(samples.length);
  if (peak === 0) {
    out.set(samples);
    return out;
  }
  const gain = Math.min((SPEECH_PEAK_TARGET * 32767) / peak, SPEECH_MAX_BOOST);
  if (gain === 1) {
    out.set(samples);
    return out;
  }
  for (let i = 0; i < samples.length; i++) {
    const v = Math.round(samples[i] * gain);
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
  }
  return out;
}

export function resampleSpeechSamples(
  samples: Int16Array,
  fromRate: number,
  toRate: number,
): Int16Array {
  if (fromRate === toRate || samples.length === 0) return samples;
  const outLen = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Int16Array(outLen);
  const step = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx];
    const b = idx + 1 < samples.length ? samples[idx + 1] : a;
    out[i] = Math.round(a + (b - a) * frac);
  }
  return out;
}

export async function pcmToMp3(pcm: Uint8Array, sampleRate: number): Promise<Uint8Array> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const raw = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  const samples = resampleSpeechSamples(
    normalizeSpeechSamples(raw),
    sampleRate,
    SPEECH_SAMPLE_RATE,
  );
  const encoder = new Mp3Encoder(1, SPEECH_SAMPLE_RATE, SPEECH_BITRATE_KBPS);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < samples.length; i += 1152) {
    const data = encoder.encodeBuffer(samples.subarray(i, i + 1152));
    if (data.length) chunks.push(new Uint8Array(data));
  }
  const end = encoder.flush();
  if (end.length) chunks.push(new Uint8Array(end));
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

async function speakGeminiModel(
  text: string,
  model: string,
  timeoutMs: number,
): Promise<SpeakResult> {
  const base = config.geminiBaseUrl.replace(/\/$/, "");
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: geminiTtsVoice() } },
      },
    },
  };
  // The TTS model occasionally answers a 200 with text instead of
  // audio; one retry on the same model settles that. A provider
  // error status is not retried on the same model — the wrapper
  // below moves to the fallback model instead (a different quota
  // bucket), which is what the Dec 27, 2026 field failure needed:
  // reporting a free-tier 429 as it stands left the watch silent
  // while a sibling model was answering fine.
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "x-goog-api-key": config.geminiApiKey, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      console.error(`wrist say: Gemini (${model}) request failed:`, e);
      return { ok: false, status: 502, error: "voice_unreachable", message: "I couldn't reach the voice service just now. Try again in a moment." };
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      console.error(
        `wrist say: Gemini (${model}) answered ${res.status}: ${providerErrorGist(bodyText)}`,
      );
      return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service didn't answer properly just now. Try again in a moment." };
    }
    const data: any = await res.json().catch(() => ({}));
    const parts = data?.candidates?.[0]?.content?.parts;
    const audioPart = Array.isArray(parts) ? parts.find((p: any) => p?.inlineData?.data) : null;
    if (!audioPart) {
      if (attempt === 0) continue;
      return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service answered without any audio. Try again in a moment." };
    }
    return await finishGeminiSpeech(audioPart, text);
  }
  return { ok: false, status: 502, error: "voice_provider_error", message: "The voice service answered without any audio. Try again in a moment." };
}

// One Gemini spoken reply with the model fallback described at the
// model getters above: any failure of the primary model earns
// exactly one attempt on the fallback model.
async function speakGemini(text: string): Promise<SpeakResult> {
  const primary = await speakGeminiModel(text, geminiTtsModel(), TTS_PRIMARY_TIMEOUT_MS);
  if (primary.ok) return primary;
  const fallbackModel = geminiTtsFallbackModel();
  if (fallbackModel === geminiTtsModel()) return primary;
  console.error(
    `wrist say: Gemini primary (${geminiTtsModel()}) failed (${primary.error}), falling back to ${fallbackModel}`,
  );
  return speakGeminiModel(text, fallbackModel, TTS_FALLBACK_TIMEOUT_MS);
}

async function finishGeminiSpeech(audioPart: any, text: string): Promise<SpeakResult> {
  const mime: string = audioPart.inlineData.mimeType || "audio/L16;rate=24000";
  const rateMatch = /rate=(\d+)/.exec(mime);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const pcm = new Uint8Array(Buffer.from(audioPart.inlineData.data, "base64"));
  // A provider that answers with silent PCM is a distinct failure
  // from a dead encoder; name it in the log when it happens so the
  // two are never confused again (Dec 27, 2026: the encoder was the
  // silent one, the provider's PCM measured healthy).
  let pcmPeak = 0;
  const pcmSamples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
  for (let i = 0; i < pcmSamples.length; i++) {
    const a = Math.abs(pcmSamples[i]);
    if (a > pcmPeak) pcmPeak = a;
  }
  if (pcmPeak === 0) {
    console.error("wrist say: Gemini returned silent PCM (peak 0) — provider-side silence");
  }
  const mp3 = await pcmToMp3(pcm, sampleRate);
  return { ok: true, mp3, provider: "gemini", voiceName: geminiTtsVoice(), spokenText: text };
}

// Speak text for the wrist: the Photon's saved voice when ElevenLabs
// is connected, the Gemini house voice otherwise. Always MP3 out.
export async function wristSpeak(
  accountId: string,
  photon: string,
  text: string,
): Promise<SpeakResult> {
  const providers = speechProviders();
  if (!providers.elevenlabs && !providers.gemini) {
    return { ok: false, status: 200, error: "voice_not_connected", message: "Live voice isn't available yet — that's on us, not your watch." };
  }
  // A wrist reply rides the watch link as base64 in ~3.5 KB chunks
  // inside a 60-second request budget, so the spoken form is capped
  // far below the phone's: ~400 characters is roughly twenty-five
  // seconds of speech — at 24 kbps a worst case near 75 KB — a
  // reply a watch should carry. The full text always travels
  // separately as text.
  const spoken = trimForSpeech(text, WRIST_SPEECH_CAP);
  if (!spoken) return { ok: false, status: 400, error: "text_required", message: "There is nothing to say." };
  if (providers.elevenlabs) {
    const r = await speakElevenLabs(accountId, photon, spoken);
    if (r.ok) return r;
    if (!providers.gemini) return r;
    console.error("wrist say: ElevenLabs failed, falling back to Gemini:", r.error);
  }
  return speakGemini(spoken);
}

// --- Memos -----------------------------------------------------------------

export type WristMemo = { id: string; text: string; created_at: string };

export function listWristMemos(accountId: string, limit = 20): WristMemo[] {
  return db
    .query(
      `SELECT id, text, created_at FROM wrist_memos WHERE account_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(accountId, Math.max(1, Math.min(limit, 50))) as WristMemo[];
}

export function addWristMemo(accountId: string, text: string): WristMemo {
  const id = `wm_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const created_at = new Date().toISOString();
  db.query(`INSERT INTO wrist_memos (id, account_id, text, created_at) VALUES (?, ?, ?, ?)`).run(
    id,
    accountId,
    text,
    created_at,
  );
  // The memo also lands in the phone app's notifications feed, the
  // sensible existing surface for things the owner's devices found.
  const firstWords = text.length > 70 ? `${text.slice(0, 67)}...` : text;
  recordNotifications(accountId, [
    { channel: "memo", id, summary: `Voice memo: ${firstWords}`, detail: text },
  ]);
  return { id, text, created_at };
}

// --- Bears glance ------------------------------------------------------------
// Fetched server-side from ESPN's public schedule feed for the
// Chicago Bears (team 3) and cached briefly, so the watch never
// waits on the open internet and the answer is never hardcoded.

export type BearsData = {
  ok: true;
  team: string;
  record: string | null;
  last: { date: string; name: string; detail: string; score: string } | null;
  next: { date: string; name: string; detail: string } | null;
  fetchedAt: string;
};

export function parseBearsSchedule(data: any): Omit<BearsData, "ok" | "fetchedAt"> {
  const teamName = data?.team?.displayName || "Chicago Bears";
  const record = typeof data?.team?.recordSummary === "string" ? data.team.recordSummary : null;
  const events = Array.isArray(data?.events) ? data.events : [];
  const bearsId = String(data?.team?.id || "3");
  const describe = (e: any) => {
    const comp = e?.competitions?.[0];
    const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const bears = competitors.find((c: any) => String(c?.team?.id) === bearsId);
    const other = competitors.find((c: any) => String(c?.team?.id) !== bearsId);
    const otherName = other?.team?.shortDisplayName || other?.team?.displayName || "Opponent";
    const bearsHome = bears?.homeAway === "home";
    const name = bearsHome ? `vs ${otherName}` : `at ${otherName}`;
    const score =
      bears && other && bears.score && other.score
        ? `Bears ${bears.score.displayValue ?? bears.score.value ?? ""} – ${otherName} ${other.score.displayValue ?? other.score.value ?? ""}`
        : "";
    return { date: e?.date || "", name, detail: comp?.status?.type?.detail || e?.name || "", score };
  };
  const sorted = [...events].sort((a, b) => String(a?.date).localeCompare(String(b?.date)));
  const completed = sorted.filter((e) => e?.competitions?.[0]?.status?.type?.completed);
  const upcoming = sorted.filter((e) => !e?.competitions?.[0]?.status?.type?.completed);
  const last = completed.length ? describe(completed[completed.length - 1]) : null;
  const nextE = upcoming.length ? upcoming[0] : null;
  const next = nextE
    ? { date: nextE.date || "", name: describe(nextE).name, detail: nextE.competitions?.[0]?.status?.type?.detail || "" }
    : null;
  return { team: teamName, record, last, next };
}

let bearsCache: { at: number; data: BearsData } | null = null;
const BEARS_TTL_MS = 10 * 60 * 1000;

export async function getBears(): Promise<BearsData | { ok: false; error: string; message: string }> {
  if (bearsCache && Date.now() - bearsCache.at < BEARS_TTL_MS) return bearsCache.data;
  try {
    const res = await fetch(
      "https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/3/schedule",
      {
        headers: {
          accept: "application/json",
          // The public feed refuses requests with no browser
          // user-agent; this is the same string a phone sends.
          "user-agent":
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
        },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) throw new Error(`ESPN ${res.status}`);
    const data = await res.json();
    const parsed: BearsData = { ok: true, ...parseBearsSchedule(data), fetchedAt: new Date().toISOString() };
    bearsCache = { at: Date.now(), data: parsed };
    return parsed;
  } catch (e) {
    console.error("wrist bears: fetch failed:", e);
    if (bearsCache) return bearsCache.data;
    return { ok: false, error: "bears_unavailable", message: "The Bears feed didn't answer just now. Try again in a moment." };
  }
}

// --- Spanish of the day ------------------------------------------------------
// One everyday Mexican Spanish phrase per day, rotated by date from
// the list below. Conversational, common-usage phrases — the kind
// that come up at home, at the store, and at the table.

export const SPANISH_PHRASES: { es: string; en: string; note: string }[] = [
  { es: "Buenos días, ¿cómo amaneciste?", en: "Good morning, how did you wake up?", note: "The usual morning greeting at home — warmer than a plain 'good morning'." },
  { es: "¿Ya comiste?", en: "Have you eaten yet?", note: "How Mexican families say 'I care about you' without saying it." },
  { es: "Ahorita lo hago.", en: "I'll do it in a little bit.", note: "Famous for meaning anything from 'right now' to 'later today'." },
  { es: "¿Mande?", en: "Pardon? / What was that?", note: "The polite Mexican way to ask someone to repeat themselves." },
  { es: "Está bien padre.", en: "That's really cool.", note: "Everyday slang — 'padre' (father) means 'great' in casual speech." },
  { es: "No te preocupes.", en: "Don't worry.", note: "Softer and more common than 'no hay problema'." },
  { es: "¿Cuánto cuesta?", en: "How much does it cost?", note: "The one phrase every market trip runs on." },
  { es: "La cuenta, por favor.", en: "The check, please.", note: "For the end of a meal out." },
  { es: "Con permiso.", en: "Excuse me (passing by / leaving).", note: "Said when you squeeze past someone or leave the table." },
  { es: "Que te vaya bien.", en: "Hope it goes well for you.", note: "A kind goodbye for someone heading out the door." },
  { es: "Ya voy, ya voy.", en: "I'm coming, I'm coming.", note: "What you call out when someone is waiting on you." },
  { es: "Está cañón.", en: "That's tough / that's a lot.", note: "Common slang for something difficult or intense." },
  { es: "¿A poco?", en: "Really? No way.", note: "Pure Mexican surprise — you'll hear it constantly." },
  { es: "Ándale, pues.", en: "Alright then, let's go.", note: "Agreement and encouragement in two words." },
  { es: "Me da un kilo de tortillas, por favor.", en: "A kilo of tortillas, please.", note: "How tortillas are actually ordered at a tortillería." },
  { es: "¿Dónde está el baño?", en: "Where is the bathroom?", note: "The traveller's essential." },
  { es: "Está muy rico.", en: "This is delicious.", note: "For food — 'rico' is the word, not 'delicioso', at a home table." },
  { es: "Provecho.", en: "Enjoy your meal.", note: "Said to anyone who is eating, even strangers in a restaurant." },
  { es: "Ya es tarde, vámonos.", en: "It's late, let's go.", note: "'Vámonos' is the everyday 'let's go'." },
  { es: "Cuídate mucho.", en: "Take good care of yourself.", note: "A goodbye with real affection in it." },
  { es: "¿Qué onda?", en: "What's up?", note: "The classic casual Mexican greeting among friends." },
  { es: "No manches.", en: "No way / you've got to be kidding.", note: "The everyday, polite-strength version of disbelief." },
  { es: "Está cerquita.", en: "It's really close by.", note: "'Cerquita' — the diminutive makes it sound closer than it may be." },
  { es: "Déjame ver.", en: "Let me see.", note: "Used a dozen times a day, for everything from photos to prices." },
  { es: "A la orden.", en: "At your service.", note: "What shopkeepers and waiters answer when you thank them." },
  { es: "Gracias, muy amable.", en: "Thank you, that's very kind.", note: "A step warmer than a bare 'gracias'." },
  { es: "¿Me pasas la sal?", en: "Can you pass me the salt?", note: "Table Spanish — swap in anything you need passed." },
  { es: "Hace mucho calor hoy.", en: "It's really hot today.", note: "Small talk that works anywhere; swap 'calor' for 'frío' in winter." },
  { es: "Vamos por un café.", en: "Let's go get a coffee.", note: "An invitation, not just a plan — how visits get started." },
  { es: "Todo bien, gracias a Dios.", en: "All good, thank God.", note: "The standard answer to 'how are things?' in many homes." },
  { es: "Nos vemos mañana, si Dios quiere.", en: "See you tomorrow, God willing.", note: "A gentle, very common way to close the day." },
];

export function spanishOfTheDay(dateStr: string): { es: string; en: string; note: string; date: string } {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : new Date().toISOString().slice(0, 10);
  const days = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000);
  const idx = ((days % SPANISH_PHRASES.length) + SPANISH_PHRASES.length) % SPANISH_PHRASES.length;
  return { ...SPANISH_PHRASES[idx], date };
}

// --- Wrist pairing -----------------------------------------------------------
// The account id used to reach the watch by hand: paste it into the
// app's settings page inside Zepp. For a preview-installed app that
// settings page never appears in Zepp at all (verified on Neil's Bip
// Max, Dec 27, 2026 — the app is in no settings list), so the paste
// route is dead and pairing replaces it:
//
//   1. The unpaired watch asks pair/start for a short code and shows
//      it large. Anyone can start a pairing — a code alone is worth
//      nothing; it is single-use and lives ten minutes.
//   2. The owner, signed in on the phone, types the code into You →
//      Account (pair/bind), which binds the code to his own account.
//      Bind stands behind the same read gate as every wrist route:
//      the account must own Prism.
//   3. The watch polls pair/claim; the first claim after a bind hands
//      over the account id and consumes the code, so the id moves
//      exactly once, to the watch that asked.

const PAIR_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L confusables
const PAIR_CODE_LENGTH = 6;
const PAIR_TTL_MS = 10 * 60 * 1000;
const PAIR_START_WINDOW_MS = 10 * 60 * 1000;
const PAIR_START_MAX_PER_IP = 10;
const PAIR_MAX_LIVE_CODES = 250;

export function normalizePairCode(code: unknown): string {
  return String(code ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function prunePairings(nowIso: string): void {
  db.query(`DELETE FROM wrist_pairings WHERE expires_at <= ?`).run(nowIso);
}

export function startWristPairing(now = new Date()): { code: string; expiresAt: string } {
  const nowIso = now.toISOString();
  prunePairings(nowIso);
  const expiresAt = new Date(now.getTime() + PAIR_TTL_MS).toISOString();
  for (let attempt = 0; attempt < 8; attempt++) {
    const bytes = new Uint8Array(PAIR_CODE_LENGTH);
    crypto.getRandomValues(bytes);
    let code = "";
    for (const b of bytes) code += PAIR_CODE_ALPHABET[b % PAIR_CODE_ALPHABET.length];
    try {
      db.query(
        `INSERT INTO wrist_pairings (code, account_id, created_at, expires_at) VALUES (?, NULL, ?, ?)`,
      ).run(code, nowIso, expiresAt);
      return { code, expiresAt };
    } catch {
      // Primary-key collision with a live code: draw again.
    }
  }
  throw new Error("could not draw a unique pairing code");
}

export function livePairingCount(now = new Date()): number {
  const row = db
    .query(`SELECT COUNT(*) AS n FROM wrist_pairings WHERE expires_at > ?`)
    .get(now.toISOString()) as any;
  return Number(row?.n || 0);
}

export function bindWristPairing(
  code: string,
  accountId: string,
  now = new Date(),
): { ok: true } | { ok: false; error: string; message: string; status: number } {
  const row = db.query(`SELECT code, account_id, expires_at FROM wrist_pairings WHERE code = ?`).get(code) as any;
  if (!row || row.expires_at <= now.toISOString()) {
    if (row) db.query(`DELETE FROM wrist_pairings WHERE code = ?`).run(code);
    return {
      ok: false,
      error: "unknown_code",
      message: "That code doesn't match a waiting watch. Check the code on the watch and try again.",
      status: 404,
    };
  }
  if (row.account_id && row.account_id !== accountId) {
    return {
      ok: false,
      error: "already_bound",
      message: "That code was already paired to another account. Ask the watch for a fresh code.",
      status: 409,
    };
  }
  if (!row.account_id) {
    db.query(`UPDATE wrist_pairings SET account_id = ? WHERE code = ?`).run(accountId, code);
  }
  return { ok: true };
}

export function claimWristPairing(
  code: string,
  now = new Date(),
): { status: "paired"; accountId: string } | { status: "pending" } | { status: "unknown" } {
  const row = db.query(`SELECT code, account_id, expires_at FROM wrist_pairings WHERE code = ?`).get(code) as any;
  if (!row || row.expires_at <= now.toISOString()) {
    if (row) db.query(`DELETE FROM wrist_pairings WHERE code = ?`).run(code);
    return { status: "unknown" };
  }
  if (!row.account_id) return { status: "pending" };
  // Single-use: the id is handed over once, then the code is gone.
  db.query(`DELETE FROM wrist_pairings WHERE code = ?`).run(code);
  return { status: "paired", accountId: String(row.account_id) };
}

// pair/start is the one unauthenticated wrist route that creates
// state, so it carries its own small rate limit: a per-IP window plus
// a global cap on live codes. In-memory is fine — a restart only
// resets the window, never a pairing.
const pairStartHits = new Map<string, number[]>();

function pairStartRateLimited(ip: string, nowMs: number): boolean {
  const hits = (pairStartHits.get(ip) || []).filter((t) => nowMs - t < PAIR_START_WINDOW_MS);
  if (hits.length >= PAIR_START_MAX_PER_IP) {
    pairStartHits.set(ip, hits);
    return true;
  }
  hits.push(nowMs);
  pairStartHits.set(ip, hits);
  return false;
}

// --- Routes ------------------------------------------------------------------
// Mounted from server.ts like handleProactiveApi / handleDayApi:
// returns null for paths it does not own. POST /api/wrist/ask is NOT
// here — it needs the chat pipeline, so it lives beside /api/chat in
// server.ts and uses this module's speech helpers.

export async function handleWristApi(req: Request, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/wrist/")) return null;
  const url = new URL(req.url);
  const method = req.method;

  // GET /api/wrist/status — which speech providers the server holds
  // keys for. Booleans only; the watch's phone service uses it as a
  // health check before offering the record button.
  if (path === "/api/wrist/status" && method === "GET") {
    const providers = speechProviders();
    return json({
      ok: true,
      wrist: true,
      speechConfigured: providers.elevenlabs || providers.gemini,
      providers,
      stt: providers.elevenlabs ? "elevenlabs" : providers.gemini ? "gemini" : null,
      tts: providers.elevenlabs ? "elevenlabs" : providers.gemini ? "gemini" : null,
    });
  }

  // POST /api/wrist/pair/start — the unpaired watch asks for a
  // pairing code. Unauthenticated by design (see the pairing note
  // above): the code is worthless until the owner binds it from his
  // signed-in phone, and it dies in ten minutes either way.
  if (path === "/api/wrist/pair/start" && method === "POST") {
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
    if (pairStartRateLimited(ip, Date.now()) || livePairingCount() >= PAIR_MAX_LIVE_CODES) {
      return json(
        { ok: false, error: "rate_limited", message: "Too many pairing codes just now — wait a few minutes and try again." },
        429,
      );
    }
    const pairing = startWristPairing();
    return json({ ok: true, code: pairing.code, expiresAt: pairing.expiresAt });
  }

  // POST /api/wrist/pair/bind — the signed-in phone binds a code the
  // watch is showing to the caller's own account. Same auth as every
  // phone API call (the account id the client sends), and the same
  // read gate as the rest of the wrist surface: the account must own
  // Prism, or the watch would pair to an id the wrist line refuses.
  if (path === "/api/wrist/pair/bind" && method === "POST") {
    const body = await readBody(req);
    const gate = readGate(req, body);
    if (gate.error) return gate.error;
    const code = normalizePairCode(body.code);
    if (!code) return bad("code required", 400);
    const bound = bindWristPairing(code, gate.accountId);
    if (!bound.ok) return json({ ok: false, error: bound.error, message: bound.message }, bound.status);
    return json({ ok: true, message: "Paired — your watch is connected. Look at it now." });
  }

  // POST /api/wrist/pair/claim — the watch polls with its code. A
  // bound code answers the account id exactly once and is consumed;
  // an unbound code answers a plain pending; anything else is
  // unknown (never existed, expired, or already claimed).
  if (path === "/api/wrist/pair/claim" && method === "POST") {
    const body = await readBody(req);
    const code = normalizePairCode(body.code);
    if (!code) return bad("code required", 400);
    const claim = claimWristPairing(code);
    if (claim.status === "unknown") {
      return json(
        { ok: false, error: "unknown_code", message: "That pairing code has expired or was already used. Ask the watch for a new one." },
        404,
      );
    }
    if (claim.status === "pending") return json({ ok: true, paired: false, pending: true });
    return json({ ok: true, paired: true, accountId: claim.accountId });
  }

  // GET /api/wrist/briefing?timeMin&timeMax&date[&dayOffset] — one
  // day's items, the same briefing the phone app builds, shaped for
  // the wrist. Day navigation (Dec 27, 2026): the watch pages
  // through neighbouring days with dayOffset; any day but today is
  // built with a strict window, so today's overdue reminders and
  // undated notes do not smear across the week. The wrist shape
  // also leads with the day's real content — calendar events first,
  // then reminders, then added items below them, labelled — where
  // the phone briefing interleaves everything by time. (Field
  // failure: the Day page showed only the owner's own "call me
  // back" note standing as the day's content.)
  if (path === "/api/wrist/briefing" && method === "GET") {
    const gate = readGate(req, {});
    if (gate.error) return gate.error;
    const timeMin = (url.searchParams.get("timeMin") || "").trim();
    const timeMax = (url.searchParams.get("timeMax") || "").trim();
    const date = (url.searchParams.get("date") || "").trim();
    if (!timeMin || !timeMax || !date) return bad("timeMin, timeMax, and date are required", 400);
    const dayOffset = Number(url.searchParams.get("dayOffset") || 0);
    const briefing = await buildBriefing(gate.accountId, timeMin, timeMax, date, {
      strictWindow: Number.isFinite(dayOffset) && dayOffset !== 0,
    });
    const rank = (kind: string) => (kind === "event" ? 0 : kind === "reminder" ? 1 : 2);
    const timeOf = (when: string | null) => (when ? Date.parse(when) : Number.POSITIVE_INFINITY);
    const items = [...briefing.items]
      .sort((a, b) => rank(a.kind) - rank(b.kind) || timeOf(a.when) - timeOf(b.when))
      .map((i) => ({
        ...i,
        group: i.kind === "added" ? "added" : "day",
        source: i.kind === "added" ? "Added item" : i.source,
      }));
    return json({ ...briefing, items });
  }

  // GET /api/wrist/bears — next game + latest result, fetched live
  // server-side and cached (see getBears).
  if (path === "/api/wrist/bears" && method === "GET") {
    const gate = readGate(req, {});
    if (gate.error) return gate.error;
    const bears = await getBears();
    return json(bears, bears.ok ? 200 : 502);
  }

  // GET /api/wrist/spanish?date=YYYY-MM-DD — the day's phrase.
  if (path === "/api/wrist/spanish" && method === "GET") {
    const gate = readGate(req, {});
    if (gate.error) return gate.error;
    return json({ ok: true, ...spanishOfTheDay((url.searchParams.get("date") || "").trim()) });
  }

  // GET /api/wrist/memos — the owner's recent voice memos.
  if (path === "/api/wrist/memos" && method === "GET") {
    const gate = readGate(req, {});
    if (gate.error) return gate.error;
    const limit = Number(url.searchParams.get("limit") || 20);
    return json({ ok: true, memos: listWristMemos(gate.accountId, Number.isFinite(limit) ? limit : 20) });
  }

  // POST /api/wrist/memo — recording in, transcribed memo stored on
  // the account (and surfaced in the phone app's feed). Multipart or
  // JSON ({ accountId, photon, audioBase64 }) — same dual shape as
  // /api/wrist/ask, for the same reason (see server.ts).
  if (path === "/api/wrist/memo" && method === "POST") {
    let accountId = "";
    let photon = "Prism";
    let raw: Uint8Array | null = null;
    if ((req.headers.get("content-type") || "").includes("application/json")) {
      const body = await readBody(req);
      accountId = String(body.accountId || "").trim();
      photon = String(body.photon || "Prism");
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
      const file = form.get("file") ?? form.get("audio");
      if (file && typeof file !== "string") {
        raw = new Uint8Array(await file.arrayBuffer());
      }
    }
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const gate = wristVoiceGate(accountId, photon);
    if (gate.error) return gate.error;
    if (!raw) return bad("audio recording required", 400);
    if (raw.length === 0) return bad("audio file is empty", 400);
    if (raw.length > 10 * 1024 * 1024) return bad("audio too large", 400);
    if (!speechConfigured()) return notConnected();
    const t = await wristTranscribe(raw);
    if (!t.ok) return json({ ok: false, error: t.error, message: t.message }, t.status === 200 ? 200 : t.status);
    if (!t.text) return json({ ok: false, error: "empty_transcript", message: "I couldn't make out any words in that one. Try again a little closer to the watch." });
    const memo = addWristMemo(accountId, t.text);
    return json({ ok: true, memo, provider: t.provider });
  }

  // POST /api/wrist/say — speak arbitrary short text (the Spanish
  // phrase tap). Body { accountId, photon?, text }.
  if (path === "/api/wrist/say" && method === "POST") {
    const body = await readBody(req);
    const accountId = accountIdFrom(req, body);
    if (!isValidAccountId(accountId)) return bad("accountId required", 400);
    const photon = String(body.photon || "Prism");
    const gate = wristVoiceGate(accountId, photon);
    if (gate.error) return gate.error;
    const text = String(body.text || "").trim();
    if (!text) return bad("text required", 400);
    if (!speechConfigured()) return notConnected();
    const s = await wristSpeak(accountId, photon, text);
    if (!s.ok) return json({ ok: false, error: s.error, message: s.message }, s.status === 200 ? 200 : s.status);
    return json({
      ok: true,
      format: "mp3",
      provider: s.provider,
      voice: s.voiceName,
      spokenText: s.spokenText,
      audio_base64: Buffer.from(s.mp3).toString("base64"),
    });
  }

  // POST /api/wrist/quick/reminder-done — mark the current (earliest
  // due, still open) reminder done. Nothing is marked when none is
  // due; the answer says so.
  if (path === "/api/wrist/quick/reminder-done" && method === "POST") {
    const body = await readBody(req);
    const gate = readGate(req, body);
    if (gate.error) return gate.error;
    const nowIso = new Date().toISOString();
    const due = listReminders(gate.accountId).filter((r) => !r.done && r.remindAt <= nowIso);
    if (!due.length) {
      return json({ ok: true, marked: null, message: "No reminder is due right now." });
    }
    const marked = markReminderDone(gate.accountId, due[0].id);
    return json({ ok: true, marked: marked ? { id: marked.id, text: marked.text } : null });
  }

  // POST /api/wrist/quick/callback — "call me back", left as a note
  // on the owner's own account (a day item + a feed finding). It
  // messages nobody else; his send rules stand.
  if (path === "/api/wrist/quick/callback" && method === "POST") {
    const body = await readBody(req);
    const gate = readGate(req, body);
    if (gate.error) return gate.error;
    const item = createDayItem(gate.accountId, "Call me back", "Requested from your watch", null);
    recordNotifications(gate.accountId, [
      { channel: "wrist", id: item.id, summary: "Call me back — requested from your watch", detail: "" },
    ]);
    return json({ ok: true, item: { id: item.id, title: item.title } });
  }

  return null;
}
