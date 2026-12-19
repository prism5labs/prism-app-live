// Copy a message (Dec 19, 2026 nightly): the pure copy helper is
// exercised whole — extraction from every message shape the client
// holds, markup stripping, entity reading, and the clipboard /
// fallback writer order — and the wiring in client/main.ts and
// public/styles.css is checked at the source, the house pattern for
// client wiring. No server, no network, no real clipboard.

import { describe, test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  copyableTextForMessage,
  hasCopyableText,
  writeTextToClipboard,
  copyMessageText,
} from "../client/messageCopy";

describe("copy a message: extracting the plain text", () => {
  test("a plain string message copies as it was written", () => {
    expect(copyableTextForMessage({ content: "First line.\nSecond line." })).toBe("First line.\nSecond line.");
    expect(copyableTextForMessage("a bare string")).toBe("a bare string");
    expect(copyableTextForMessage({ content: "  padded  " })).toBe("padded");
  });

  test("line endings are unified and paragraph spacing is kept", () => {
    expect(copyableTextForMessage({ content: "a\r\nb\rc" })).toBe("a\nb\nc");
    expect(copyableTextForMessage({ content: "one\n\n\ntwo" })).toBe("one\n\n\ntwo");
  });

  test("internal markup is stripped and its words stay", () => {
    expect(copyableTextForMessage({ content: "<p>Hello <b>there</b></p>" })).toBe("Hello there");
    expect(copyableTextForMessage({ content: "keep <!-- a note --> this" })).toBe("keep  this");
    expect(copyableTextForMessage({ content: "a<br>b" })).toBe("ab");
    // Words that merely contain an angle bracket are not markup.
    expect(copyableTextForMessage({ content: "2 < 3 and 5 > 4" })).toBe("2 < 3 and 5 > 4");
  });

  test("entities are read back as the characters they stand for", () => {
    expect(copyableTextForMessage({ content: "Fish &amp; Chips &lt;3&quot;" })).toBe("Fish & Chips <3\"");
    expect(copyableTextForMessage({ content: "it&#39;s&nbsp;fine" })).toBe("it's fine");
    expect(copyableTextForMessage({ content: "an &unknown; entity stays" })).toBe("an &unknown; entity stays");
  });

  test("provider content blocks give their text blocks only, in order", () => {
    const message = {
      content: [
        { type: "text", text: "First " },
        { type: "tool_use", name: "search", input: {} },
        { type: "text", text: "second." },
        { type: "image", source: {} },
      ],
    };
    expect(copyableTextForMessage(message)).toBe("First second.");
  });

  test("messages without words have nothing to copy, never a crash", () => {
    expect(copyableTextForMessage(null)).toBe("");
    expect(copyableTextForMessage(undefined)).toBe("");
    expect(copyableTextForMessage({})).toBe("");
    expect(copyableTextForMessage({ content: 42 })).toBe("");
    expect(copyableTextForMessage({ content: "   \n  " })).toBe("");
    expect(hasCopyableText({ content: "" })).toBe(false);
    expect(hasCopyableText({ content: "words" })).toBe(true);
  });

  test("stray control characters are dropped, tabs and breaks kept", () => {
    expect(copyableTextForMessage({ content: "a\u0007b\tc\nd" })).toBe("ab\tc\nd");
  });
});

describe("copy a message: putting the text on the clipboard", () => {
  test("the async clipboard is tried first and the fallback is left alone", async () => {
    const written: string[] = [];
    let fallbackCalls = 0;
    const ok = await writeTextToClipboard(
      "hello",
      { writeText: async (t) => { written.push(t); } },
      () => { fallbackCalls += 1; return true; },
    );
    expect(ok).toBe(true);
    expect(written).toEqual(["hello"]);
    expect(fallbackCalls).toBe(0);
  });

  test("a refusing clipboard falls back, and the fallback's word decides", async () => {
    const refusing = { writeText: async () => { throw new Error("denied"); } };
    expect(await writeTextToClipboard("hi", refusing, () => true)).toBe(true);
    expect(await writeTextToClipboard("hi", refusing, () => false)).toBe(false);
    expect(await writeTextToClipboard("hi", refusing, async () => true)).toBe(true);
  });

  test("no clipboard at all uses the fallback; no writer at all fails plainly", async () => {
    expect(await writeTextToClipboard("hi", null, (t) => t === "hi")).toBe(true);
    expect(await writeTextToClipboard("hi", null, null)).toBe(false);
    expect(await writeTextToClipboard("hi")).toBe(false);
  });

  test("empty text is never written, and a throwing fallback fails plainly", async () => {
    let calls = 0;
    const ok = await writeTextToClipboard("", { writeText: async () => { calls += 1; } }, () => { calls += 1; return true; });
    expect(ok).toBe(false);
    expect(calls).toBe(0);
    expect(await writeTextToClipboard("hi", null, () => { throw new Error("no"); })).toBe(false);
  });

  test("copyMessageText extracts and writes in one step", async () => {
    const written: string[] = [];
    const clipboard = { writeText: async (t: string) => { written.push(t); } };
    expect(await copyMessageText({ content: "<p>Words &amp; more</p>" }, clipboard)).toBe(true);
    expect(written).toEqual(["Words & more"]);
    expect(await copyMessageText({ content: "" }, clipboard)).toBe(false);
    expect(written).toHaveLength(1);
  });
});

describe("copy a message: the thread view is wired at the source", () => {
  test("main.ts carries the copy button, the action, and the feedback", () => {
    const main = readFileSync(join(import.meta.dir, "..", "client", "main.ts"), "utf8");
    expect(main).toContain('from "./messageCopy"');
    expect(main).toContain('data-action="copy-message"');
    expect(main).toContain("data-message-index");
    expect(main).toContain('action === "copy-message"');
    expect(main).toContain("copyThreadMessage");
    expect(main).toContain("navigator.clipboard");
    expect(main).toContain('execCommand("copy")');
    expect(main).toContain('"Copied."');
    // The button's tap must never start the long-press star.
    expect(main).toContain('closest?.(".msg-copy")');
    // The words are looked up at tap time, never embedded in markup:
    // no copy button attribute carries message text.
    expect(main).not.toContain("data-copy-text");
    const styles = readFileSync(join(import.meta.dir, "..", "public", "styles.css"), "utf8");
    expect(styles).toContain(".msg-copy");
  });
});
