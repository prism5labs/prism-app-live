// Edit your own sent message (Dec 23, 2026 nightly).
//
// A message the owner sent could be copied, starred, or lost with
// its whole conversation, but its words could not be fixed: a typo
// meant deleting and retyping, and the retyped message lost the
// original's place in the thread. This module is the pure half of
// editing one of the owner's own messages: it says which messages
// may be edited at all, tidies the replacement words the way the
// chat send path tidies a new message, and reads the discreet
// "edited" marker a saved message carries.
//
// Only the owner's own messages are editable — never a Face's.
// A message must be saved (a real id from the server) before it can
// be edited; an optimistic or still-streaming bubble has nothing on
// the server to change yet. Nothing here touches the DOM, storage,
// or the server; the server keeps its own copy of the same tidying
// rule and the same cap (normalizeEditedMessageText and
// EDITED_MESSAGE_MAX in src/server/db.ts), and it is the server
// that checks the message belongs to the signed-in account, to
// that conversation, and to the owner who sent it.

// The chat send path refuses a message over 4000 characters
// (prepareChat in src/server.ts); an edit is a message's words
// changed, so it lives under the same cap.
export const EDITED_MESSAGE_MAX = 4000;

export type EditableMessage = {
  id?: unknown;
  role?: unknown;
  content?: unknown;
  streaming?: unknown;
  edited_at?: unknown;
  editedAt?: unknown;
} | null | undefined;

// Tidy replacement words the way a new message is tidied on send:
// a string only, trimmed at both ends. The words inside — spacing,
// line breaks — stand exactly as written. Empty when there is
// nothing to save: an edit may not blank a message out.
export function normalizeEditedText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

// Whether replacement words may be saved at all: something there,
// and no longer than a message may be.
export function isValidEditedText(value: unknown): boolean {
  const text = normalizeEditedText(value);
  return text.length > 0 && text.length <= EDITED_MESSAGE_MAX;
}

// Whether this message is one the owner may edit: their own
// (role "user"), already saved (a positive integer id), not a
// still-streaming placeholder, and carrying words to work on.
export function canEditMessage(message: EditableMessage): boolean {
  if (!message || typeof message !== "object") return false;
  if (message.role !== "user") return false;
  if (message.streaming) return false;
  if (typeof message.id !== "number" || !Number.isSafeInteger(message.id) || message.id <= 0) return false;
  return typeof message.content === "string" && message.content.trim().length > 0;
}

// The "edited" marker a saved message carries: the time of its
// last edit, or null when it was never edited. Both spellings are
// read — the server's snake_case row shape and a camelCase shape a
// caller may already hold — and only a non-empty string counts.
export function editedAtForMessage(message: EditableMessage): string | null {
  if (!message || typeof message !== "object") return null;
  const raw = typeof message.edited_at === "string" ? message.edited_at : message.editedAt;
  return typeof raw === "string" && raw.trim() ? raw : null;
}

export function isEditedMessage(message: EditableMessage): boolean {
  return editedAtForMessage(message) !== null;
}
