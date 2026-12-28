// Wrist Prism (Dec 27, 2026) — the watch surface on the server.
//
// Two halves. Unit level: the Zepp frame container the watch's
// recorder writes must re-wrap into a valid Ogg-Opus stream (OggS
// pages, a good CRC, OpusHead first), the Spanish rotation must be
// stable within a day and move across days, the Bears schedule
// parser must pick the last result and the next game out of an
// ESPN-shaped fixture, and speech trimming must stop at a sentence.
// HTTP level: the spawned server with every key blanked — the wrist
// status answers honestly that speech is not connected, and every
// account route refuses a missing or unowning account id.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "prism-wrist-unit-"));

const {
  parseZeppFrames,
  zeppFramesToOgg,
  normalizeToOgg,
  spanishOfTheDay,
  SPANISH_PHRASES,
  parseBearsSchedule,
  trimForSpeech,
  startWristPairing,
  bindWristPairing,
  claimWristPairing,
  normalizePairCode,
  wristTranscribe,
  wristSpeak,
  normalizeSpeechSamples,
  resampleSpeechSamples,
  pcmToMp3,
  SPEECH_SAMPLE_RATE,
  SPEECH_BITRATE_KBPS,
  WRIST_SPEECH_CAP,
} = await import("../src/server/wrist");
const { config } = await import("../src/server/config");
const { buildBriefing, createDayItem } = await import("../src/server/startmyday");
const { createReminder } = await import("../src/server/proactive");

// Build a Zepp container: per packet, 4-byte big-endian length +
// 4 flag bytes + the packet itself.
function zeppContainer(packets: Uint8Array[]): Uint8Array {
  const total = packets.reduce((n, p) => n + 8 + p.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let o = 0;
  for (const p of packets) {
    view.setUint32(o, p.length, false);
    o += 4;
    o += 4; // flags, zero
    out.set(p, o);
    o += p.length;
  }
  return out;
}

describe("wrist unit: Zepp container -> Ogg-Opus", () => {
  const packets = [
    new Uint8Array([0xf8, 0xff, 0xfe]),
    new Uint8Array([0xf8, 0x01, 0x02, 0x03]),
    new Uint8Array([0xf8, 0x09]),
  ];
  const container = zeppContainer(packets);

  test("frames parse back out of the container", () => {
    const frames = parseZeppFrames(container);
    expect(frames.length).toBe(3);
    expect(Array.from(frames[1])).toEqual([0xf8, 0x01, 0x02, 0x03]);
  });

  test("the Ogg stream opens with a valid OpusHead page", () => {
    const ogg = zeppFramesToOgg(packets);
    expect(String.fromCharCode(...ogg.slice(0, 4))).toBe("OggS");
    // First page payload carries the OpusHead packet.
    const headAt = ogg.findIndex((_, i) =>
      String.fromCharCode(...ogg.slice(i, i + 8)) === "OpusHead",
    );
    expect(headAt).toBeGreaterThan(0);
    // Every page's stored CRC matches a recomputation with the CRC
    // field zeroed — the muxer's own checksum, checked independently.
    let offset = 0;
    let pages = 0;
    while (offset < ogg.length) {
      expect(String.fromCharCode(...ogg.slice(offset, offset + 4))).toBe("OggS");
      const segCount = ogg[offset + 26];
      let payloadLen = 0;
      for (let i = 0; i < segCount; i++) payloadLen += ogg[offset + 27 + i];
      const pageLen = 27 + segCount + payloadLen;
      const page = new Uint8Array(ogg.slice(offset, offset + pageLen));
      const stored = new DataView(page.buffer).getUint32(22, true);
      new DataView(page.buffer).setUint32(22, 0, true);
      // Recompute with the same polynomial the Ogg spec fixes.
      let crc = 0;
      const table: number[] = [];
      for (let i = 0; i < 256; i++) {
        let v = i << 24;
        for (let j = 0; j < 8; j++) v = v & 0x80000000 ? ((v << 1) ^ 0x04c11db7) >>> 0 : (v << 1) >>> 0;
        table.push(v >>> 0);
      }
      for (const b of page) crc = (((crc << 8) >>> 0) ^ table[((crc >>> 24) & 0xff) ^ b]) >>> 0;
      expect(crc).toBe(stored);
      offset += pageLen;
      pages++;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
  });

  test("normalizeToOgg converts the container and passes Ogg through", () => {
    const ogg = normalizeToOgg(container);
    expect(ogg).not.toBeNull();
    expect(String.fromCharCode(...ogg!.slice(0, 4))).toBe("OggS");
    const again = normalizeToOgg(ogg!);
    expect(again).toBe(ogg!);
    expect(normalizeToOgg(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("wrist unit: Spanish of the day", () => {
  test("the list is a real rotation, at least four weeks of phrases", () => {
    expect(SPANISH_PHRASES.length).toBeGreaterThanOrEqual(28);
    for (const p of SPANISH_PHRASES) {
      expect(p.es.length).toBeGreaterThan(0);
      expect(p.en.length).toBeGreaterThan(0);
    }
  });

  test("same day, same phrase; next day, the next phrase", () => {
    const a = spanishOfTheDay("2026-12-27");
    const b = spanishOfTheDay("2026-12-27");
    expect(a.es).toBe(b.es);
    const c = spanishOfTheDay("2026-12-28");
    expect(c.es).not.toBe(a.es);
    const idxA = SPANISH_PHRASES.findIndex((p) => p.es === a.es);
    const idxC = SPANISH_PHRASES.findIndex((p) => p.es === c.es);
    expect(idxC).toBe((idxA + 1) % SPANISH_PHRASES.length);
  });
});

describe("wrist unit: Bears schedule parsing", () => {
  const fixture = {
    team: { id: "3", displayName: "Chicago Bears", recordSummary: "12-3" },
    events: [
      {
        date: "2026-12-25T18:00Z",
        name: "Green Bay Packers at Chicago Bears",
        competitions: [
          {
            status: { type: { completed: true, detail: "Final" } },
            competitors: [
              { team: { id: "3", shortDisplayName: "Bears" }, homeAway: "home", score: { displayValue: "21" } },
              { team: { id: "9", shortDisplayName: "Packers" }, homeAway: "away", score: { displayValue: "19" } },
            ],
          },
        ],
      },
      {
        date: "2027-01-03T21:25Z",
        name: "Detroit Lions at Chicago Bears",
        competitions: [
          {
            status: { type: { completed: false, detail: "Sun, January 3rd at 4:25 PM EST" } },
            competitors: [
              { team: { id: "3", shortDisplayName: "Bears" }, homeAway: "home" },
              { team: { id: "8", shortDisplayName: "Lions" }, homeAway: "away" },
            ],
          },
        ],
      },
    ],
  };

  test("last result and next game come out right", () => {
    const parsed = parseBearsSchedule(fixture);
    expect(parsed.team).toBe("Chicago Bears");
    expect(parsed.record).toBe("12-3");
    expect(parsed.last?.name).toBe("vs Packers");
    expect(parsed.last?.score).toBe("Bears 21 – Packers 19");
    expect(parsed.next?.name).toBe("vs Lions");
    expect(parsed.next?.date).toBe("2027-01-03T21:25Z");
  });
});

describe("wrist unit: speech trimming", () => {
  test("short text passes whole; long text stops at a sentence", () => {
    expect(trimForSpeech("Short and sweet.")).toBe("Short and sweet.");
    const long = "First sentence here. " + "More words follow on and on. ".repeat(80);
    const trimmed = trimForSpeech(long, 200);
    expect(trimmed.length).toBeLessThanOrEqual(200);
    expect(trimmed.endsWith(".")).toBe(true);
  });
});

describe("wrist unit: speech encode (Dec 27, 2026 silence failure)", () => {
  // The v145 encode (24 kHz PCM in, 32 kbps) came out of the bundled
  // lamejs as digital silence — mean level -91 dB measured with
  // ffmpeg — which is the total silence the owner heard on the
  // wrist. These tests pin the measured-healthy configuration and
  // the PCM conditioning that decides the delivered loudness.
  const KNOWN_SILENT: [number, number][] = [
    [24000, 32],
    [22050, 24],
    [32000, 32],
  ];

  test("the encode configuration is in the measured-healthy set", () => {
    expect(SPEECH_SAMPLE_RATE).toBe(16000);
    expect(SPEECH_BITRATE_KBPS).toBe(24);
    for (const [rate, br] of KNOWN_SILENT) {
      expect([SPEECH_SAMPLE_RATE, SPEECH_BITRATE_KBPS]).not.toEqual([rate, br]);
    }
  });

  test("the spoken cap is the wrist budget, not the phone's", () => {
    expect(WRIST_SPEECH_CAP).toBe(400);
  });

  test("normalisation lifts a quiet reply to near full scale", () => {
    const quiet = new Int16Array(4800).fill(0);
    for (let i = 0; i < quiet.length; i++) quiet[i] = Math.round(8000 * Math.sin(i / 10));
    const out = normalizeSpeechSamples(quiet);
    let peak = 0;
    for (const s of out) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeGreaterThan(0.85 * 32767);
    expect(peak).toBeLessThanOrEqual(0.9 * 32767);
  });

  test("normalisation never clips a hot reply and leaves silence alone", () => {
    const hot = new Int16Array([30000, -31000, 12345, 0]);
    const out = normalizeSpeechSamples(hot);
    let peak = 0;
    for (const s of out) peak = Math.max(peak, Math.abs(s));
    expect(peak).toBeLessThanOrEqual(0.9 * 32767);
    const silent = normalizeSpeechSamples(new Int16Array([0, 0, 0]));
    expect(Array.from(silent)).toEqual([0, 0, 0]);
  });

  test("normalisation caps the boost at +12 dB", () => {
    const faint = new Int16Array([100, -100, 50]);
    const out = normalizeSpeechSamples(faint);
    expect(Math.abs(out[0])).toBeLessThanOrEqual(400);
  });

  test("resampling 24 kHz to 16 kHz keeps two-thirds of the samples", () => {
    const src = new Int16Array(24000).fill(1000);
    const out = resampleSpeechSamples(src, 24000, 16000);
    expect(out.length).toBe(16000);
    expect(resampleSpeechSamples(src, 24000, 24000).length).toBe(24000);
  });

  test("the encoded MP3 carries the pinned wire format and budget", async () => {
    // Two seconds of loud 24 kHz speech-shaped PCM (a 440 Hz tone at
    // a healthy level), encoded exactly as the say path encodes.
    const seconds = 2;
    const pcm = new Uint8Array(24000 * seconds * 2);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < 24000 * seconds; i++) {
      view.setInt16(i * 2, Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / 24000)), true);
    }
    const mp3 = await pcmToMp3(pcm, 24000);
    // CBR budget: 24 kbps for ~2 s of audio, within a frame or two.
    const expected = (SPEECH_BITRATE_KBPS * 1000 * seconds) / 8;
    expect(mp3.length).toBeGreaterThan(expected * 0.8);
    expect(mp3.length).toBeLessThan(expected * 1.25);
    // First frame header: MPEG-2 Layer III, 24 kbps, 16000 Hz.
    let at = 0;
    if (mp3[0] === 0x49 && mp3[1] === 0x44 && mp3[2] === 0x33) {
      const tagSize = ((mp3[6] & 0x7f) << 21) | ((mp3[7] & 0x7f) << 14) | ((mp3[8] & 0x7f) << 7) | (mp3[9] & 0x7f);
      at = 10 + tagSize;
    }
    expect(mp3[at]).toBe(0xff);
    expect(mp3[at + 1] & 0xe0).toBe(0xe0);
    const versionBits = (mp3[at + 1] >> 3) & 0x3;
    expect(versionBits).toBe(2); // MPEG-2 (LSF)
    const bitrateIdx = (mp3[at + 2] >> 4) & 0xf;
    const rateIdx = (mp3[at + 2] >> 2) & 0x3;
    const mpeg2Bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    const mpeg2Rates = [22050, 24000, 16000];
    expect(mpeg2Bitrates[bitrateIdx]).toBe(SPEECH_BITRATE_KBPS);
    expect(mpeg2Rates[rateIdx]).toBe(SPEECH_SAMPLE_RATE);
  });
});

describe("wrist unit: Gemini model fallback (Dec 27, 2026 field failure)", () => {
  // Production voice rides the free-tier Gemini key alone, and that
  // tier refuses the primary models intermittently (429 quota) or
  // stalls. Each leg must fall back once to its second model before
  // reporting failure. fetch is stubbed by model name in the URL.
  const realFetch = globalThis.fetch;
  const savedConfig = { gemini: config.geminiApiKey, eleven: config.elevenLabsApiKey };
  const MODEL_ENV = ["WRIST_STT_MODEL", "WRIST_STT_FALLBACK_MODEL", "WRIST_TTS_MODEL", "WRIST_TTS_FALLBACK_MODEL"];
  const savedEnv: Record<string, string | undefined> = {};
  // A buffer that normalizeToOgg passes through untouched (OggS magic).
  const oggClip = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3, 4]);
  let calls: string[] = [];

  const jsonRes = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const errRes = (status: number) =>
    jsonRes(status, { error: { code: status, status: "ERR", message: "stubbed provider failure" } });
  const sttOk = (text: string) =>
    jsonRes(200, { candidates: [{ content: { parts: [{ text }] } }] });
  const ttsOk = () => {
    const pcm = new Int16Array(1152); // one silent frame of L16/24 kHz
    return jsonRes(200, {
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: "audio/L16;rate=24000",
                  data: Buffer.from(pcm.buffer).toString("base64"),
                },
              },
            ],
          },
        },
      ],
    });
  };

  beforeAll(() => {
    config.geminiApiKey = "test-key";
    config.elevenLabsApiKey = "";
    for (const k of MODEL_ENV) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterAll(() => {
    globalThis.fetch = realFetch;
    config.geminiApiKey = savedConfig.gemini;
    config.elevenLabsApiKey = savedConfig.eleven;
    for (const k of MODEL_ENV) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  test("transcribe falls back when the primary model answers 429", async () => {
    calls = [];
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("gemini-3-flash-preview")) return errRes(429);
      if (u.includes("gemini-3.1-flash-lite")) return sttOk("the fallback heard that");
      throw new Error(`unexpected URL ${u}`);
    }) as any;
    const r = await wristTranscribe(oggClip);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toBe("the fallback heard that");
    expect(calls.length).toBe(2);
  });

  test("transcribe falls back when the primary request throws (stall/abort)", async () => {
    calls = [];
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("gemini-3-flash-preview")) throw new Error("The operation was aborted");
      if (u.includes("gemini-3.1-flash-lite")) return sttOk("still heard");
      throw new Error(`unexpected URL ${u}`);
    }) as any;
    const r = await wristTranscribe(oggClip);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toBe("still heard");
    expect(calls.length).toBe(2);
  });

  test("transcribe reports the failure when both models refuse", async () => {
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes("gemini-3-flash-preview")) return errRes(429);
      if (u.includes("gemini-3.1-flash-lite")) return errRes(503);
      throw new Error(`unexpected URL ${u}`);
    }) as any;
    const r = await wristTranscribe(oggClip);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("voice_provider_error");
  });

  test("transcribe does not touch the fallback when the primary answers", async () => {
    calls = [];
    globalThis.fetch = (async (url: any) => {
      calls.push(String(url));
      return sttOk("first try");
    }) as any;
    const r = await wristTranscribe(oggClip);
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain("gemini-3-flash-preview");
  });

  test("speak falls back when the primary TTS model answers 503", async () => {
    calls = [];
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("gemini-2.5-flash-preview-tts")) return errRes(503);
      if (u.includes("gemini-3.1-flash-tts-preview")) return ttsOk();
      throw new Error(`unexpected URL ${u}`);
    }) as any;
    const r = await wristSpeak("testacct-fallback00001", "Prism", "Good evening, sir.");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.provider).toBe("gemini");
      expect(r.mp3.length).toBeGreaterThan(0);
    }
    expect(calls.length).toBe(2);
  });

  test("speak reports the failure when both TTS models refuse", async () => {
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes("gemini-2.5-flash-preview-tts")) return errRes(429);
      if (u.includes("gemini-3.1-flash-tts-preview")) return errRes(429);
      throw new Error(`unexpected URL ${u}`);
    }) as any;
    const r = await wristSpeak("testacct-fallback00001", "Prism", "Good evening, sir.");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("voice_provider_error");
  });
});

// --- HTTP level -------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), "prism-wrist-http-"));
const blank: Record<string, string> = {};
for (const key of [
  "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "GEMINI_API_KEY", "GEMINI_BASE_URL",
  "FREE_CODE", "OWNER_EMAILS", "ELEVENLABS_API_KEY",
]) blank[key] = "";

let server: ReturnType<typeof Bun.spawn>;
let base = "";
const STRANGER = "testacct-wriststranger1";

async function call(method: string, path: string, payload?: Record<string, unknown>) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(payload ?? {}) : undefined,
  });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* stays text */ }
  return { status: res.status, body };
}

beforeAll(async () => {
  server = Bun.spawn(["bun", "src/server.ts"], {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, ...blank, DATA_DIR: dataDir, PORT: "0", NODE_ENV: "test" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const reader = (server.stdout as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!base) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`server exited before listening: ${seen}`);
    seen += decoder.decode(value, { stream: true });
    const match = seen.match(/listening on http:\/\/localhost:(\d+)/);
    if (match) base = `http://127.0.0.1:${match[1]}`;
  }
  reader.releaseLock();
});

afterAll(() => {
  server?.kill();
});

describe("wrist HTTP: status and gates", () => {
  test("status answers honestly with no keys set", async () => {
    const r = await call("GET", "/api/wrist/status");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, wrist: true, speechConfigured: false, stt: null, tts: null });
  });

  test("account routes refuse a missing account id", async () => {
    const r = await call("GET", "/api/wrist/bears");
    expect(r.status).toBe(400);
  });

  test("account routes refuse an account that owns nothing", async () => {
    const bears = await call("GET", `/api/wrist/bears?accountId=${STRANGER}`);
    expect(bears.status).toBe(200);
    expect(bears.body.error).toBe("not_owned");
    const memos = await call("GET", `/api/wrist/memos?accountId=${STRANGER}`);
    expect(memos.body.error).toBe("not_owned");
    const spanish = await call("GET", `/api/wrist/spanish?accountId=${STRANGER}&date=2026-12-27`);
    expect(spanish.body.error).toBe("not_owned");
    const callback = await call("POST", "/api/wrist/quick/callback", { accountId: STRANGER });
    expect(callback.body.error).toBe("not_owned");
  });

  test("the memo upload refuses a stranger before any speech work", async () => {
    const form = new FormData();
    form.append("accountId", STRANGER);
    form.append("file", new File([new Uint8Array([1, 2, 3])], "wrist.opus", { type: "audio/ogg" }));
    const res = await fetch(base + "/api/wrist/memo", { method: "POST", body: form });
    const body: any = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe("not_owned");
  });
});

describe("wrist unit: pairing lifecycle", () => {
  const start = startWristPairing;
  const bind = bindWristPairing;
  const claim = claimWristPairing;
  const normalize = normalizePairCode;
  const OWNER = "testacct-wristowner1";

  test("codes are six characters from the unambiguous alphabet", () => {
    const { code } = start();
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(normalize(` ${code.toLowerCase()} `)).toBe(code);
  });

  test("claim before bind is a plain pending", () => {
    const { code } = start();
    expect(claim(code)).toEqual({ status: "pending" });
  });

  test("bind then claim hands over the account id exactly once", () => {
    const { code } = start();
    expect(bind(code, OWNER)).toEqual({ ok: true });
    expect(claim(code)).toEqual({ status: "paired", accountId: OWNER });
    expect(claim(code)).toEqual({ status: "unknown" });
  });

  test("an unknown code binds and claims as unknown", () => {
    const bound = bind("ZZZZZZ", OWNER);
    expect(bound.ok).toBe(false);
    expect(bound.error).toBe("unknown_code");
    expect(claim("ZZZZZZ")).toEqual({ status: "unknown" });
  });

  test("a second account cannot steal a bound code", () => {
    const { code } = start();
    expect(bind(code, OWNER)).toEqual({ ok: true });
    const stolen = bind(code, STRANGER);
    expect(stolen.ok).toBe(false);
    expect(stolen.error).toBe("already_bound");
    // The rightful claim still works afterwards.
    expect(claim(code)).toEqual({ status: "paired", accountId: OWNER });
  });

  test("an expired code is unknown to bind and claim alike", () => {
    const t0 = new Date("2026-12-27T12:00:00.000Z");
    const { code } = start(t0);
    const later = new Date(t0.getTime() + 11 * 60 * 1000);
    const bound = bind(code, OWNER, later);
    expect(bound.ok).toBe(false);
    expect(bound.error).toBe("unknown_code");
    expect(claim(code, later)).toEqual({ status: "unknown" });
  });
});

describe("wrist HTTP: pairing handshake", () => {
  const OWNER = "testacct-wristowner1";

  test("ownership is seeded for the owner account", async () => {
    const { Database } = await import("bun:sqlite");
    const seed = new Database(join(dataDir, "app.db"));
    seed
      .query(`INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, 'photon', 'Prism', ?)`)
      .run(OWNER, new Date().toISOString());
    seed.close();
    expect(true).toBe(true);
  });

  test("start answers a code with no account at all, and claim says pending", async () => {
    const started = await call("POST", "/api/wrist/pair/start", {});
    expect(started.status).toBe(200);
    expect(started.body.ok).toBe(true);
    expect(started.body.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    const claimed = await call("POST", "/api/wrist/pair/claim", { code: started.body.code });
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({ ok: true, paired: false, pending: true });
  });

  test("bind refuses a missing account and an account that owns nothing", async () => {
    const started = await call("POST", "/api/wrist/pair/start", {});
    const missing = await call("POST", "/api/wrist/pair/bind", { code: started.body.code });
    expect(missing.status).toBe(400);
    const stranger = await call("POST", "/api/wrist/pair/bind", { accountId: STRANGER, code: started.body.code });
    expect(stranger.body.error).toBe("not_owned");
    // Neither refusal consumed or bound the code.
    const claimed = await call("POST", "/api/wrist/pair/claim", { code: started.body.code });
    expect(claimed.body).toMatchObject({ ok: true, paired: false, pending: true });
  });

  test("the full cycle over HTTP: bind, claim once, claim again is unknown", async () => {
    const started = await call("POST", "/api/wrist/pair/start", {});
    const code = started.body.code;
    const bound = await call("POST", "/api/wrist/pair/bind", { accountId: OWNER, code: code.toLowerCase() });
    expect(bound.status).toBe(200);
    expect(bound.body.ok).toBe(true);
    const claimed = await call("POST", "/api/wrist/pair/claim", { code });
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({ ok: true, paired: true, accountId: OWNER });
    const again = await call("POST", "/api/wrist/pair/claim", { code });
    expect(again.status).toBe(404);
    expect(again.body.error).toBe("unknown_code");
  });

  test("claim of a code that never existed is a plain unknown", async () => {
    const r = await call("POST", "/api/wrist/pair/claim", { code: "ZZZZZZ" });
    expect(r.status).toBe(404);
    expect(r.body.error).toBe("unknown_code");
  });
});

// The Dec 27, 2026 field failure: TALK recorded, sent, and the watch
// showed a bare "did not answer" — the refusals on the audio paths
// carried their words in `error` only, and the phone service's
// hand-built multipart body never arrived as built. These tests pin
// the two halves of the fix: every refusal carries a `message`, and
// ask/memo accept the JSON shape ({ accountId, photon, audioBase64 })
// the phone service actually sends. This server runs with no speech
// keys, so a well-formed JSON upload from a fully gated owner stops
// at voice_not_connected — the last gate before transcription.
describe("wrist HTTP: ask/memo JSON shape and refusal messages", () => {
  const OWNER = "testacct-wristowner1";
  const AUDIO_B64 = Buffer.from([1, 2, 3, 4]).toString("base64");

  test("the owner account is seeded with Upkeep for the voice gate", async () => {
    const { Database } = await import("bun:sqlite");
    const seed = new Database(join(dataDir, "app.db"));
    const now = new Date().toISOString();
    seed
      .query(
        `INSERT OR IGNORE INTO accounts (id, created_at, upkeep, upkeep_since, free_code, meter_used, meter_month) VALUES (?, ?, 1, ?, 0, 0, ?)`,
      )
      .run(OWNER, now, now, now.slice(0, 7));
    seed.query(`UPDATE accounts SET upkeep = 1 WHERE id = ?`).run(OWNER);
    seed.close();
    expect(true).toBe(true);
  });

  test("refusals carry a message a small client can show", async () => {
    const bears = await call("GET", "/api/wrist/bears");
    expect(bears.status).toBe(400);
    expect(typeof bears.body.message).toBe("string");
    expect(bears.body.message.length).toBeGreaterThan(0);
    const ask = await call("POST", "/api/wrist/ask", {});
    expect(ask.status).toBe(400);
    expect(ask.body.message).toBe(ask.body.error);
  });

  test("JSON ask refuses a stranger at the ownership gate, with words", async () => {
    const r = await call("POST", "/api/wrist/ask", { accountId: STRANGER, audioBase64: AUDIO_B64 });
    expect(r.body.error).toBe("not_owned");
    expect(typeof r.body.message).toBe("string");
  });

  test("JSON ask from the owner with no audio is refused plainly", async () => {
    const r = await call("POST", "/api/wrist/ask", { accountId: OWNER, deferAudio: true });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe("audio recording required");
    expect(r.body.message).toBe("audio recording required");
  });

  test("JSON ask with audio passes the gates to the speech check", async () => {
    const r = await call("POST", "/api/wrist/ask", {
      accountId: OWNER,
      audioBase64: AUDIO_B64,
      deferAudio: true,
    });
    expect(r.status).toBe(200);
    expect(r.body.error).toBe("voice_not_connected");
    expect(typeof r.body.message).toBe("string");
  });

  test("JSON memo follows the same shape", async () => {
    const noAudio = await call("POST", "/api/wrist/memo", { accountId: OWNER });
    expect(noAudio.status).toBe(400);
    expect(noAudio.body.error).toBe("audio recording required");
    const withAudio = await call("POST", "/api/wrist/memo", { accountId: OWNER, audioBase64: AUDIO_B64 });
    expect(withAudio.body.error).toBe("voice_not_connected");
    expect(typeof withAudio.body.message).toBe("string");
  });
});

describe("wrist unit: briefing day scoping (Dec 27, 2026 field failure)", () => {
  // The Day page showed only the owner's own undated "call me back"
  // note: unscoped, an undated added item and every overdue reminder
  // belong to EVERY day. Strict mode is what a neighbouring day gets.
  const ACCT = "wristdaytest1";
  const todayMin = "2026-12-27T06:00:00.000Z";
  const todayMax = "2026-12-28T06:00:00.000Z";
  const tomorrowMin = "2026-12-28T06:00:00.000Z";
  const tomorrowMax = "2026-12-29T06:00:00.000Z";

  createReminder(ACCT, "Overdue reminder from yesterday", "2026-12-26T15:00:00.000Z");
  createReminder(ACCT, "Tomorrow reminder", "2026-12-28T15:00:00.000Z");
  createDayItem(ACCT, "Call me back", "Requested from your watch", null);
  createDayItem(ACCT, "Dated note for tomorrow", null, "2026-12-28T18:00:00.000Z");

  test("today keeps the catch-up behaviour (overdue + undated included)", async () => {
    const b = await buildBriefing(ACCT, todayMin, todayMax, "2026-12-27");
    const titles = b.items.map((i) => i.title);
    expect(titles).toContain("Overdue reminder from yesterday");
    expect(titles).toContain("Call me back");
    expect(titles).not.toContain("Tomorrow reminder");
    expect(titles).not.toContain("Dated note for tomorrow");
  });

  test("a neighbouring day is scoped to its own window", async () => {
    const b = await buildBriefing(ACCT, tomorrowMin, tomorrowMax, "2026-12-28", { strictWindow: true });
    const titles = b.items.map((i) => i.title);
    expect(titles).toContain("Tomorrow reminder");
    expect(titles).toContain("Dated note for tomorrow");
    expect(titles).not.toContain("Overdue reminder from yesterday");
    expect(titles).not.toContain("Call me back");
  });
});
