// Structured memory facts tests (Stage 3, Nov 30, 2026).
//
// DATA_DIR points at a throwaway tmpdir BEFORE any server module is
// imported (config reads it at module load), so these tests never
// touch the real app database. Covers the store semantics the girls
// run — dedupe on normalized text, the 200-fact / 280-char caps,
// exact-then-unique-partial forget — and the remember / forget chat
// tools that ride on them.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, expect } from "bun:test";

const dataDir = mkdtempSync(join(tmpdir(), "prism-facts-test-"));
process.env.DATA_DIR = dataDir;

const dbMod = await import("../src/server/db");
const { addFact, listFacts, deleteFact, forgetFact, MAX_FACTS, MAX_FACT_CHARS } = dbMod;
const { executeTool } = await import("../src/server/tools");

const ACC = "testacct-facts01";
const CAP_ACC = "testacct-facts02";

describe("facts store", () => {
  test("add, dedupe on normalized text, list in order", () => {
    const first = addFact(ACC, "The owner lives in Green Bay.", "chat");
    expect(first.duplicate).toBe(false);
    expect(first.fact?.text).toBe("The owner lives in Green Bay.");
    const again = addFact(ACC, "  the owner lives in green bay ", "settings");
    expect(again.duplicate).toBe(true);
    expect(again.fact?.id).toBe(first.fact?.id);
    expect(listFacts(ACC).length).toBe(1);
  });

  test("text is cleaned and capped at 280 characters", () => {
    const long = "x".repeat(400);
    const r = addFact(ACC, long, "chat");
    expect(r.fact?.text.length).toBe(MAX_FACT_CHARS);
    const empty = addFact(ACC, "   ", "chat");
    expect(empty.fact).toBeNull();
  });

  test("forget: exact match, then unique partial, ambiguity removes nothing", () => {
    addFact(ACC, "The owner's dog is named Wingnut", "chat");
    addFact(ACC, "The owner's cat is named Pixel", "chat");
    const ambiguous = forgetFact(ACC, "owner's");
    expect(ambiguous.ambiguous).toBe(true);
    expect(ambiguous.removed).toBeNull();
    const partial = forgetFact(ACC, "Wingnut");
    expect(partial.removed?.text).toContain("Wingnut");
    const exact = forgetFact(ACC, "the owner's cat is named pixel");
    expect(exact.removed?.text).toContain("Pixel");
    const missing = forgetFact(ACC, "no such fact anywhere");
    expect(missing.removed).toBeNull();
    expect(missing.ambiguous).toBe(false);
  });

  test("delete by id, once", () => {
    const r = addFact(ACC, "A fact to delete", "settings");
    expect(deleteFact(ACC, r.fact!.id)).toBe(true);
    expect(deleteFact(ACC, r.fact!.id)).toBe(false);
    // Another account's delete cannot reach it either.
    const other = addFact(ACC, "Not yours", "settings");
    expect(deleteFact(CAP_ACC, other.fact!.id)).toBe(false);
  });

  test("the 200-fact cap refuses new facts but still reports duplicates", () => {
    let firstId = "";
    for (let i = 0; i < MAX_FACTS; i++) {
      const r = addFact(CAP_ACC, `Cap fact number ${i}`, "chat");
      if (i === 0) firstId = r.fact!.id;
      expect(r.fact).not.toBeNull();
    }
    expect(listFacts(CAP_ACC).length).toBe(MAX_FACTS);
    const over = addFact(CAP_ACC, "One fact too many", "chat");
    expect(over.fact).toBeNull();
    expect(over.capped).toBe(true);
    const dup = addFact(CAP_ACC, "Cap fact number 0", "chat");
    expect(dup.duplicate).toBe(true);
    expect(dup.fact?.id).toBe(firstId);
    expect(dup.capped).toBe(true);
  });
});

describe("remember / forget tools", () => {
  test("remember saves, forget removes, unknown forget says so", async () => {
    const saved = JSON.parse(
      await executeTool(ACC, "remember", { text: "The owner drinks Coke Zero" }),
    );
    expect(saved.ok).toBe(true);
    expect(saved.remembered).toBe("The owner drinks Coke Zero");
    const dup = JSON.parse(
      await executeTool(ACC, "remember", { text: "the owner drinks coke zero." }),
    );
    expect(dup.ok).toBe(true);
    expect(dup.alreadyRemembered).toBe(true);
    const gone = JSON.parse(await executeTool(ACC, "forget", { text: "Coke Zero" }));
    expect(gone.ok).toBe(true);
    expect(gone.forgotten).toBe("The owner drinks Coke Zero");
    const missing = JSON.parse(await executeTool(ACC, "forget", { text: "Coke Zero" }));
    expect(missing.ok).toBe(false);
    expect(missing.error).toBe("not_found");
  });
});
