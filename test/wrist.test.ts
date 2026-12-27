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
} = await import("../src/server/wrist");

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
