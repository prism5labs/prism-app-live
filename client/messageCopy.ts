// Copy a message (Dec 19, 2026 nightly).
//
// A conversation's messages could be starred by long press, sent on
// by exporting the whole thread, or re-read — but one message's words
// could not be taken anywhere: no copy action existed, so the owner
// had to select text by hand on a phone or retype it. This module is
// the pure half of copying one message: given a message in any shape
// the client holds it, it gives back the plain text that belongs on
// the clipboard, and given a clipboard-like writer (and a fallback
// writer) it puts that text there. No DOM of its own, no storage, no
// server: copying stores nothing and sends nothing.
//
// What a message's content can be, in this codebase: a plain string
// (every saved and optimistic thread message), or — at the provider
// boundary — a list of content blocks where only the text blocks are
// words a reader ever saw. Internal markup is not part of a message:
// anything that looks like an HTML tag or comment is stripped, and
// the common HTML entities are read back as the characters they stand
// for, because the clipboard wants the words as written, not the
// escaped form the page needed.

export type CopyableMessage = {
  content?: unknown;
} | string | null | undefined;

type ContentBlockLike = { type?: unknown; text?: unknown };

// The text blocks of a provider-style content list, in order. Blocks
// that are not text (tool calls, images, anything else) carry no
// reader-visible words, so they contribute nothing.
function textFromBlocks(blocks: readonly unknown[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (typeof block === "string") { parts.push(block); continue; }
    const b = block as ContentBlockLike | null;
    if (b && b.type === "text" && typeof b.text === "string") parts.push(b.text);
  }
  return parts.join("");
}

// The raw words of a message before tidying: a string stands as it
// is, a content list gives its text blocks, anything else is empty.
function rawMessageText(message: CopyableMessage): string {
  if (typeof message === "string") return message;
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return textFromBlocks(content);
  return "";
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": "\"",
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

// One message's plain text, ready for the clipboard: line endings
// unified, HTML comments and tags removed (their inner words stay),
// the common entities read as characters, stray control characters
// (other than line breaks and tabs) dropped, and the whole trimmed
// at both ends. The words themselves — spacing inside a line, blank
// lines between paragraphs — are preserved exactly.
export function copyableTextForMessage(message: CopyableMessage): string {
  let text = rawMessageText(message);
  if (!text) return "";
  text = text.replace(/\r\n?/g, "\n");
  text = text.replace(/<!--[\s\S]*?-->/g, "");
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  text = text.replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => HTML_ENTITIES[m] || m);
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return text.trim();
}

// Whether a message has anything worth copying at all — the caller
// shows no copy action for a message with no words (a still-streaming
// reply that has not landed yet, for instance).
export function hasCopyableText(message: CopyableMessage): boolean {
  return copyableTextForMessage(message).length > 0;
}

export type ClipboardWriter = { writeText: (text: string) => Promise<void> };
export type FallbackWriter = (text: string) => boolean | Promise<boolean>;

// Put text on the clipboard: the async clipboard first, the caller's
// fallback (a hidden textarea and execCommand, supplied by the page
// code that owns the DOM) when the clipboard is missing or refuses —
// non-secure contexts and older browsers refuse. True only when one
// of them actually took the text, so the caller never claims a copy
// that did not happen. Empty text is never written.
export async function writeTextToClipboard(
  text: string,
  clipboard?: ClipboardWriter | null,
  fallback?: FallbackWriter | null,
): Promise<boolean> {
  if (!text) return false;
  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the fallback writer.
    }
  }
  if (fallback) {
    try {
      return !!(await fallback(text));
    } catch {
      return false;
    }
  }
  return false;
}

// Copy one message end to end, as the page calls it: extract the
// plain text, then write it. False when the message had no words or
// no writer would take them.
export async function copyMessageText(
  message: CopyableMessage,
  clipboard?: ClipboardWriter | null,
  fallback?: FallbackWriter | null,
): Promise<boolean> {
  const text = copyableTextForMessage(message);
  if (!text) return false;
  return writeTextToClipboard(text, clipboard, fallback);
}
