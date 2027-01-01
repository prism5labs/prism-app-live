// The trial at the store level, and the sign-in merge rule (Jan 1, 2027).
//
// Direct-import harness, following test/facts.test.ts: DATA_DIR
// points at a throwaway tmpdir BEFORE any server module is imported,
// so these tests never touch the real app database. Covers what the
// HTTP suite cannot reach: startTrial's one-ever enforcement inside
// the store, the state arithmetic at the day boundary, and
// migrateAccount's trial rule — when two accounts that both trialled
// merge at sign-in, the EARLIER start (and its assistant) governs, so
// a second device can never restart the clock.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-trial-merge-"));
process.env.DATA_DIR = dataDir;

const dbMod = await import("../src/server/db");
const { db, getOrCreateAccount, startTrial, trialState, trialActiveFor } = dbMod;
const { migrateAccount } = await import("../src/server/auth");

const DAY = 24 * 60 * 60 * 1000;

function restamp(acc: string, iso: string): void {
  db.query(`UPDATE accounts SET trial_started_at = ? WHERE id = ?`).run(iso, acc);
}
function trialOf(acc: string) {
  return trialState(getOrCreateAccount(acc));
}

describe("trial store", () => {
  test("startTrial lands once and only once", () => {
    const acc = "testacct-merge-once";
    expect(startTrial(acc, "Prism")).toBe(true);
    expect(startTrial(acc, "Juniper")).toBe(false);
    const t = trialOf(acc);
    expect(t.started).toBe(true);
    expect(t.photon).toBe("Prism");
    expect(t.active).toBe(true);
    expect(t.daysLeft).toBe(14);
  });

  test("the state arithmetic at the boundary", () => {
    const acc = "testacct-merge-edge";
    expect(startTrial(acc, "Prism")).toBe(true);
    // Thirteen days in: still active, one day left.
    restamp(acc, new Date(Date.now() - 13 * DAY).toISOString());
    let t = trialOf(acc);
    expect(t.active).toBe(true);
    expect(t.daysLeft).toBe(1);
    expect(trialActiveFor(getOrCreateAccount(acc), "Prism")).toBe(true);
    expect(trialActiveFor(getOrCreateAccount(acc), "Juniper")).toBe(false);
    // Fourteen days in, to the moment: stopped.
    restamp(acc, new Date(Date.now() - 14 * DAY).toISOString());
    t = trialOf(acc);
    expect(t.active).toBe(false);
    expect(t.daysLeft).toBe(0);
    expect(trialActiveFor(getOrCreateAccount(acc), "Prism")).toBe(false);
    // Started is forever, though: the record of the trial remains.
    expect(t.started).toBe(true);
    expect(t.photon).toBe("Prism");
  });

  test("an account that never trialled reads as never trialled", () => {
    const t = trialOf("testacct-merge-never");
    expect(t).toEqual({
      started: false,
      photon: null,
      startedAt: null,
      endsAt: null,
      daysLeft: 0,
      active: false,
    });
  });
});

describe("trial merge at sign-in", () => {
  test("both sides trialled: the earlier start and its assistant govern", () => {
    const a = "testacct-merge-a";
    const b = "testacct-merge-b";
    expect(startTrial(a, "Prism")).toBe(true);
    restamp(a, "2026-12-01T00:00:00.000Z");
    expect(startTrial(b, "Juniper")).toBe(true);
    restamp(b, "2026-12-20T00:00:00.000Z");
    migrateAccount(b, a);
    const t = trialOf(a);
    expect(t.started).toBe(true);
    expect(t.startedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(t.photon).toBe("Prism");
  });

  test("the earlier start governs whichever direction the merge runs", () => {
    const c = "testacct-merge-c";
    const d = "testacct-merge-d";
    expect(startTrial(c, "Juniper")).toBe(true);
    restamp(c, "2026-12-20T00:00:00.000Z");
    expect(startTrial(d, "Prism")).toBe(true);
    restamp(d, "2026-12-01T00:00:00.000Z");
    migrateAccount(d, c);
    const t = trialOf(c);
    expect(t.startedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(t.photon).toBe("Prism");
  });

  test("only one side trialled: that trial carries over whole", () => {
    const e = "testacct-merge-e";
    const f = "testacct-merge-f";
    getOrCreateAccount(e);
    expect(startTrial(f, "Mabel")).toBe(true);
    restamp(f, "2026-12-10T00:00:00.000Z");
    migrateAccount(f, e);
    const t = trialOf(e);
    expect(t.started).toBe(true);
    expect(t.startedAt).toBe("2026-12-10T00:00:00.000Z");
    expect(t.photon).toBe("Mabel");
    // And the carried trial is still the only one: no restart.
    expect(startTrial(e, "Prism")).toBe(false);
  });

  test("neither side trialled: the merged account can still start", () => {
    const g = "testacct-merge-g";
    const h = "testacct-merge-h";
    getOrCreateAccount(g);
    getOrCreateAccount(h);
    migrateAccount(h, g);
    expect(trialOf(g).started).toBe(false);
    expect(startTrial(g, "Prism")).toBe(true);
  });
});
