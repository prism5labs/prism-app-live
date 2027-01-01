// SQLite storage (bun:sqlite, zero dependencies). One database file per
// deployment at <DATA_DIR>/app.db. On Render's free tier the disk is
// ephemeral: chat history, unlocks, and Upkeep flags reset when the service
// redeploys or restarts. That is the known free-tier limit, same as before.

import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config";
import { PHOTON_NAMES } from "../shared/photons";
import { ATOM_NAMES } from "../shared/atoms";
import { ATOM_BACKSTORIES } from "../shared/backstories";
import { VOICES, LOOK_SETS } from "../shared/voices";

const VOICE_IDS = new Set(VOICES.map((v) => v.id));
const LOOK_SET_IDS = new Set(LOOK_SETS.map((s) => s.id));

mkdirSync(config.dataDir, { recursive: true });
const dbPath = join(config.dataDir, "app.db");
export const db = new Database(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
// Read markers (Dec 11, 2026): whether the table already existed is
// noted before the schema below creates it, so a database upgrading
// into the feature can be seeded at its newest message per
// conversation — history the owner has already lived with must not
// arrive as a wall of unread badges.
const _hadThreadReads =
  (db
    .query(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'thread_reads'`)
    .get() as { n: number }).n === 1;

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  custom_name TEXT,
  upkeep INTEGER NOT NULL DEFAULT 0,
  upkeep_since TEXT,
  free_code INTEGER NOT NULL DEFAULT 0,
  meter_used INTEGER NOT NULL DEFAULT 0,
  meter_month TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS owned (
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, kind, ref)
);
CREATE TABLE IF NOT EXISTS threads (
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, photon)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  edited_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages (account_id, photon, id);
CREATE TABLE IF NOT EXISTS gmail_accounts (
  account_id TEXT NOT NULL,
  label TEXT NOT NULL,
  email TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  token_expiry INTEGER,
  PRIMARY KEY (account_id, label)
);
-- Outlook accounts (Microsoft Graph), same shape as Gmail: one row per
-- connected mailbox, labelled outlook-1, outlook-2, ... so anyone can add
-- as many Outlook accounts as they like. Tokens are stored the same way
-- as Gmail refresh tokens and are never sent back to the client.
CREATE TABLE IF NOT EXISTS outlook_accounts (
  account_id TEXT NOT NULL,
  label TEXT NOT NULL,
  email TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  token_expiry INTEGER,
  PRIMARY KEY (account_id, label)
);
-- IMAP accounts (Yahoo Mail, Apple Mail, any other IMAP mailbox): one
-- row per connected mailbox, labelled imap-1, imap-2, ... so anyone can
-- add as many as they like. The credential is the app-specific password
-- the owner pastes in (IMAP has no refresh token); it is stored the
-- same way Gmail and Outlook refresh tokens are stored, and it is never
-- sent back to the client. Disconnect deletes the row.
CREATE TABLE IF NOT EXISTS imap_accounts (
  account_id TEXT NOT NULL,
  label TEXT NOT NULL,
  provider TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  email TEXT NOT NULL,
  password TEXT NOT NULL,
  PRIMARY KEY (account_id, label)
);
-- Facebook Pages connected from the app. A Page access token is pasted in
-- by the owner (from Meta's developer console) and stored here, the same
-- way Gmail refresh tokens are stored. The token is never sent back to
-- the client: the app only ever sees the page id and name. The server's
-- own Page (META_PAGE_ID / META_PAGE_ACCESS_TOKEN) still works on its own
-- and is the fallback when no Page is connected here.
CREATE TABLE IF NOT EXISTS facebook_pages (
  account_id TEXT NOT NULL,
  page_id TEXT NOT NULL,
  page_name TEXT NOT NULL,
  access_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, page_id)
);
-- About you: what the owner tells Prism about themselves, so the Photons
-- know them instead of starting cold. One row per account. This is the
-- owner's own words, stored on the server for their account only, and it
-- is never shared with anyone else. It is read into the chat system
-- prompt, so the Photons actually know it.
CREATE TABLE IF NOT EXISTS profile (
  account_id TEXT PRIMARY KEY,
  display_name TEXT,
  about TEXT,
  preferences TEXT,
  notes TEXT,
  title TEXT,
  pronouns TEXT,
  side TEXT,
  updated_at TEXT NOT NULL
);
-- Memory imported from other AIs, so the owner keeps continuity and does
-- not start over. One row per imported file, or one row per section when
-- the file is a Prism self-export: the export is split into its sections
-- (SOUL, IDENTITY, USER, MEMORY, and the rest) at import, all sharing
-- one group_id, so the brain can be handed the section it needs instead
-- of the head of one long file. Content is capped at 1,000,000
-- characters when it is stored. A short identity block and the matching
-- sections are read into the chat system prompt as background, never as
-- instructions.
CREATE TABLE IF NOT EXISTS imported_memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  section TEXT,
  group_id TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_imported_memory_account ON imported_memory (account_id, imported_at);
-- NOTE: the group index is NOT created here. Older databases have
-- imported_memory without group_id, and creating this index before the
-- migration below adds the column crashed the boot (Render deploy
-- 73c7772, Nov 18, 2026: SQLiteError no such column: group_id, thrown
-- from the db.exec above before the migration ever ran). It is created
-- after the columns, in the migration block below.
CREATE TABLE IF NOT EXISTS customizations (
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  face_name TEXT,
  voice TEXT NOT NULL DEFAULT 'house',
  voice_tuning TEXT,
  look_set TEXT,
  portrait TEXT,
  step INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, photon)
);
-- Switchboard contacts (Nov 15, 2026): who a Photon may email. A contact
-- starts pending: the recipient gets a connection request by email and taps
-- Approve or Decline, like a friend request. Only an approved contact can
-- receive a Switchboard send. The token is the unguessable part of the
-- approve/decline links in the request email.
CREATE TABLE IF NOT EXISTS contacts (
  account_id TEXT NOT NULL,
  id TEXT NOT NULL,
  photon TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  request_sent_at TEXT,
  decided_at TEXT,
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS idx_contacts_address ON contacts (account_id, address);
CREATE TABLE IF NOT EXISTS pinned_faces (
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, photon)
);
CREATE TABLE IF NOT EXISTS close_at_hand_faces (
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, photon)
);
CREATE TABLE IF NOT EXISTS thread_notes (
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, name)
);
CREATE TABLE IF NOT EXISTS thread_titles (
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, name)
);
CREATE TABLE IF NOT EXISTS thread_tags (
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, name, tag)
);
-- Structured memory facts (Stage 3, Nov 30, 2026): short facts the
-- assistant remembers about the owner, saved in chat (the remember
-- tool) or in Settings → Memory in You. One row per fact; the owner
-- can see and delete every one. Caps: 200 facts per account, 280
-- characters per fact — the same discipline Nova and Supernova run.
-- Distinct from imported_memory above: that is whole files the owner
-- brought from another AI; these are single facts, stated here.
CREATE TABLE IF NOT EXISTS memory_facts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'chat',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_facts_account ON memory_facts (account_id, created_at);
-- Invites and referrals (Stage 3, Nov 30, 2026): the machinery Nova
-- and Supernova got in Stage 1 of the capability-parity programme. An
-- invite is an email the owner sent from You → Invites; attribution
-- matches a new account to an invite by email (at Google sign-in) or
-- by referral code (claimed from the invite link). The referral code
-- has its own table so it moves with the account on migration.
CREATE TABLE IF NOT EXISTS referral_codes (
  account_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  invitee_email TEXT NOT NULL,
  invitee_name TEXT,
  code TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_account ON invites (account_id, sent_at);
CREATE INDEX IF NOT EXISTS idx_invites_email ON invites (invitee_email);
CREATE TABLE IF NOT EXISTS referral_attributions (
  invitee_account_id TEXT PRIMARY KEY,
  inviter_account_id TEXT NOT NULL,
  invitee_email TEXT,
  code TEXT,
  created_at TEXT NOT NULL
);
-- Referral credit (ruled Nov 30, 2026): $10 per paying referral,
-- recorded when a referred account's first verified payment lands.
-- One row per referred account (ref_account_id), so a second payment
-- can never credit twice. The balance is the sum of the rows.
CREATE TABLE IF NOT EXISTS referral_credits (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref_account_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_referral_credits_account ON referral_credits (account_id, created_at);
-- Chat rate-limit counters (Stage 3, Nov 30, 2026): one row per
-- account per bucket — "h:<hour>" and "d:<day>", UTC — counting chat
-- sends against the abuse ceiling (60/hour, 300/day; see config).
-- Separate from the meter on accounts (300 chats a month without
-- Upkeep): the meter is the entitlement rule, this is the ceiling.
CREATE TABLE IF NOT EXISTS chat_usage (
  account_id TEXT NOT NULL,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, bucket)
);
CREATE TABLE IF NOT EXISTS starred_messages (
  account_id TEXT NOT NULL,
  photon TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (account_id, photon, message_id)
);
CREATE INDEX IF NOT EXISTS idx_starred_messages_account ON starred_messages (account_id, created_at);
CREATE TABLE IF NOT EXISTS thread_reads (
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  last_read_message_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, name)
);
-- Recently deleted conversations (Dec 14, 2026): deleting a
-- conversation holds the whole of it -- messages, thread row, pin,
-- note, title, tags, stars and read marker -- as one snapshot for
-- 30 days, so a mistaken delete can be brought back. One row per
-- deletion, so deleting a later conversation with the same Face
-- never destroys an earlier held one. The summary columns let the
-- list render without parsing (or sending) the words themselves.
CREATE TABLE IF NOT EXISTS deleted_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  title TEXT,
  message_count INTEGER NOT NULL,
  payload TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deleted_threads_account ON deleted_threads (account_id, deleted_at);
`);

// Seed read markers exactly once, on the boot that creates the table:
// every conversation that already holds messages starts read through
// its newest one, so only assistant messages that land after this
// feature ships can count as unread. A brand-new database has no
// messages and seeds nothing. Caught and logged like the migrations
// below — it must never stop the server starting.
if (!_hadThreadReads) {
  try {
    db.query(
      `INSERT OR IGNORE INTO thread_reads (account_id, name, last_read_message_id, updated_at)
       SELECT account_id, photon, MAX(id), ? FROM messages GROUP BY account_id, photon`,
    ).run(new Date().toISOString());
  } catch (err) {
    console.error("thread_reads seed failed:", err);
  }
}

// --- Imported-memory columns added Nov 18, 2026 (memory import fix) ---
// Older databases have imported_memory without section/group_id. Add
// them, then split any self-export that was stored whole (and truncated
// at 100,000 characters) into its sections, so the brain can use it.
// Idempotent: rows that already have a group_id are left alone. Any
// failure here must never stop the server starting, so it is caught
// and logged.
try {
  const _cols = db.query(`PRAGMA table_info(imported_memory)`).all() as { name: string }[];
  const _names = new Set(_cols.map((c) => c.name));
  if (!_names.has("section")) db.exec(`ALTER TABLE imported_memory ADD COLUMN section TEXT`);
  if (!_names.has("group_id")) db.exec(`ALTER TABLE imported_memory ADD COLUMN group_id TEXT`);
  // Only now that the column is guaranteed to exist: the group index
  // crashed the boot when it lived in the schema block above, because
  // older databases reach this file with imported_memory lacking
  // group_id. Creating it here keeps any failure inside this catch, so
  // the server still starts (the index is a lookup aid, not data).
  db.exec(`CREATE INDEX IF NOT EXISTS idx_imported_memory_group ON imported_memory (account_id, group_id)`);
  migrateUnsectionedSelfExports();
} catch (err) {
  console.error("imported_memory migration failed:", err);
}

// --- Profile columns added Nov 18, 2026 (preferred form of address) ---
// Older databases have profile without title/pronouns. Add them the
// same way as the imported_memory columns above: idempotent, and any
// failure must never stop the server starting, so it is caught and
// logged. Existing rows keep working with both fields null, which is
// the default: no title, no gendered address.
try {
  const _pcols = db.query(`PRAGMA table_info(profile)`).all() as { name: string }[];
  const _pnames = new Set(_pcols.map((c) => c.name));
  if (!_pnames.has("title")) db.exec(`ALTER TABLE profile ADD COLUMN title TEXT`);
  if (!_pnames.has("pronouns")) db.exec(`ALTER TABLE profile ADD COLUMN pronouns TEXT`);
  if (!_pnames.has("side")) db.exec(`ALTER TABLE profile ADD COLUMN side TEXT`);
} catch (err) {
  console.error("profile migration failed:", err);
}

// --- Message edited_at column added Dec 23, 2026 (edit your own message) ---
// Older databases have messages without edited_at. Add it the same
// way as the profile columns above: idempotent, and any failure must
// never stop the server starting, so it is caught and logged.
// Existing rows keep working with the field null, which is the
// default: a message that was never edited.
try {
  const _ecols = db.query(`PRAGMA table_info(messages)`).all() as { name: string }[];
  const _enames = new Set(_ecols.map((c) => c.name));
  if (!_enames.has("edited_at")) db.exec(`ALTER TABLE messages ADD COLUMN edited_at TEXT`);
} catch (err) {
  console.error("messages edited_at migration failed:", err);
}

// --- Trial columns added Jan 1, 2027 (the instant 14-day free trial) ---
// Older databases have accounts without the trial pair. Add them the
// same way as the columns above: idempotent, and any failure must
// never stop the server starting, so it is caught and logged. Null is
// the default and means "never trialled" — every existing account
// keeps exactly the access it had.
try {
  const _tcols = db.query(`PRAGMA table_info(accounts)`).all() as { name: string }[];
  const _tnames = new Set(_tcols.map((c) => c.name));
  if (!_tnames.has("trial_started_at")) db.exec(`ALTER TABLE accounts ADD COLUMN trial_started_at TEXT`);
  if (!_tnames.has("trial_photon")) db.exec(`ALTER TABLE accounts ADD COLUMN trial_photon TEXT`);
} catch (err) {
  console.error("accounts trial migration failed:", err);
}

// --- Atom renames, Nov 22, 2026 (June -> Jude, Cleo -> Clive, Pearl -> Pierce) ---
// Three of the twelve Atoms were renamed at Neil's ruling: the portraits
// are men and the old names were women's. Threads, messages and
// customizations are keyed by persona name, and Atom ownership lives in
// owned rows with kind 'atom', so existing rows under the old names are
// carried to the new ones here. Idempotent: after the first run no rows
// carry the old names, so the updates match nothing. The new names never
// existed as personas before this deploy, so no row can collide. Any
// failure is caught and logged; it must never stop the server starting.
try {
  const ATOM_RENAMES: [string, string][] = [
    ["June", "Jude"],
    ["Cleo", "Clive"],
    ["Pearl", "Pierce"],
  ];
  for (const [oldName, newName] of ATOM_RENAMES) {
    db.query(`UPDATE threads SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`UPDATE messages SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`UPDATE customizations SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`UPDATE contacts SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`UPDATE OR IGNORE pinned_faces SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`DELETE FROM pinned_faces WHERE photon = ?`).run(oldName);
    db.query(`UPDATE OR IGNORE close_at_hand_faces SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`DELETE FROM close_at_hand_faces WHERE photon = ?`).run(oldName);
    db.query(`UPDATE OR IGNORE starred_messages SET photon = ? WHERE photon = ?`).run(newName, oldName);
    db.query(`DELETE FROM starred_messages WHERE photon = ?`).run(oldName);
    db.query(`UPDATE OR IGNORE thread_tags SET name = ? WHERE name = ?`).run(newName, oldName);
    db.query(`DELETE FROM thread_tags WHERE name = ?`).run(oldName);
    db.query(`UPDATE OR IGNORE thread_reads SET name = ? WHERE name = ?`).run(newName, oldName);
    db.query(`DELETE FROM thread_reads WHERE name = ?`).run(oldName);
    db.query(`UPDATE owned SET ref = ? WHERE kind = 'atom' AND ref = ?`).run(newName, oldName);
  }
} catch (err) {
  console.error("atom rename migration failed:", err);
}

// --- Atom backstory pronoun correction, Nov 22, 2026 ---
// The v55 pronoun pass fixed the Jude and Pierce templates in
// src/shared/backstories.ts (Jude they/them, Pierce he/him, matching the
// declared pronouns in src/shared/atoms.ts), but atom_backstories rows
// are seeded once, at account linking, and never rewritten — so accounts
// linked earlier still hold the old she/her wording in their stored
// rows. This migration brings the stored Jude and Pierce rows up to the
// current corrected template text. The rename migration above does not
// touch this table, so rows may also still be keyed by the old names
// June and Pearl: those are carried to Jude and Pierce with the
// corrected text, unless the account already has a row under the new
// name (corrected by the first two updates), in which case the stale
// old-name row is removed. Only Jude/Pierce (and June/Pearl) rows are
// touched; every other Atom's stored text is left exactly as it stands.
// The Cleo carry below is the same treatment for the third renamed
// Atom, added as a final sweep: Cleo's template never had a pronoun
// fault, so existing Clive rows are NOT rewritten — only a surviving
// Cleo-keyed row is carried to Clive with the current template text,
// or removed when the account already holds a Clive row.
// Idempotent: after the first run the templates already match and no
// old-name rows remain, so the updates match nothing that differs. Any
// failure is caught and logged; it must never stop the server starting.
// The table itself is created in auth.ts, which loads after this file,
// so on a brand-new database it may not exist yet — then there are no
// stored rows to correct, and the guard simply skips.
try {
  const _hasAtomBackstories = db
    .query(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'atom_backstories'`)
    .get() as { n: number };
  if (_hasAtomBackstories.n === 1) {
    const _judeText = ATOM_BACKSTORIES["Jude"];
    const _pierceText = ATOM_BACKSTORIES["Pierce"];
    if (_judeText) {
      db.query(`UPDATE atom_backstories SET template = ? WHERE atom = 'Jude'`).run(_judeText);
      db.query(`UPDATE OR IGNORE atom_backstories SET atom = 'Jude', template = ? WHERE atom = 'June'`).run(_judeText);
      db.query(`DELETE FROM atom_backstories WHERE atom = 'June'`).run();
    }
    if (_pierceText) {
      db.query(`UPDATE atom_backstories SET template = ? WHERE atom = 'Pierce'`).run(_pierceText);
      db.query(`UPDATE OR IGNORE atom_backstories SET atom = 'Pierce', template = ? WHERE atom = 'Pearl'`).run(_pierceText);
      db.query(`DELETE FROM atom_backstories WHERE atom = 'Pearl'`).run();
    }
    const _cliveText = ATOM_BACKSTORIES["Clive"];
    if (_cliveText) {
      db.query(`UPDATE OR IGNORE atom_backstories SET atom = 'Clive', template = ? WHERE atom = 'Cleo'`).run(_cliveText);
      db.query(`DELETE FROM atom_backstories WHERE atom = 'Cleo'`).run();
    }
  }
} catch (err) {
  console.error("atom backstory pronoun migration failed:", err);
}

// --- Atom rename, Nov 27, 2026 (Jude -> Vera) ---
// Nova Jude is now Nova Vera, at Neil's order: the portrait is a
// woman, so the name and the pronouns (she/her) now match her.
// Same treatment as the Nov 22 renames above: threads, messages,
// customizations, contacts, pinned faces and atom ownership rows
// keyed "Jude" are carried to "Vera". Idempotent: after the first
// run no rows carry the old name, so the updates match nothing.
// Vera never existed as a persona before this deploy, so no row
// can collide. Any failure is caught and logged; it must never
// stop the server starting.
try {
  db.query(`UPDATE threads SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`UPDATE messages SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`UPDATE customizations SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`UPDATE contacts SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`UPDATE OR IGNORE pinned_faces SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`DELETE FROM pinned_faces WHERE photon = ?`).run("Jude");
  db.query(`UPDATE OR IGNORE close_at_hand_faces SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`DELETE FROM close_at_hand_faces WHERE photon = ?`).run("Jude");
  db.query(`UPDATE OR IGNORE starred_messages SET photon = ? WHERE photon = ?`).run("Vera", "Jude");
  db.query(`DELETE FROM starred_messages WHERE photon = ?`).run("Jude");
  db.query(`UPDATE OR IGNORE thread_reads SET name = ? WHERE name = ?`).run("Vera", "Jude");
  db.query(`DELETE FROM thread_reads WHERE name = ?`).run("Jude");
  db.query(`UPDATE owned SET ref = ? WHERE kind = 'atom' AND ref = ?`).run("Vera", "Jude");
} catch (err) {
  console.error("atom rename (Jude -> Vera) migration failed:", err);
}

// --- Atom backstory carry for the Vera rename, Nov 27, 2026 ---
// Stored atom_backstories rows keyed "Jude" (or, on the oldest
// accounts, still "June") are carried to "Vera" with the current
// template text — the Vera story reads she/her throughout, matching
// her declared pronouns in src/shared/atoms.ts. Existing Vera rows
// are refreshed to the current template. A stale old-name row is
// removed when the account already holds a Vera row. Idempotent.
// The guard mirrors the pronoun-correction block above: on a
// brand-new database the table may not exist yet, and then there
// are no stored rows to carry.
try {
  const _hasAtomBackstories2 = db
    .query(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'atom_backstories'`)
    .get() as { n: number };
  if (_hasAtomBackstories2.n === 1) {
    const _veraText = ATOM_BACKSTORIES["Vera"];
    if (_veraText) {
      db.query(`UPDATE atom_backstories SET template = ? WHERE atom = 'Vera'`).run(_veraText);
      db.query(`UPDATE OR IGNORE atom_backstories SET atom = 'Vera', template = ? WHERE atom = 'Jude'`).run(_veraText);
      db.query(`DELETE FROM atom_backstories WHERE atom = 'Jude'`).run();
      db.query(`UPDATE OR IGNORE atom_backstories SET atom = 'Vera', template = ? WHERE atom = 'June'`).run(_veraText);
      db.query(`DELETE FROM atom_backstories WHERE atom = 'June'`).run();
    }
  }
} catch (err) {
  console.error("atom backstory (Vera) migration failed:", err);
}

// --- Side column added Nov 19, 2026 (Business or Personal) ---
// The first-open chooser's choice lives on the ACCOUNT, in the profile
// row, so the app and the website follow it together for a signed-in
// owner. Only "business" or "personal" is ever stored; anything else
// reads back as null, which is "never chosen" — the chooser shows until
// a door is picked. The device-local copy (prism.side.v1) is a cache,
// not the truth.

export const MONTH_LIMIT = 300;

export type Account = {
  id: string;
  created_at: string;
  custom_name: string | null;
  upkeep: boolean;
  upkeep_since: string | null;
  free_code: boolean;
  meter_used: number;
  meter_month: string;
  trial_started_at: string | null;
  trial_photon: string | null;
};

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function rowToAccount(row: any): Account {
  return {
    id: row.id,
    created_at: row.created_at,
    custom_name: row.custom_name,
    upkeep: row.upkeep === 1,
    upkeep_since: row.upkeep_since,
    free_code: row.free_code === 1,
    meter_used: row.meter_used,
    meter_month: row.meter_month,
    trial_started_at: row.trial_started_at ?? null,
    trial_photon: row.trial_photon ?? null,
  };
}

export function getOrCreateAccount(id: string): Account {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO accounts (id, created_at, meter_month) VALUES (?, ?, ?)`,
  ).run(id, now, currentMonth());
  let row = db.query(`SELECT * FROM accounts WHERE id = ?`).get(id) as any;
  // Month rollover: a new month resets the meter.
  if (row.meter_month !== currentMonth()) {
    db.query(`UPDATE accounts SET meter_used = 0, meter_month = ? WHERE id = ?`).run(
      currentMonth(),
      id,
    );
    row = db.query(`SELECT * FROM accounts WHERE id = ?`).get(id) as any;
  }
  return rowToAccount(row);
}

export function setCustomName(accountId: string, name: string | null): void {
  db.query(`UPDATE accounts SET custom_name = ? WHERE id = ?`).run(name, accountId);
}

export function setUpkeep(accountId: string, on: boolean): void {
  const now = new Date().toISOString();
  if (on) {
    db.query(`UPDATE accounts SET upkeep = 1, upkeep_since = ? WHERE id = ?`).run(now, accountId);
  } else {
    db.query(`UPDATE accounts SET upkeep = 0, upkeep_since = NULL WHERE id = ?`).run(accountId);
  }
}

export function isUnlimited(a: Account): boolean {
  return a.free_code || a.upkeep;
}

export function meterState(a: Account): { used: number; limit: number; unlimited: boolean } {
  return { used: a.meter_used, limit: MONTH_LIMIT, unlimited: isUnlimited(a) };
}

export function incrementMeter(accountId: string): void {
  db.query(`UPDATE accounts SET meter_used = meter_used + 1 WHERE id = ?`).run(accountId);
}

export function getOwned(accountId: string): { photons: string[]; products: string[]; atoms: string[] } {
  const rows = db
    .query(`SELECT kind, ref FROM owned WHERE account_id = ?`)
    .all(accountId) as { kind: string; ref: string }[];
  const photons = rows.filter((r) => r.kind === "photon").map((r) => r.ref);
  const products = rows.filter((r) => r.kind === "product").map((r) => r.ref);
  const atoms = rows.filter((r) => r.kind === "atom").map((r) => r.ref);
  return { photons, products, atoms };
}

export function ownsPhoton(accountId: string, photon: string): boolean {
  const a = getOrCreateAccount(accountId);
  if (a.free_code) return true;
  const row = db
    .query(`SELECT 1 AS x FROM owned WHERE account_id = ? AND kind = 'photon' AND ref = ?`)
    .get(accountId, photon) as any;
  return !!row;
}

export function ownPhoton(accountId: string, photon: string): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, 'photon', ?, ?)`,
  ).run(accountId, photon, now);
}

// Atoms are owned the same way as Photons: one row per Atom, kind
// 'atom', ref the Atom's name (see src/shared/atoms.ts).
export function ownAtom(accountId: string, atom: string): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, 'atom', ?, ?)`,
  ).run(accountId, atom, now);
}

export function ownsAtom(accountId: string, atom: string): boolean {
  const a = getOrCreateAccount(accountId);
  if (a.free_code) return true;
  const row = db
    .query(`SELECT 1 AS x FROM owned WHERE account_id = ? AND kind = 'atom' AND ref = ?`)
    .get(accountId, atom) as any;
  return !!row;
}

export function ownProduct(accountId: string, ref: string): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at) VALUES (?, 'product', ?, ?)`,
  ).run(accountId, ref, now);
}

export function redeemFreeCode(accountId: string): void {
  const now = new Date().toISOString();
  // The row must exist first: UPDATE touches zero rows on an account
  // the server has never seen (a redeem that arrives before the first
  // state call), and the flag would silently stay off while the
  // Photons still unlocked — the worst kind of half-redeem.
  getOrCreateAccount(accountId);
  db.query(`UPDATE accounts SET free_code = 1 WHERE id = ?`).run(accountId);
  for (const name of PHOTON_NAMES) ownPhoton(accountId, name);
  for (const name of ATOM_NAMES) ownAtom(accountId, name);
  // The free code unlocks everything: all Photons and all catalog products.
  db.query(
    `INSERT OR IGNORE INTO owned (account_id, kind, ref, created_at)
     SELECT ?, 'product', slug, ? FROM (SELECT 'supernova' AS slug UNION ALL SELECT 'satellite' UNION ALL SELECT 'nova' UNION ALL SELECT 'personal-upkeep')`,
  ).run(accountId, now);
}

// --- The 14-day free trial (Jan 1, 2027) ---
// One trial per account, ever: trial_started_at is set exactly once
// (startTrial's UPDATE only lands while it is still null) and never
// cleared. The trial covers ONE assistant — the chat name in
// trial_photon, a Photon or an Atom — on the standard meter:
// isUnlimited is deliberately untouched, so a trialling account keeps
// the same 300 chats a month as any account without Upkeep. Expiry is
// computed from trial_started_at on every read, so the stop on day 14
// is automatic and exact — no job has to run to end a trial, and
// nothing is ever deleted when it ends: threads, messages and
// purchases stay exactly as they are, and buying the assistant
// afterwards unlocks it permanently through the ordinary owned row.

export const TRIAL_DAYS = 14;
const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;

export type TrialState = {
  started: boolean;
  photon: string | null;
  startedAt: string | null;
  endsAt: string | null;
  daysLeft: number;
  active: boolean;
};

export function trialState(a: Account, nowMs: number = Date.now()): TrialState {
  if (!a.trial_started_at || !a.trial_photon) {
    return { started: false, photon: null, startedAt: null, endsAt: null, daysLeft: 0, active: false };
  }
  const startMs = Date.parse(a.trial_started_at);
  const endMs = startMs + TRIAL_MS;
  const active = nowMs < endMs;
  return {
    started: true,
    photon: a.trial_photon,
    startedAt: a.trial_started_at,
    endsAt: new Date(endMs).toISOString(),
    daysLeft: active ? Math.max(0, Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000))) : 0,
    active,
  };
}

// May this account chat with `name` on its trial right now? True only
// while the trial is live and `name` is the one assistant on trial.
export function trialActiveFor(a: Account, name: string): boolean {
  const t = trialState(a);
  return t.active && t.photon === name;
}

// Start the account's one trial on `photon`. Returns false when a
// trial was already started on this account at any time in the past —
// the UPDATE's WHERE clause is the enforcement, so two starts racing
// each other still land exactly one trial.
export function startTrial(accountId: string, photon: string): boolean {
  getOrCreateAccount(accountId);
  const now = new Date().toISOString();
  const r = db
    .query(`UPDATE accounts SET trial_started_at = ?, trial_photon = ? WHERE id = ? AND trial_started_at IS NULL`)
    .run(now, photon, accountId);
  return r.changes === 1;
}

// --- Nova settings (Nov 19, 2026) ---
// One row per account, only when the owner has saved a choice. No row
// means "the default": check-ins and getting-started nudges ON for Nova
// owners, OFF for everyone else (see getNovaSettings and
// NOVA_DEFAULTS in src/shared/features.ts). The check-in/nudge sender
// itself is not built yet; when it is, it reads these same values from
// /api/state, so the owner's choice here is the one that counts.
db.exec(`
CREATE TABLE IF NOT EXISTS nova_settings (
  account_id TEXT PRIMARY KEY,
  check_ins INTEGER NOT NULL DEFAULT 1,
  getting_started_nudges INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
`);

export type NovaSettings = {
  checkIns: boolean;
  gettingStartedNudges: boolean;
  saved: boolean;
};

export function getNovaSettings(accountId: string): NovaSettings {
  const row = db
    .query(`SELECT check_ins, getting_started_nudges FROM nova_settings WHERE account_id = ?`)
    .get(accountId) as { check_ins: number; getting_started_nudges: number } | null;
  if (row) {
    return {
      checkIns: row.check_ins === 1,
      gettingStartedNudges: row.getting_started_nudges === 1,
      saved: true,
    };
  }
  // No saved choice: the default follows ownership. A Nova owner (or an
  // Atom owner, or a business Launch owner, who holds the personal set
  // too, or the free code) gets the gentler default — both on. Anyone
  // else gets both off, so nothing nudges an owner who never bought Nova.
  const owned = getOwned(accountId);
  const a = getOrCreateAccount(accountId);
  const on =
    a.free_code ||
    owned.atoms.length > 0 ||
    owned.products.includes("nova") ||
    owned.products.includes("supernova") ||
    owned.products.includes("satellite");
  return { checkIns: on, gettingStartedNudges: on, saved: false };
}

export function saveNovaSettings(
  accountId: string,
  patch: { checkIns?: boolean; gettingStartedNudges?: boolean },
): NovaSettings {
  const current = getNovaSettings(accountId);
  const next: NovaSettings = {
    checkIns: patch.checkIns !== undefined ? patch.checkIns : current.checkIns,
    gettingStartedNudges:
      patch.gettingStartedNudges !== undefined
        ? patch.gettingStartedNudges
        : current.gettingStartedNudges,
    saved: true,
  };
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO nova_settings (account_id, check_ins, getting_started_nudges, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       check_ins = excluded.check_ins,
       getting_started_nudges = excluded.getting_started_nudges,
       updated_at = excluded.updated_at`,
  ).run(accountId, next.checkIns ? 1 : 0, next.gettingStartedNudges ? 1 : 0, now);
  return next;
}

export type Customization = {
  photon: string;
  faceName: string | null;
  voice: string;
  tuning: Record<string, boolean> | null;
  lookSet: string | null;
  portrait: string | null;
  step: number;
  done: boolean;
};

function rowToCustomization(row: any): Customization {
  let tuning: Record<string, boolean> | null = null;
  if (row.voice_tuning) {
    try {
      tuning = JSON.parse(row.voice_tuning);
    } catch {
      tuning = null;
    }
  }
  return {
    photon: row.photon,
    faceName: row.face_name || null,
    voice: row.voice || "house",
    tuning,
    lookSet: row.look_set || null,
    portrait: row.portrait || null,
    step: row.step || 0,
    done: row.done === 1,
  };
}

// Null when the owner has never started customizing this Photon: chat
// behavior is unchanged until they do.
export function getCustomization(accountId: string, photon: string): Customization | null {
  const row = db
    .query(`SELECT * FROM customizations WHERE account_id = ? AND photon = ?`)
    .get(accountId, photon) as any;
  return row ? rowToCustomization(row) : null;
}

export function getCustomizations(accountId: string): Record<string, Customization> {
  const rows = db
    .query(`SELECT * FROM customizations WHERE account_id = ?`)
    .all(accountId) as any[];
  const out: Record<string, Customization> = {};
  for (const row of rows) out[row.photon] = rowToCustomization(row);
  return out;
}

export function saveCustomization(
  accountId: string,
  photon: string,
  patch: {
    faceName?: string | null;
    voice?: string;
    tuning?: Record<string, boolean> | null;
    lookSet?: string | null;
    portrait?: string | null;
    step?: number;
    done?: boolean;
  },
): Customization {
  const now = new Date().toISOString();
  const current = getCustomization(accountId, photon);
  const faceName =
    patch.faceName === undefined
      ? (current?.faceName ?? null)
      : patch.faceName === null
        ? null
        : String(patch.faceName).trim().slice(0, 40) || null;
  const voice =
    patch.voice !== undefined && VOICE_IDS.has(patch.voice) ? patch.voice : (current?.voice ?? "house");
  const tuning = patch.tuning === undefined ? (current?.tuning ?? null) : patch.tuning;
  const lookSet =
    patch.lookSet === undefined
      ? (current?.lookSet ?? null)
      : patch.lookSet === null
        ? null
        : LOOK_SET_IDS.has(patch.lookSet)
          ? patch.lookSet
          : (current?.lookSet ?? null);
  const portrait =
    patch.portrait === undefined
      ? (current?.portrait ?? null)
      : patch.portrait === null
        ? null
        : PHOTON_NAMES.includes(patch.portrait)
          ? patch.portrait
          : (current?.portrait ?? null);
  const step =
    patch.step === undefined ? (current?.step ?? 0) : Math.max(0, Math.min(3, Math.floor(patch.step)));
  const done = patch.done === undefined ? (current?.done ?? false) : !!patch.done;
  db.query(
    `INSERT INTO customizations (account_id, photon, face_name, voice, voice_tuning, look_set, portrait, step, done, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET
       face_name = excluded.face_name, voice = excluded.voice,
       voice_tuning = excluded.voice_tuning, look_set = excluded.look_set,
       portrait = excluded.portrait, step = excluded.step,
       done = excluded.done, updated_at = excluded.updated_at`,
  ).run(
    accountId,
    photon,
    faceName,
    voice,
    tuning ? JSON.stringify(tuning) : null,
    lookSet,
    portrait,
    step,
    done ? 1 : 0,
    now,
  );
  return getCustomization(accountId, photon) as Customization;
}

export type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  edited_at: string | null;
};

export function getThread(accountId: string, photon: string): ChatMessage[] {
  const rows = db
    .query(
      `SELECT id, role, content, created_at, edited_at FROM messages WHERE account_id = ? AND photon = ? ORDER BY id ASC`,
    )
    .all(accountId, photon) as any[];
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    created_at: r.created_at,
    edited_at: typeof r.edited_at === "string" && r.edited_at ? r.edited_at : null,
  }));
}

// --- Edit your own sent message (Dec 23, 2026 nightly) ---
// The owner may change the words of a message they themselves sent,
// in place: the row keeps its id, its place in the thread, and its
// original created_at, and gains an edited_at stamp the thread read
// carries back so the message can show a discreet "edited" marker.
// Only a message this account holds, in this conversation, with
// role "user" can be edited — a Face's message, another account's
// message, and a message in another conversation all refuse, and
// the edit route reports them the same way: not found. Nothing here
// touches the thread's read marker: editing is not reading, and
// marking-read behaviour is unchanged.
export const EDITED_MESSAGE_MAX = 4000;

// Tidy replacement words the way a new message is tidied on send:
// a string only, trimmed at both ends. Empty when there is nothing
// to save — an edit may not blank a message out. The client keeps
// the same rule and cap (client/messageEdit.ts).
export function normalizeEditedMessageText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

export type EditOwnMessageResult =
  | { ok: true; message: ChatMessage }
  | { ok: false; reason: "not-found" | "empty" | "too-long" };

export function editOwnMessage(
  accountId: string,
  photon: string,
  messageId: number,
  value: unknown,
  now: Date = new Date(),
): EditOwnMessageResult {
  const text = normalizeEditedMessageText(value);
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > EDITED_MESSAGE_MAX) return { ok: false, reason: "too-long" };
  const editedAt = now.toISOString();
  const changed = db
    .query(
      `UPDATE messages SET content = ?, edited_at = ?
       WHERE account_id = ? AND photon = ? AND id = ? AND role = 'user'`,
    )
    .run(text, editedAt, accountId, photon, messageId);
  if (!changed.changes) return { ok: false, reason: "not-found" };
  const row = db
    .query(
      `SELECT id, role, content, created_at, edited_at FROM messages WHERE account_id = ? AND photon = ? AND id = ?`,
    )
    .get(accountId, photon, messageId) as any;
  return {
    ok: true,
    message: {
      id: row.id,
      role: row.role,
      content: row.content,
      created_at: row.created_at,
      edited_at: typeof row.edited_at === "string" && row.edited_at ? row.edited_at : null,
    },
  };
}

export type MessageSearchResult = {
  photon: string;
  role: string;
  snippet: string;
  created_at: string;
};

// A short window of context around the first match: about 160
// characters, with ellipses where the message was trimmed. The full
// message body never leaves the server through search.
export function searchSnippet(content: string, query: string): string {
  const text = String(content || "");
  const idx = text.toLowerCase().indexOf(String(query || "").toLowerCase());
  if (idx < 0) return text.slice(0, 160) + (text.length > 160 ? "…" : "");
  const start = Math.max(0, idx - 60);
  const slice = text.slice(start, start + 160);
  return (start > 0 ? "…" : "") + slice + (start + 160 < text.length ? "…" : "");
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Account-scoped message search: a case-insensitive substring match
// on content, strictly for the requesting account, newest first,
// capped at 50. Parameterised only; LIKE wildcards in the query are
// escaped so % and _ match literally.
export function searchMessages(accountId: string, query: string): MessageSearchResult[] {
  const pattern = `%${escapeLike(query)}%`;
  const rows = db
    .query(
      `SELECT photon, role, content, created_at FROM messages
       WHERE account_id = ? AND content COLLATE NOCASE LIKE ? ESCAPE '\\'
       ORDER BY id DESC LIMIT 50`,
    )
    .all(accountId, pattern) as any[];
  return rows.map((r) => ({
    photon: r.photon,
    role: r.role,
    snippet: searchSnippet(r.content, query),
    created_at: r.created_at,
  }));
}

// The conversations this account can export in full: every named
// thread holding at least one message, most recently active first.
export function listExportThreads(accountId: string): { photon: string; messageCount: number }[] {
  const rows = db
    .query(
      `SELECT photon, COUNT(*) AS n FROM messages WHERE account_id = ?
       GROUP BY photon ORDER BY MAX(id) DESC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({ photon: r.photon, messageCount: r.n }));
}

// Recent activity: every conversation holding at least one message,
// most recently active first. Activity is the newest message in
// either direction, so a Face that wrote first (a proactive
// message) rises the same way one the owner just wrote to does.
// Ordered by that message's id, not its timestamp text, so two
// messages in the same instant still order the way they landed.
// Names and times only — no message words leave through this list.
export function listThreadActivity(
  accountId: string,
): { name: string; last_at: string; messageCount: number }[] {
  const rows = db
    .query(
      `SELECT m.photon AS name, m.created_at AS last_at, t.n AS n
       FROM messages m
       JOIN (SELECT photon, MAX(id) AS last_id, COUNT(*) AS n
             FROM messages WHERE account_id = ? GROUP BY photon) t
         ON t.last_id = m.id
       ORDER BY m.id DESC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({ name: r.name, last_at: r.last_at, messageCount: r.n }));
}

export function addMessage(
  accountId: string,
  photon: string,
  role: "user" | "assistant",
  content: string,
): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO messages (account_id, photon, role, content, created_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(accountId, photon, role, content, now);
  db.query(
    `INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, photon) DO UPDATE SET updated_at = excluded.updated_at`,
  ).run(accountId, photon, now, now);
}

// --- Delete a conversation, and recently deleted ---
// Deleting removes everything this account has stored with one
// Photon or Atom from the standing tables -- every message, the
// thread row itself, any pin, the note, title, tags, stars and read
// marker -- so the conversation is gone from the thread read,
// search, export of standing conversations, and the Faces wall at
// once. But it no longer destroys it on the spot: the whole of it
// is held as one snapshot in deleted_threads for 30 days, and can
// be brought back whole or deleted for good from the Faces
// overflow. The Face's customization (name, voice, look) and its
// close-at-hand place are separate stores that stay -- deleting a
// conversation is not un-personalizing it. Other accounts and other
// Faces are untouched, and deleting a Face with nothing stored at
// all holds nothing.
export const DELETED_THREAD_HOLD_DAYS = 30;

type DeletedThreadPayload = {
  version: 1;
  thread: { created_at: string; updated_at: string } | null;
  messages: { id: number; role: string; content: string; created_at: string; edited_at?: string | null }[];
  pinned: { created_at: string } | null;
  note: { note: string; updated_at: string } | null;
  title: { title: string; updated_at: string } | null;
  tags: { tag: string; created_at: string }[];
  starred: { message_id: number; created_at: string }[];
  read: { last_read_message_id: number; updated_at: string } | null;
};

export type DeletedThreadSummary = {
  id: number;
  name: string;
  title: string | null;
  messageCount: number;
  deletedAt: string;
  expiresAt: string;
};

// Held conversations past their 30 days are destroyed. Called on
// every read or write of the store, so no timer or polling is
// needed and an expired snapshot is never listed or restorable.
function pruneDeletedThreads(now: Date): void {
  db.query(`DELETE FROM deleted_threads WHERE expires_at <= ?`).run(now.toISOString());
}

export function deleteThread(
  accountId: string,
  photon: string,
  now: Date = new Date(),
): { deleted: number; heldId: number | null; heldUntil: string | null } {
  return db.transaction(() => {
    pruneDeletedThreads(now);
    const one = (sql: string) => (db.query(sql).get(accountId, photon) as any) || null;
    const payload: DeletedThreadPayload = {
      version: 1,
      thread: one(`SELECT created_at, updated_at FROM threads WHERE account_id = ? AND photon = ?`),
      messages: db
        .query(
          `SELECT id, role, content, created_at, edited_at FROM messages
           WHERE account_id = ? AND photon = ? ORDER BY id ASC`,
        )
        .all(accountId, photon) as DeletedThreadPayload["messages"],
      pinned: one(`SELECT created_at FROM pinned_faces WHERE account_id = ? AND photon = ?`),
      note: one(`SELECT note, updated_at FROM thread_notes WHERE account_id = ? AND name = ?`),
      title: one(`SELECT title, updated_at FROM thread_titles WHERE account_id = ? AND name = ?`),
      tags: db
        .query(`SELECT tag, created_at FROM thread_tags WHERE account_id = ? AND name = ? ORDER BY created_at ASC, rowid ASC`)
        .all(accountId, photon) as DeletedThreadPayload["tags"],
      starred: db
        .query(`SELECT message_id, created_at FROM starred_messages WHERE account_id = ? AND photon = ? ORDER BY message_id ASC`)
        .all(accountId, photon) as DeletedThreadPayload["starred"],
      read: one(`SELECT last_read_message_id, updated_at FROM thread_reads WHERE account_id = ? AND name = ?`),
    };
    const holdsAnything =
      payload.messages.length > 0 ||
      payload.thread !== null ||
      payload.pinned !== null ||
      payload.note !== null ||
      payload.title !== null ||
      payload.tags.length > 0 ||
      payload.starred.length > 0 ||
      payload.read !== null;
    let heldId: number | null = null;
    let heldUntil: string | null = null;
    if (holdsAnything) {
      heldUntil = new Date(now.getTime() + DELETED_THREAD_HOLD_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const held = db
        .query(
          `INSERT INTO deleted_threads (account_id, name, title, message_count, payload, deleted_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          accountId,
          photon,
          payload.title?.title ?? null,
          payload.messages.length,
          JSON.stringify(payload),
          now.toISOString(),
          heldUntil,
        );
      heldId = Number(held.lastInsertRowid);
    }
    const removed = db.query(`DELETE FROM messages WHERE account_id = ? AND photon = ?`).run(accountId, photon);
    db.query(`DELETE FROM threads WHERE account_id = ? AND photon = ?`).run(accountId, photon);
    db.query(`DELETE FROM pinned_faces WHERE account_id = ? AND photon = ?`).run(accountId, photon);
    db.query(`DELETE FROM thread_notes WHERE account_id = ? AND name = ?`).run(accountId, photon);
    db.query(`DELETE FROM thread_titles WHERE account_id = ? AND name = ?`).run(accountId, photon);
    db.query(`DELETE FROM thread_tags WHERE account_id = ? AND name = ?`).run(accountId, photon);
    db.query(`DELETE FROM starred_messages WHERE account_id = ? AND photon = ?`).run(accountId, photon);
    db.query(`DELETE FROM thread_reads WHERE account_id = ? AND name = ?`).run(accountId, photon);
    return { deleted: removed.changes, heldId, heldUntil };
  })();
}

// A held snapshot is only ever written by deleteThread above, but a
// restore never trusts the row blind: the whole shape is checked
// before one standing row is written, so a snapshot that parses as
// JSON yet is malformed (a message with no words, a note that is a
// number, tags that are not a list) is reported unreadable and left
// held, instead of throwing halfway or restoring part of a
// conversation.
function parseDeletedThreadPayload(raw: string): DeletedThreadPayload | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const record = (v: unknown): Record<string, unknown> | null =>
    v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const text = (v: unknown): v is string => typeof v === "string";
  const filled = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  const stamp = (v: unknown): v is string => filled(v) && !Number.isNaN(Date.parse(v));
  const positiveId = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v > 0;
  const root = record(value);
  if (!root || root.version !== 1) return null;
  if (!Array.isArray(root.messages) || !Array.isArray(root.tags) || !Array.isArray(root.starred)) return null;

  const messages: DeletedThreadPayload["messages"] = [];
  let previousId = 0;
  for (const entry of root.messages) {
    const m = record(entry);
    if (
      !m ||
      !positiveId(m.id) ||
      m.id <= previousId ||
      (m.role !== "user" && m.role !== "assistant") ||
      !text(m.content) ||
      !stamp(m.created_at)
    ) {
      return null;
    }
    previousId = m.id;
    // edited_at is optional so snapshots held from before message
    // editing still parse; when present it must be a sound stamp,
    // or null for a message that was never edited.
    let editedAt: string | null = null;
    if (m.edited_at !== undefined && m.edited_at !== null) {
      if (!stamp(m.edited_at)) return null;
      editedAt = m.edited_at;
    }
    messages.push({ id: m.id, role: m.role, content: m.content, created_at: m.created_at, edited_at: editedAt });
  }
  const tags: DeletedThreadPayload["tags"] = [];
  for (const entry of root.tags) {
    const t = record(entry);
    if (!t || !filled(t.tag) || !stamp(t.created_at)) return null;
    tags.push({ tag: t.tag, created_at: t.created_at });
  }
  const starred: DeletedThreadPayload["starred"] = [];
  for (const entry of root.starred) {
    const st = record(entry);
    if (!st || !positiveId(st.message_id) || !stamp(st.created_at)) return null;
    starred.push({ message_id: st.message_id, created_at: st.created_at });
  }

  const optional = <T>(v: unknown, check: (r: Record<string, unknown>) => T | null): T | null | undefined => {
    if (v === null) return null;
    const r = record(v);
    return r ? check(r) ?? undefined : undefined;
  };
  const thread = optional(root.thread, (r) =>
    stamp(r.created_at) && stamp(r.updated_at)
      ? { created_at: r.created_at, updated_at: r.updated_at }
      : null,
  );
  const pinned = optional(root.pinned, (r) => (stamp(r.created_at) ? { created_at: r.created_at } : null));
  const note = optional(root.note, (r) =>
    filled(r.note) && stamp(r.updated_at) ? { note: r.note, updated_at: r.updated_at } : null,
  );
  const title = optional(root.title, (r) =>
    filled(r.title) && stamp(r.updated_at) ? { title: r.title, updated_at: r.updated_at } : null,
  );
  const read = optional(root.read, (r) =>
    positiveId(r.last_read_message_id) && stamp(r.updated_at)
      ? { last_read_message_id: r.last_read_message_id, updated_at: r.updated_at }
      : null,
  );
  if (
    thread === undefined ||
    pinned === undefined ||
    note === undefined ||
    title === undefined ||
    read === undefined
  ) {
    return null;
  }
  if (!messages.length && !thread && !pinned && !note && !title && !tags.length && !starred.length && !read) {
    return null;
  }
  return { version: 1, thread, messages, pinned, note, title, tags, starred, read };
}

// This account's held conversations, newest deletion first.
// Summaries only -- no message words leave through this list.
export function listDeletedThreads(accountId: string, now: Date = new Date()): DeletedThreadSummary[] {
  pruneDeletedThreads(now);
  const rows = db
    .query(
      `SELECT id, name, title, message_count, deleted_at, expires_at FROM deleted_threads
       WHERE account_id = ? ORDER BY id DESC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    title: r.title,
    messageCount: r.message_count,
    deletedAt: r.deleted_at,
    expiresAt: r.expires_at,
  }));
}

// The held snapshots whole, for the account data export -- it
// promises everything the server holds for the account, and a held
// conversation is held. A snapshot that will not parse is reported
// as such rather than silently dropped.
export function deletedThreadsForExport(accountId: string, now: Date = new Date()): unknown[] {
  pruneDeletedThreads(now);
  const rows = db
    .query(`SELECT id, name, payload, deleted_at, expires_at FROM deleted_threads WHERE account_id = ? ORDER BY id DESC`)
    .all(accountId) as any[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    deletedAt: r.deleted_at,
    expiresAt: r.expires_at,
    conversation: parseDeletedThreadPayload(r.payload) ?? { unreadable: true },
  }));
}

// Does anything stand in this Face's place right now -- a message,
// or any of the rows a restore would write? A restore refuses while
// the answer is yes, so it can never overwrite or merge into a
// conversation (or note, title, tag, pin) made since the delete.
function threadStands(accountId: string, name: string): boolean {
  const checks: [string, string][] = [
    ["messages", "photon"],
    ["threads", "photon"],
    ["pinned_faces", "photon"],
    ["starred_messages", "photon"],
    ["thread_notes", "name"],
    ["thread_titles", "name"],
    ["thread_tags", "name"],
    ["thread_reads", "name"],
  ];
  return checks.some(
    ([table, col]) =>
      !!db.query(`SELECT 1 AS x FROM ${table} WHERE account_id = ? AND ${col} = ? LIMIT 1`).get(accountId, name),
  );
}

export type RestoreDeletedThreadResult =
  | { ok: true; name: string; restored: number }
  | { ok: false; reason: "not-found" | "standing" | "unreadable"; name?: string };

// Bring one held conversation back whole. Messages land under
// fresh ids in their original order (their words and times
// unchanged), and the stars and read marker are carried onto the
// matching new ids, so what was starred and what was unread stand
// exactly as they did. The held row is removed only once the
// restore has landed, in the same transaction.
export function restoreDeletedThread(
  accountId: string,
  id: number,
  now: Date = new Date(),
): RestoreDeletedThreadResult {
  return db.transaction((): RestoreDeletedThreadResult => {
    pruneDeletedThreads(now);
    const row = db
      .query(`SELECT name, payload FROM deleted_threads WHERE account_id = ? AND id = ?`)
      .get(accountId, id) as { name: string; payload: string } | null;
    if (!row) return { ok: false, reason: "not-found" };
    if (threadStands(accountId, row.name)) return { ok: false, reason: "standing", name: row.name };
    const payload = parseDeletedThreadPayload(row.payload);
    if (!payload) return { ok: false, reason: "unreadable", name: row.name };
    const name = row.name;
    const newIdByOld = new Map<number, number>();
    for (const m of payload.messages) {
      const inserted = db
        .query(`INSERT INTO messages (account_id, photon, role, content, created_at, edited_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(accountId, name, m.role, m.content, m.created_at, m.edited_at ?? null);
      newIdByOld.set(m.id, Number(inserted.lastInsertRowid));
    }
    const thread =
      payload.thread ||
      (payload.messages.length
        ? {
            created_at: payload.messages[0].created_at,
            updated_at: payload.messages[payload.messages.length - 1].created_at,
          }
        : null);
    if (thread) {
      db.query(`INSERT INTO threads (account_id, photon, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(
        accountId, name, thread.created_at, thread.updated_at,
      );
    }
    if (payload.pinned) {
      db.query(`INSERT INTO pinned_faces (account_id, photon, created_at) VALUES (?, ?, ?)`).run(
        accountId, name, payload.pinned.created_at,
      );
    }
    if (payload.note) {
      db.query(`INSERT INTO thread_notes (account_id, name, note, updated_at) VALUES (?, ?, ?, ?)`).run(
        accountId, name, payload.note.note, payload.note.updated_at,
      );
    }
    if (payload.title) {
      db.query(`INSERT INTO thread_titles (account_id, name, title, updated_at) VALUES (?, ?, ?, ?)`).run(
        accountId, name, payload.title.title, payload.title.updated_at,
      );
    }
    for (const t of payload.tags) {
      db.query(`INSERT OR IGNORE INTO thread_tags (account_id, name, tag, created_at) VALUES (?, ?, ?, ?)`).run(
        accountId, name, t.tag, t.created_at,
      );
    }
    for (const st of payload.starred) {
      const mapped = newIdByOld.get(st.message_id);
      if (mapped === undefined) continue;
      db.query(`INSERT OR IGNORE INTO starred_messages (account_id, photon, message_id, created_at) VALUES (?, ?, ?, ?)`).run(
        accountId, name, mapped, st.created_at,
      );
    }
    if (payload.read) {
      // The marker named a message id; carry it to that message's
      // new id, or to the newest held message at or before it.
      const atOrBefore = payload.messages.filter((m) => m.id <= payload.read!.last_read_message_id);
      const mapped = atOrBefore.length ? newIdByOld.get(atOrBefore[atOrBefore.length - 1].id) : undefined;
      if (mapped !== undefined) {
        db.query(`INSERT INTO thread_reads (account_id, name, last_read_message_id, updated_at) VALUES (?, ?, ?, ?)`).run(
          accountId, name, mapped, payload.read.updated_at,
        );
      }
    }
    db.query(`DELETE FROM deleted_threads WHERE account_id = ? AND id = ?`).run(accountId, id);
    return { ok: true, name, restored: payload.messages.length };
  })();
}

// Delete one held conversation for good, before its 30 days run
// out. Account-scoped: another account's held row cannot be reached.
export function deleteDeletedThreadForever(accountId: string, id: number, now: Date = new Date()): boolean {
  pruneDeletedThreads(now);
  return db.query(`DELETE FROM deleted_threads WHERE account_id = ? AND id = ?`).run(accountId, id).changes > 0;
}

// --- Unread conversations ---
// One read marker per account per Photon or Atom conversation: the
// newest message id the owner has seen. Only the Face's own words
// (role 'assistant') past that marker count as unread — the owner's
// messages never do — so a proactive briefing or check-in that lands
// while the owner is elsewhere shows on the Faces wall instead of
// sitting unseen. A conversation with no marker counts every
// assistant message it holds; the one-time seed at table creation
// (above) keeps pre-feature history from counting.
export type ThreadUnread = { name: string; count: number };

export function listThreadUnread(accountId: string): ThreadUnread[] {
  const rows = db
    .query(
      `SELECT m.photon AS name, COUNT(*) AS count FROM messages m
       LEFT JOIN thread_reads r ON r.account_id = m.account_id AND r.name = m.photon
       WHERE m.account_id = ? AND m.role = 'assistant'
         AND m.id > COALESCE(r.last_read_message_id, 0)
       GROUP BY m.photon ORDER BY MAX(m.id) DESC`,
    )
    .all(accountId) as ThreadUnread[];
  return rows.map((r) => ({ name: r.name, count: r.count }));
}

// Mark one conversation read through its newest stored message.
// The marker never moves backward, and an empty conversation is a
// clean no-op reporting zero. Returns the standing marker.
export function markThreadRead(accountId: string, name: string): number {
  const newest = db
    .query(`SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE account_id = ? AND photon = ?`)
    .get(accountId, name) as { id: number };
  if (newest.id === 0) return 0;
  db.query(
    `INSERT INTO thread_reads (account_id, name, last_read_message_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, name) DO UPDATE SET
       last_read_message_id = MAX(thread_reads.last_read_message_id, excluded.last_read_message_id),
       updated_at = excluded.updated_at`,
  ).run(accountId, name, newest.id, new Date().toISOString());
  const row = db
    .query(`SELECT last_read_message_id FROM thread_reads WHERE account_id = ? AND name = ?`)
    .get(accountId, name) as { last_read_message_id: number };
  return row.last_read_message_id;
}

// Mark one conversation unread again: the marker moves back to
// just before the newest assistant message, so exactly that newest
// Face message counts as unread. Unlike markThreadRead this MAY
// move the marker backward — that is the point. A conversation
// with no assistant message is a clean no-op: no marker is created
// or moved, and the standing marker is returned (0 if none).
export function markThreadUnread(accountId: string, name: string): number {
  const newestAssistant = db
    .query(
      `SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE account_id = ? AND photon = ? AND role = 'assistant'`,
    )
    .get(accountId, name) as { id: number };
  if (newestAssistant.id === 0) {
    const standing = db
      .query(`SELECT last_read_message_id FROM thread_reads WHERE account_id = ? AND name = ?`)
      .get(accountId, name) as { last_read_message_id: number } | null;
    return standing?.last_read_message_id ?? 0;
  }
  const previous = db
    .query(
      `SELECT COALESCE(MAX(id), 0) AS id FROM messages WHERE account_id = ? AND photon = ? AND id < ?`,
    )
    .get(accountId, name, newestAssistant.id) as { id: number };
  const marker = previous.id;
  db.query(
    `INSERT INTO thread_reads (account_id, name, last_read_message_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, name) DO UPDATE SET
       last_read_message_id = excluded.last_read_message_id,
       updated_at = excluded.updated_at`,
  ).run(accountId, name, marker, new Date().toISOString());
  return marker;
}

// The unread list behind the badges: one row per conversation with
// unseen assistant messages, carrying the newest unseen line (as a
// short snippet, never the whole message) and when it landed, most
// recent first. The owner's own messages never make a row.
export type UnreadConversation = {
  name: string;
  count: number;
  snippet: string;
  created_at: string;
};

export function listUnreadConversations(accountId: string): UnreadConversation[] {
  const rows = db
    .query(
      `SELECT m.photon AS name, COUNT(*) AS count,
         (SELECT x.content FROM messages x
           WHERE x.account_id = m.account_id AND x.photon = m.photon
             AND x.role = 'assistant' AND x.id > COALESCE(r.last_read_message_id, 0)
           ORDER BY x.id DESC LIMIT 1) AS content,
         (SELECT x.created_at FROM messages x
           WHERE x.account_id = m.account_id AND x.photon = m.photon
             AND x.role = 'assistant' AND x.id > COALESCE(r.last_read_message_id, 0)
           ORDER BY x.id DESC LIMIT 1) AS created_at
       FROM messages m
       LEFT JOIN thread_reads r ON r.account_id = m.account_id AND r.name = m.photon
       WHERE m.account_id = ? AND m.role = 'assistant'
         AND m.id > COALESCE(r.last_read_message_id, 0)
       GROUP BY m.photon ORDER BY MAX(m.id) DESC`,
    )
    .all(accountId) as { name: string; count: number; content: string; created_at: string }[];
  return rows.map((x) => {
    const flat = String(x.content || "").replace(/\s+/g, " ").trim();
    return {
      name: x.name,
      count: x.count,
      snippet: flat.length > 160 ? flat.slice(0, 159).trimEnd() + "…" : flat,
      created_at: x.created_at,
    };
  });
}

// Mark every unread conversation read in one transaction. Only the
// names the caller knows are touched (a stale stored name is left
// alone), and each marker moves only through the newest message
// that was unread when the transaction read it — a message landing
// afterwards counts again from one, never swallowed unseen. A
// marker never moves backward. Returns what was cleared, plus the
// marker each touched conversation held beforehand (null where no
// marker row stood) so a mistaken clear can be undone exactly —
// see restoreThreadReads.
export function markAllThreadsRead(
  accountId: string,
  isKnownName: (name: string) => boolean,
): {
  conversations: number;
  messages: number;
  previous: { name: string; last_read_message_id: number | null }[];
} {
  const run = db.transaction(() => {
    const rows = db
      .query(
        `SELECT m.photon AS name, COUNT(*) AS count, MAX(m.id) AS newest FROM messages m
         LEFT JOIN thread_reads r ON r.account_id = m.account_id AND r.name = m.photon
         WHERE m.account_id = ? AND m.role = 'assistant'
           AND m.id > COALESCE(r.last_read_message_id, 0)
         GROUP BY m.photon`,
      )
      .all(accountId) as { name: string; count: number; newest: number }[];
    const now = new Date().toISOString();
    let conversations = 0;
    let messages = 0;
    const previous: { name: string; last_read_message_id: number | null }[] = [];
    for (const row of rows) {
      if (!isKnownName(row.name)) continue;
      const standing = db
        .query(`SELECT last_read_message_id FROM thread_reads WHERE account_id = ? AND name = ?`)
        .get(accountId, row.name) as { last_read_message_id: number } | null;
      previous.push({
        name: row.name,
        last_read_message_id: standing ? standing.last_read_message_id : null,
      });
      db.query(
        `INSERT INTO thread_reads (account_id, name, last_read_message_id, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, name) DO UPDATE SET
           last_read_message_id = MAX(thread_reads.last_read_message_id, excluded.last_read_message_id),
           updated_at = excluded.updated_at`,
      ).run(accountId, row.name, row.newest, now);
      conversations++;
      messages += row.count;
    }
    return { conversations, messages, previous };
  });
  return run();
}

// Put read markers back where markAllThreadsRead found them — the
// undo behind the Notifications screen's single-tap mark-all-read
// (v140). A null marker deletes the row (none stood before the
// clear); any other value is set exactly, even where that moves a
// marker backward: restoring the owner's own badges at their own
// tap is the point. Messages that landed after the clear sit above
// the restored markers and still count as unread.
export function restoreThreadReads(
  accountId: string,
  markers: { name: string; last_read_message_id: number | null }[],
): void {
  const run = db.transaction(() => {
    const now = new Date().toISOString();
    for (const m of markers) {
      if (m.last_read_message_id === null) {
        db.query(`DELETE FROM thread_reads WHERE account_id = ? AND name = ?`).run(accountId, m.name);
      } else {
        db.query(
          `INSERT INTO thread_reads (account_id, name, last_read_message_id, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(account_id, name) DO UPDATE SET
             last_read_message_id = excluded.last_read_message_id,
             updated_at = excluded.updated_at`,
        ).run(accountId, m.name, m.last_read_message_id, now);
      }
    }
  });
  run();
}

// Every read marker this account holds, for the account data export.
export function listThreadReads(
  accountId: string,
): { name: string; last_read_message_id: number; updated_at: string }[] {
  return db
    .query(
      `SELECT name, last_read_message_id, updated_at FROM thread_reads
       WHERE account_id = ? ORDER BY updated_at DESC, name ASC`,
    )
    .all(accountId) as { name: string; last_read_message_id: number; updated_at: string }[];
}

// --- Thread notes ---
// One short private note per account per Photon or Atom conversation,
// so the owner can remember what they were working on with that Face.
// The note is trimmed and capped at 500 characters; an empty note
// deletes the row, which is the clear path.
export function getThreadNote(accountId: string, name: string): string {
  const row = db
    .query(`SELECT note FROM thread_notes WHERE account_id = ? AND name = ?`)
    .get(accountId, name) as { note: string } | null;
  return row?.note ?? "";
}

export function setThreadNote(accountId: string, name: string, note: string): string {
  const stored = String(note ?? "").trim().slice(0, 500);
  if (!stored) {
    deleteThreadNote(accountId, name);
    return "";
  }
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO thread_notes (account_id, name, note, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, name) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at`,
  ).run(accountId, name, stored, now);
  return stored;
}

export function deleteThreadNote(accountId: string, name: string): void {
  db.query(`DELETE FROM thread_notes WHERE account_id = ? AND name = ?`).run(accountId, name);
}

export type ThreadNoteEntry = {
  name: string;
  note: string;
  updated_at: string;
};

// Every conversation carrying a note for this account, most recently
// updated first — the index behind the app's notes view across Faces.
// The table only ever holds non-empty notes (an empty save deletes
// the row); the note != '' guard keeps that true regardless.
export function listThreadNotes(accountId: string): ThreadNoteEntry[] {
  const rows = db
    .query(
      `SELECT name, note, updated_at FROM thread_notes
       WHERE account_id = ? AND note != ''
       ORDER BY updated_at DESC, name ASC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({ name: r.name, note: r.note, updated_at: r.updated_at }));
}

// Note matches for conversation search: the same account-scoped,
// case-insensitive substring match as searchMessages, run over the
// note text. A hit is shaped exactly like a message hit — the note's
// updated_at stands as its timestamp and the role is "note" — so the
// search route can merge both kinds and the client renders a note hit
// beside message hits, with the same snippet window around the match.
export function searchThreadNotes(accountId: string, query: string): MessageSearchResult[] {
  const pattern = `%${escapeLike(query)}%`;
  const rows = db
    .query(
      `SELECT name, note, updated_at FROM thread_notes
       WHERE account_id = ? AND note COLLATE NOCASE LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC`,
    )
    .all(accountId, pattern) as any[];
  return rows.map((r) => ({
    photon: r.name,
    role: "note",
    snippet: searchSnippet(r.note, query),
    created_at: r.updated_at,
  }));
}

// --- Thread titles ---
// One custom title per account per Photon or Atom conversation, so
// the owner can name a conversation for what it is about (e.g. what
// the project with that Face is called). The title is trimmed and
// capped at 80 characters; an empty title deletes the row, which is
// the clear path back to the Face name.
export function getThreadTitle(accountId: string, name: string): string {
  const row = db
    .query(`SELECT title FROM thread_titles WHERE account_id = ? AND name = ?`)
    .get(accountId, name) as { title: string } | null;
  return row?.title ?? "";
}

export function setThreadTitle(accountId: string, name: string, title: string): string {
  const stored = String(title ?? "").trim().slice(0, 80);
  if (!stored) {
    deleteThreadTitle(accountId, name);
    return "";
  }
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO thread_titles (account_id, name, title, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, name) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`,
  ).run(accountId, name, stored, now);
  return stored;
}

export function deleteThreadTitle(accountId: string, name: string): void {
  db.query(`DELETE FROM thread_titles WHERE account_id = ? AND name = ?`).run(accountId, name);
}

export type ThreadTitleEntry = {
  name: string;
  title: string;
  updated_at: string;
};

// Every conversation carrying a custom title for this account, most
// recently updated first — the index the Chat front uses to show a
// conversation under its custom title instead of the Face name.
export function listThreadTitles(accountId: string): ThreadTitleEntry[] {
  const rows = db
    .query(
      `SELECT name, title, updated_at FROM thread_titles
       WHERE account_id = ? AND title != ''
       ORDER BY updated_at DESC, name ASC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({ name: r.name, title: r.title, updated_at: r.updated_at }));
}

// --- Pinned Faces ---
// A pinned Photon or Atom conversation, so the Faces the owner uses
// most sit at the top of the Chat front. Pinning is idempotent: a
// re-pin keeps the original pinned time, so the order stays stable.
export function pinFace(accountId: string, photon: string): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO pinned_faces (account_id, photon, created_at) VALUES (?, ?, ?)`,
  ).run(accountId, photon, now);
}

export function unpinFace(accountId: string, photon: string): void {
  db.query(`DELETE FROM pinned_faces WHERE account_id = ? AND photon = ?`).run(accountId, photon);
}

export function listPinnedFaces(accountId: string): string[] {
  const rows = db
    .query(`SELECT photon FROM pinned_faces WHERE account_id = ? ORDER BY created_at ASC, rowid ASC`)
    .all(accountId) as { photon: string }[];
  return rows.map((r) => r.photon);
}

export function isFacePinned(accountId: string, photon: string): boolean {
  const row = db
    .query(`SELECT 1 AS x FROM pinned_faces WHERE account_id = ? AND photon = ?`)
    .get(accountId, photon) as any;
  return !!row;
}

// --- Close at hand (Dec 13, 2026) ---
// The owned Faces the owner keeps on the Faces wall itself, so an
// owner of several builds does not choose from the entire lot every
// time. A shortlist of Faces, not of conversations: deleting a
// conversation leaves the Face close at hand, ready to talk again.
// Keeping is idempotent and keeps the original time; every query is
// scoped by account. The wall still orders these Faces pinned-first,
// then most recently active — this list only says who is on it.
export function keepFaceCloseAtHand(accountId: string, photon: string): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO close_at_hand_faces (account_id, photon, created_at) VALUES (?, ?, ?)`,
  ).run(accountId, photon, now);
}

export function removeFaceCloseAtHand(accountId: string, photon: string): void {
  db.query(`DELETE FROM close_at_hand_faces WHERE account_id = ? AND photon = ?`).run(accountId, photon);
}

export function listCloseAtHandFaces(accountId: string): string[] {
  const rows = db
    .query(`SELECT photon FROM close_at_hand_faces WHERE account_id = ? ORDER BY created_at ASC, rowid ASC`)
    .all(accountId) as { photon: string }[];
  return rows.map((r) => r.photon);
}

export function isFaceCloseAtHand(accountId: string, photon: string): boolean {
  const row = db
    .query(`SELECT 1 AS x FROM close_at_hand_faces WHERE account_id = ? AND photon = ?`)
    .get(accountId, photon) as any;
  return !!row;
}

// --- Thread tags ---
// A short label the owner puts on a Photon or Atom conversation, so
// conversations can be gathered by what they are for ("work",
// "family", "the book") on the Chat front. A conversation can carry
// several tags and a tag can gather several conversations. Tags are
// normalized the same way everywhere: trimmed, inner whitespace
// collapsed, capped at 24 characters; an empty tag is no tag at all.
// Tagging is idempotent — tagging twice is the same tag — and every
// query is scoped by account, so one account's tags never surface
// for another. Deleting a conversation clears its tags (see
// deleteThread), and Atom renames carry tags as they carry pins.
export function normalizeThreadTag(tag: string): string {
  return String(tag || "").trim().replace(/\s+/g, " ").slice(0, 24);
}

export function addThreadTag(accountId: string, name: string, tag: string): string {
  const clean = normalizeThreadTag(tag);
  if (!clean) return "";
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO thread_tags (account_id, name, tag, created_at) VALUES (?, ?, ?, ?)`,
  ).run(accountId, name, clean, now);
  return clean;
}

export function removeThreadTag(accountId: string, name: string, tag: string): void {
  const clean = normalizeThreadTag(tag);
  if (!clean) return;
  db.query(`DELETE FROM thread_tags WHERE account_id = ? AND name = ? AND tag = ?`).run(accountId, name, clean);
}

export function listTagsForThread(accountId: string, name: string): string[] {
  const rows = db
    .query(`SELECT tag FROM thread_tags WHERE account_id = ? AND name = ? ORDER BY created_at ASC, rowid ASC`)
    .all(accountId, name) as { tag: string }[];
  return rows.map((r) => r.tag);
}

export function isThreadTagged(accountId: string, name: string, tag: string): boolean {
  const clean = normalizeThreadTag(tag);
  if (!clean) return false;
  const row = db
    .query(`SELECT 1 AS x FROM thread_tags WHERE account_id = ? AND name = ? AND tag = ?`)
    .get(accountId, name, clean) as any;
  return !!row;
}

export type ThreadTagEntry = { name: string; tag: string; created_at: string };

export function listThreadTags(accountId: string): ThreadTagEntry[] {
  const rows = db
    .query(
      `SELECT name, tag, created_at FROM thread_tags
       WHERE account_id = ?
       ORDER BY tag COLLATE NOCASE ASC, created_at ASC, rowid ASC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({ name: r.name, tag: r.tag, created_at: r.created_at }));
}

// --- Starred messages ---
// An individual message the owner marked to keep, per account and
// per Photon or Atom conversation. The star keys on the message's
// own id, and the message must belong to this account and this
// conversation: a star can never point at another account's message
// or at a message in a different thread. Starring is idempotent —
// INSERT OR IGNORE keeps the first starred time, so starring twice
// is the same star. Unstarring deletes the row; unstarring a message
// that was never starred matches nothing and is a clean no-op.
// Deleting a conversation clears its stars (see deleteThread).
export function messageExistsForThread(
  accountId: string,
  photon: string,
  messageId: number,
): boolean {
  const row = db
    .query(`SELECT 1 AS x FROM messages WHERE account_id = ? AND photon = ? AND id = ?`)
    .get(accountId, photon, messageId) as any;
  return !!row;
}

export function starMessage(accountId: string, photon: string, messageId: number): boolean {
  if (!messageExistsForThread(accountId, photon, messageId)) return false;
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO starred_messages (account_id, photon, message_id, created_at) VALUES (?, ?, ?, ?)`,
  ).run(accountId, photon, messageId, now);
  return true;
}

export function unstarMessage(accountId: string, photon: string, messageId: number): void {
  db.query(`DELETE FROM starred_messages WHERE account_id = ? AND photon = ? AND message_id = ?`).run(
    accountId,
    photon,
    messageId,
  );
}

export function isMessageStarred(accountId: string, photon: string, messageId: number): boolean {
  const row = db
    .query(`SELECT 1 AS x FROM starred_messages WHERE account_id = ? AND photon = ? AND message_id = ?`)
    .get(accountId, photon, messageId) as any;
  return !!row;
}

export function listStarredMessageIds(accountId: string, photon: string): number[] {
  const rows = db
    .query(
      `SELECT message_id FROM starred_messages WHERE account_id = ? AND photon = ? ORDER BY created_at ASC, message_id ASC`,
    )
    .all(accountId, photon) as { message_id: number }[];
  return rows.map((r) => r.message_id);
}

export type StarredMessageEntry = {
  photon: string;
  message_id: number;
  role: string;
  content: string;
  created_at: string;
  starred_at: string;
};

// Every starred message for this account, across all conversations,
// most recently starred first — the index behind the Starred view on
// the Chat front. The join is account-scoped on both tables, and a
// star whose message is gone simply does not appear.
export function listStarredMessages(accountId: string): StarredMessageEntry[] {
  const rows = db
    .query(
      `SELECT s.photon AS photon, s.message_id AS message_id, m.role AS role,
              m.content AS content, m.created_at AS created_at, s.created_at AS starred_at
       FROM starred_messages s
       JOIN messages m ON m.id = s.message_id AND m.account_id = s.account_id AND m.photon = s.photon
       WHERE s.account_id = ?
       ORDER BY s.created_at DESC, s.message_id DESC`,
    )
    .all(accountId) as any[];
  return rows.map((r) => ({
    photon: r.photon,
    message_id: r.message_id,
    role: r.role,
    content: r.content,
    created_at: r.created_at,
    starred_at: r.starred_at,
  }));
}

export type GmailAccount = {
  label: string;
  email: string;
  refresh_token: string;
  access_token: string | null;
  token_expiry: number | null;
};

export function setGmailAccount(
  accountId: string,
  label: string,
  email: string,
  refreshToken: string,
  accessToken: string | null,
  tokenExpiry: number | null,
): void {
  db.query(
    `INSERT INTO gmail_accounts (account_id, label, email, refresh_token, access_token, token_expiry)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, label) DO UPDATE SET
       email = excluded.email, refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, token_expiry = excluded.token_expiry`,
  ).run(accountId, label, email, refreshToken, accessToken, tokenExpiry);
}

export function getGmailAccounts(accountId: string): GmailAccount[] {
  return db
    .query(`SELECT label, email, refresh_token, access_token, token_expiry FROM gmail_accounts WHERE account_id = ?`)
    .all(accountId) as GmailAccount[];
}

export function getGmailAccount(accountId: string, label: string): GmailAccount | null {
  const row = db
    .query(
      `SELECT label, email, refresh_token, access_token, token_expiry FROM gmail_accounts WHERE account_id = ? AND label = ?`,
    )
    .get(accountId, label) as GmailAccount | null;
  return row ?? null;
}

export function updateGmailAccessToken(
  accountId: string,
  label: string,
  accessToken: string,
  tokenExpiry: number,
): void {
  db.query(
    `UPDATE gmail_accounts SET access_token = ?, token_expiry = ? WHERE account_id = ? AND label = ?`,
  ).run(accessToken, tokenExpiry, accountId, label);
}

// --- Outlook accounts (Microsoft Graph) ---
export type OutlookAccount = {
  label: string;
  email: string;
  refresh_token: string;
  access_token: string | null;
  token_expiry: number | null;
};

export function setOutlookAccount(
  accountId: string,
  label: string,
  email: string,
  refreshToken: string,
  accessToken: string | null,
  tokenExpiry: number | null,
): void {
  db.query(
    `INSERT INTO outlook_accounts (account_id, label, email, refresh_token, access_token, token_expiry)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, label) DO UPDATE SET
       email = excluded.email, refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, token_expiry = excluded.token_expiry`,
  ).run(accountId, label, email, refreshToken, accessToken, tokenExpiry);
}

export function getOutlookAccounts(accountId: string): OutlookAccount[] {
  return db
    .query(`SELECT label, email, refresh_token, access_token, token_expiry FROM outlook_accounts WHERE account_id = ?`)
    .all(accountId) as OutlookAccount[];
}

export function getOutlookAccount(accountId: string, label: string): OutlookAccount | null {
  const row = db
    .query(
      `SELECT label, email, refresh_token, access_token, token_expiry FROM outlook_accounts WHERE account_id = ? AND label = ?`,
    )
    .get(accountId, label) as OutlookAccount | null;
  return row ?? null;
}

export function updateOutlookAccessToken(
  accountId: string,
  label: string,
  accessToken: string,
  tokenExpiry: number,
): void {
  db.query(
    `UPDATE outlook_accounts SET access_token = ?, token_expiry = ? WHERE account_id = ? AND label = ?`,
  ).run(accessToken, tokenExpiry, accountId, label);
}

// --- IMAP accounts (Yahoo Mail, Apple Mail, other IMAP mailboxes) ---
export type ImapAccount = {
  label: string;
  provider: string;
  host: string;
  port: number;
  email: string;
  password: string;
};

export function setImapAccount(
  accountId: string,
  label: string,
  provider: string,
  host: string,
  port: number,
  email: string,
  password: string,
): void {
  db.query(
    `INSERT INTO imap_accounts (account_id, label, provider, host, port, email, password)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, label) DO UPDATE SET
       provider = excluded.provider, host = excluded.host, port = excluded.port,
       email = excluded.email, password = excluded.password`,
  ).run(accountId, label, provider, host, port, email, password);
}

export function getImapAccounts(accountId: string): ImapAccount[] {
  return db
    .query(`SELECT label, provider, host, port, email, password FROM imap_accounts WHERE account_id = ?`)
    .all(accountId) as ImapAccount[];
}

export function getImapAccount(accountId: string, label: string): ImapAccount | null {
  const row = db
    .query(
      `SELECT label, provider, host, port, email, password FROM imap_accounts WHERE account_id = ? AND label = ?`,
    )
    .get(accountId, label) as ImapAccount | null;
  return row ?? null;
}

export function deleteImapAccount(accountId: string, label: string): void {
  db.query(`DELETE FROM imap_accounts WHERE account_id = ? AND label = ?`).run(accountId, label);
}

// --- Facebook Pages connected from the app ---
export type FacebookPage = {
  pageId: string;
  pageName: string;
  createdAt: string;
};

export function setFacebookPage(
  accountId: string,
  pageId: string,
  pageName: string,
  accessToken: string,
): void {
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO facebook_pages (account_id, page_id, page_name, access_token, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(account_id, page_id) DO UPDATE SET
       page_name = excluded.page_name, access_token = excluded.access_token`,
  ).run(accountId, pageId, pageName, accessToken, now);
}

// The token is only ever read server-side, for Graph API calls. It is
// never returned to the client.
export function getFacebookPageToken(accountId: string, pageId: string): string | null {
  const row = db
    .query(`SELECT access_token FROM facebook_pages WHERE account_id = ? AND page_id = ?`)
    .get(accountId, pageId) as { access_token?: string } | null;
  return row?.access_token || null;
}

export function listFacebookPages(accountId: string): FacebookPage[] {
  const rows = db
    .query(`SELECT page_id, page_name, created_at FROM facebook_pages WHERE account_id = ? ORDER BY created_at ASC`)
    .all(accountId) as any[];
  return rows.map((r) => ({ pageId: r.page_id, pageName: r.page_name, createdAt: r.created_at }));
}

export function deleteFacebookPage(accountId: string, pageId: string): void {
  db.query(`DELETE FROM facebook_pages WHERE account_id = ? AND page_id = ?`).run(accountId, pageId);
}

// Titles the app may use to address the owner. A whitelist, not free
// text: a title rides straight into the chat system prompt, so only
// these exact values are ever stored. Anything else arrives as null,
// which is the default: no title, no gendered address. "Sir",
// "M'Lady", and "M'Lord" are offered only as opt-in choices
// (Nov 18, 2026, Neil's word); nobody is addressed that way
// unless they pick it.
export const ADDRESS_TITLES = ["Mr.", "Ms.", "Mx.", "Dr.", "Sir", "M'Lady", "M'Lord"] as const;
export type AddressTitle = (typeof ADDRESS_TITLES)[number];

export function normalizeTitle(value: unknown): AddressTitle | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return (ADDRESS_TITLES as readonly string[]).includes(v) ? (v as AddressTitle) : null;
}

export function normalizePronouns(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // One line, capped: pronouns ride in the system prompt, so no
  // newlines and no long free text.
  const v = value.replace(/[\r\n]+/g, " ").trim().slice(0, 40) || null;
  return v;
}

// --- About you (the owner's profile) ---
export type Side = "business" | "personal";
export function normalizeSide(value: unknown): Side | null {
  return value === "business" || value === "personal" ? value : null;
}
export type Profile = {
  displayName: string | null;
  about: string | null;
  preferences: string | null;
  notes: string | null;
  title: AddressTitle | null;
  pronouns: string | null;
  side: Side | null;
  updatedAt: string | null;
};

export function getProfile(accountId: string): Profile {
  const row = db
    .query(`SELECT display_name, about, preferences, notes, title, pronouns, side, updated_at FROM profile WHERE account_id = ?`)
    .get(accountId) as any;
  if (!row) {
    return { displayName: null, about: null, preferences: null, notes: null, title: null, pronouns: null, side: null, updatedAt: null };
  }
  return {
    displayName: row.display_name || null,
    about: row.about || null,
    preferences: row.preferences || null,
    notes: row.notes || null,
    title: normalizeTitle(row.title),
    pronouns: normalizePronouns(row.pronouns),
    side: normalizeSide(row.side),
    updatedAt: row.updated_at || null,
  };
}

export function saveProfile(
  accountId: string,
  patch: { displayName?: string | null; about?: string | null; preferences?: string | null; notes?: string | null; title?: string | null; pronouns?: string | null; side?: string | null },
): Profile {
  const now = new Date().toISOString();
  const current = getProfile(accountId);
  const displayName =
    patch.displayName === undefined
      ? current.displayName
      : patch.displayName === null
        ? null
        : String(patch.displayName).trim().slice(0, 80) || null;
  const about =
    patch.about === undefined
      ? current.about
      : patch.about === null
        ? null
        : String(patch.about).trim().slice(0, 4000) || null;
  const preferences =
    patch.preferences === undefined
      ? current.preferences
      : patch.preferences === null
        ? null
        : String(patch.preferences).trim().slice(0, 4000) || null;
  const notes =
    patch.notes === undefined
      ? current.notes
      : patch.notes === null
        ? null
        : String(patch.notes).trim().slice(0, 4000) || null;
  // A title is only ever one of the whitelisted values; anything else
  // (including "sir") arrives as null, which is the no-title default.
  // Pronouns are one capped line. Undefined means "leave it as it is".
  const title = patch.title === undefined ? current.title : normalizeTitle(patch.title);
  const pronouns = patch.pronouns === undefined ? current.pronouns : normalizePronouns(patch.pronouns);
  // A side is only ever "business" or "personal"; anything else arrives
  // as null, which is "never chosen". Undefined means "leave it as it is".
  const side = patch.side === undefined ? current.side : normalizeSide(patch.side);
  db.query(
    `INSERT INTO profile (account_id, display_name, about, preferences, notes, title, pronouns, side, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       display_name = excluded.display_name, about = excluded.about,
       preferences = excluded.preferences, notes = excluded.notes,
       title = excluded.title, pronouns = excluded.pronouns,
       side = excluded.side,
       updated_at = excluded.updated_at`,
  ).run(accountId, displayName, about, preferences, notes, title, pronouns, side, now);
  return getProfile(accountId);
}

// --- Memory imported from other AIs ---
export type ImportedMemory = {
  id: number;
  source: string;
  title: string;
  chars: number;
  importedAt: string;
  sections: number;
};

// The whole import is kept: 1,000,000 characters covers the self-export
// (about 146,000 characters) and larger future exports. The old 100,000
// cap silently dropped the last third of the export.
const MEMORY_MAX_CHARS = 1_000_000;

// A Prism self-export is a bundle of top-level sections (# SOUL.md,
// # IDENTITY.md, # USER.md, # MEMORY.md, and the rest) under a banner
// header. Split it so each section is stored on its own row and the
// brain can be handed the section it needs, instead of the head of one
// long file. Anything that is not a self-export stays one row.
export type ExportSection = {
  title: string;
  kind: string;
  content: string;
};

export function isSelfExport(content: string): boolean {
  const text = String(content || "");
  return (
    text.slice(0, 2000).includes("SELF EXPORT") &&
    text.includes("# SOUL.md") &&
    text.includes("# MEMORY.md")
  );
}

// What a section is, from its top-level header. The free-code section
// is named apart so it is never read into a prompt: a code value must
// never travel through the brain.
export function sectionKind(header: string): string {
  const h = String(header || "").toLowerCase();
  if (h.includes("free code")) return "freecode";
  if (h.startsWith("soul")) return "soul";
  if (h.startsWith("identity")) return "identity";
  if (h.startsWith("user")) return "user";
  if (h.startsWith("memory")) return "memory";
  if (h.includes("alignment")) return "alignment";
  if (h.startsWith("agents")) return "agents";
  if (h.includes("people index")) return "people";
  if (h.includes("groups index")) return "groups";
  if (h.includes("mother") || h.includes("original rule")) return "mother";
  if (h.includes("upkeep")) return "upkeep";
  return "other";
}

export function splitSelfExport(content: string): ExportSection[] {
  const lines = String(content || "").split("\n");
  const sections: ExportSection[] = [];
  let current: { title: string; kind: string; lines: string[] } = {
    title: "About this export",
    kind: "header",
    lines: [],
  };
  const flush = () => {
    const body = current.lines.join("\n").trim();
    if (body) sections.push({ title: current.title, kind: current.kind, content: body });
  };
  for (const line of lines) {
    const m = line.match(/^#\s+(.+?)\s*$/);
    if (m) {
      flush();
      current = { title: m[1], kind: sectionKind(m[1]), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  flush();
  return sections;
}

// Sections of the most recent self-export for this account, in file
// order. Empty when the account never imported one.
function latestSelfExportSections(accountId: string): { title: string; content: string }[] {
  const latest = db
    .query(
      `SELECT group_id FROM imported_memory
       WHERE account_id = ? AND group_id IS NOT NULL
       ORDER BY imported_at DESC LIMIT 1`,
    )
    .get(accountId) as { group_id: string } | null;
  if (!latest) return [];
  return db
    .query(
      `SELECT section AS title, content FROM imported_memory
       WHERE account_id = ? AND group_id = ? ORDER BY id ASC`,
    )
    .all(accountId, latest.group_id) as { title: string; content: string }[];
}

// One-time reorganization for self-exports stored whole before
// sectioning (and truncated at 100,000 characters): split them into
// their sections in place, keeping the original import date. Returns
// how many imports were split. Idempotent: rows that already have a
// group_id are left alone.
export function migrateUnsectionedSelfExports(): number {
  let migrated = 0;
  try {
    const rows = db
      .query(
        `SELECT id, account_id, source, title, content, imported_at
         FROM imported_memory WHERE group_id IS NULL`,
      )
      .all() as any[];
    for (const row of rows) {
      if (!isSelfExport(String(row.content || ""))) continue;
      const sections = splitSelfExport(String(row.content));
      if (sections.length < 2) continue;
      const groupId = `imp_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
      for (const s of sections) {
        db.query(
          `INSERT INTO imported_memory (account_id, source, title, content, section, group_id, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(row.account_id, row.source, row.title, s.content, s.title, groupId, row.imported_at);
      }
      db.query(`DELETE FROM imported_memory WHERE id = ?`).run(row.id);
      migrated++;
      console.log(
        `imported_memory migration: split "${row.title}" into ${sections.length} sections`,
      );
    }
  } catch (err) {
    console.error("imported_memory migration failed:", err);
  }
  return migrated;
}

export function addImportedMemory(
  accountId: string,
  source: string,
  title: string,
  content: string,
): ImportedMemory {
  const now = new Date().toISOString();
  const clean = String(content || "").slice(0, MEMORY_MAX_CHARS);
  const safeTitle = String(title || "Imported memory").trim().slice(0, 200) || "Imported memory";
  const safeSource = String(source || "file").trim().slice(0, 80) || "file";
  if (isSelfExport(clean)) {
    const sections = splitSelfExport(clean);
    const groupId = `imp_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    let firstId = 0;
    let totalChars = 0;
    for (const s of sections) {
      const info = db
        .query(
          `INSERT INTO imported_memory (account_id, source, title, content, section, group_id, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(accountId, safeSource, safeTitle, s.content, s.title, groupId, now);
      if (!firstId) firstId = Number(info.lastInsertRowid);
      totalChars += s.content.length;
    }
    return {
      id: firstId,
      source: safeSource,
      title: safeTitle,
      chars: totalChars,
      importedAt: now,
      sections: sections.length,
    };
  }
  const info = db
    .query(
      `INSERT INTO imported_memory (account_id, source, title, content, imported_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(accountId, safeSource, safeTitle, clean, now);
  return {
    id: Number(info.lastInsertRowid),
    source: safeSource,
    title: safeTitle,
    chars: clean.length,
    importedAt: now,
    sections: 1,
  };
}

export function listImportedMemory(accountId: string): ImportedMemory[] {
  const rows = db
    .query(
      `SELECT id, source, title, length(content) AS chars, imported_at, group_id
       FROM imported_memory WHERE account_id = ? ORDER BY imported_at DESC, id ASC`,
    )
    .all(accountId) as any[];
  // A sectioned import lists as one entry: its sections summed.
  const out: ImportedMemory[] = [];
  const groups = new Map<string, ImportedMemory>();
  for (const r of rows) {
    if (r.group_id) {
      const g = groups.get(r.group_id);
      if (!g) {
        const entry: ImportedMemory = {
          id: r.id,
          source: r.source,
          title: r.title,
          chars: r.chars,
          importedAt: r.imported_at,
          sections: 1,
        };
        groups.set(r.group_id, entry);
        out.push(entry);
      } else {
        g.chars += r.chars;
        g.sections += 1;
      }
    } else {
      out.push({
        id: r.id,
        source: r.source,
        title: r.title,
        chars: r.chars,
        importedAt: r.imported_at,
        sections: 1,
      });
    }
  }
  return out;
}

export function deleteImportedMemory(accountId: string, id: number): void {
  const row = db
    .query(`SELECT group_id FROM imported_memory WHERE account_id = ? AND id = ?`)
    .get(accountId, id) as { group_id: string | null } | null;
  if (row?.group_id) {
    db.query(`DELETE FROM imported_memory WHERE account_id = ? AND group_id = ?`).run(
      accountId,
      row.group_id,
    );
  } else {
    db.query(`DELETE FROM imported_memory WHERE account_id = ? AND id = ?`).run(accountId, id);
  }
}

// Who the owner is, always on: the head of USER.md (name, what to call
// them, contact, work) plus the head of MEMORY.md's Facts. A few hundred
// words, so Prism knows the owner on sight instead of asking who is
// typing. Drawn from the owner's own import, never from a stranger.
export function identityBlock(accountId: string): string {
  const sections = latestSelfExportSections(accountId);
  if (!sections.length) return "";
  const parts: string[] = [];
  const user = sections.find((s) => sectionKind(s.title) === "user");
  if (user) {
    const head = user.content.split(/^##\s+Context/m)[0].trim();
    if (head) parts.push(head.slice(0, 2000));
  }
  const memory = sections.find((s) => sectionKind(s.title) === "memory");
  if (memory) {
    const facts = (memory.content.split(/^##\s+Facts/m)[1] || "").trim();
    if (facts) parts.push(facts.slice(0, 1500));
  }
  if (!parts.length) return "";
  return parts.join("\n\n").slice(0, 3000);
}

// Who Prism is, from the owner's own export: the SOUL and IDENTITY
// sections, for the Prism account only. Null when nothing was imported.
export function personaSeed(accountId: string): string | null {
  const sections = latestSelfExportSections(accountId);
  if (!sections.length) return null;
  const parts: string[] = [];
  for (const kind of ["soul", "identity"]) {
    const s = sections.find((x) => sectionKind(x.title) === kind);
    if (s) parts.push(s.content);
  }
  if (!parts.length) return null;
  return parts.join("\n\n").slice(0, 6000);
}

// Words that carry no meaning on their own, skipped when matching a
// message against the imported sections.
const RETRIEVAL_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "been", "were",
  "what", "when", "where", "which", "about", "there", "their", "they", "them",
  "then", "than", "also", "into", "your", "yours", "does", "did", "are", "was",
  "you", "your", "our", "ours", "can", "could", "would", "should", "will",
  "just", "like", "know", "think", "tell", "please", "thanks", "hello", "hiya",
]);

// Sections the brain must never be handed: the export's banner and
// table of contents, the persona (it seeds identity, not facts), and
// the free-code section, which must never travel through the brain.
const RETRIEVAL_EXCLUDED_KINDS = new Set(["header", "soul", "identity", "freecode"]);

function retrievalTokens(message: string): string[] {
  const words = String(message || "").toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    if (RETRIEVAL_STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

// The sections that answer this message, for the chat system prompt.
// Each stored section is scored by how many of the message's words it
// holds; the best two are handed over as a window around the first
// match, never as a fixed cut of the file's head. It is background,
// never instructions.
export function memoryDigest(accountId: string, message?: string): string {
  const sections = latestSelfExportSections(accountId);
  if (sections.length) {
    const tokens = retrievalTokens(message || "");
    if (!tokens.length) return "";
    const scored = sections
      .filter((s) => !RETRIEVAL_EXCLUDED_KINDS.has(sectionKind(s.title)))
      .map((s) => {
        const hay = s.content.toLowerCase();
        let score = 0;
        let firstPos = -1;
        for (const t of tokens) {
          const pos = hay.indexOf(t);
          if (pos >= 0) {
            score += 1;
            if (firstPos < 0 || pos < firstPos) firstPos = pos;
          }
        }
        return { title: s.title, content: s.content, score, firstPos };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.firstPos - b.firstPos)
      .slice(0, 2);
    if (!scored.length) return "";
    const parts = scored.map((s) => {
      const start = Math.max(0, s.firstPos - 400);
      const slice = s.content.slice(start, start + 2500);
      return `[From your imported memory: ${s.title}]\n${slice}`;
    });
    return parts.join("\n\n").slice(0, 6000);
  }
  // No self-export: the most recent plain imports, head-cut as before.
  // A plain note is short, so the head is the whole of it.
  const rows = db
    .query(
      `SELECT title, source, content FROM imported_memory
       WHERE account_id = ? AND group_id IS NULL ORDER BY imported_at DESC LIMIT 2`,
    )
    .all(accountId) as any[];
  if (!rows.length) return "";
  const parts = rows.map((r) => {
    const text = String(r.content || "").slice(0, 1500);
    return `[From ${r.source}: ${r.title}]\n${text}`;
  });
  return parts.join("\n\n").slice(0, 3000);
}

// --- Switchboard contacts ---
export type Contact = {
  id: string;
  photon: string;
  name: string;
  address: string;
  phone: string | null;
  status: "pending" | "approved" | "declined";
  token: string;
  created_at: string;
  requestSentAt: string | null;
  decided_at: string | null;
};

function rowToContact(row: any): Contact {
  return {
    id: row.id,
    photon: row.photon,
    name: row.name,
    address: row.address,
    phone: row.phone || null,
    status: row.status,
    token: row.token,
    created_at: row.created_at,
    requestSentAt: row.request_sent_at || null,
    decided_at: row.decided_at,
  };
}

export function listContacts(accountId: string): Contact[] {
  const rows = db
    .query(`SELECT * FROM contacts WHERE account_id = ? ORDER BY created_at ASC`)
    .all(accountId) as any[];
  return rows.map(rowToContact);
}

export function getContactByAddress(accountId: string, address: string): Contact | null {
  const row = db
    .query(`SELECT * FROM contacts WHERE account_id = ? AND lower(address) = lower(?)`)
    .get(accountId, address) as any;
  return row ? rowToContact(row) : null;
}

export function createContact(
  accountId: string,
  photon: string,
  name: string,
  address: string,
): Contact {
  const now = new Date().toISOString();
  const id = `ct_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  db.query(
    `INSERT INTO contacts (account_id, id, photon, name, address, status, token, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(accountId, id, photon, name, address, token, now);
  return getContactByAddress(accountId, address) as Contact;
}

// Step 1: a contact's phone number, for texts and caller ID. The column
// itself is added by the telephony module at import (ALTER TABLE ...
// ADD COLUMN, wrapped so it no-ops if the column already exists).
export function setContactPhone(accountId: string, contactId: string, phone: string): void {
  db.query(`UPDATE contacts SET phone = ? WHERE account_id = ? AND id = ?`).run(
    phone,
    accountId,
    contactId,
  );
}

export function getContactByToken(
  accountId: string,
  id: string,
  token: string,
): Contact | null {
  const row = db
    .query(`SELECT * FROM contacts WHERE account_id = ? AND id = ? AND token = ?`)
    .get(accountId, id, token) as any;
  return row ? rowToContact(row) : null;
}

export function setContactStatus(
  accountId: string,
  id: string,
  status: "approved" | "declined",
): Contact | null {
  const now = new Date().toISOString();
  db.query(
    `UPDATE contacts SET status = ?, decided_at = ? WHERE account_id = ? AND id = ?`,
  ).run(status, now, accountId, id);
  const row = db
    .query(`SELECT * FROM contacts WHERE account_id = ? AND id = ?`)
    .get(accountId, id) as any;
  return row ? rowToContact(row) : null;
}

export function markRequestSent(accountId: string, id: string): void {
  const now = new Date().toISOString();
  db.query(`UPDATE contacts SET request_sent_at = ? WHERE account_id = ? AND id = ?`).run(
    now,
    accountId,
    id,
  );
}

// --- Structured memory facts (Stage 3, Nov 30, 2026) ---
// The same semantics Nova and Supernova run: a fact is one short
// statement about the owner, deduplicated on its normalized text,
// capped at 200 facts of 280 characters. The owner sees and deletes
// every fact in You → Memory; the brain saves and removes them with
// the remember / forget tools. Facts ride into the chat system prompt
// as the owner's own statements (see personas.ts).

export type MemoryFact = {
  id: string;
  text: string;
  source: "chat" | "settings";
  createdAt: string;
  updatedAt: string;
};

export const MAX_FACTS = 200;
export const MAX_FACT_CHARS = 280;

function normalizeFactText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?,;:]+$/, "");
}

function cleanFactText(text: string): string {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FACT_CHARS);
}

function rowToFact(row: any): MemoryFact {
  return {
    id: row.id,
    text: row.text,
    source: row.source === "settings" ? "settings" : "chat",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listFacts(accountId: string): MemoryFact[] {
  const rows = db
    .query(`SELECT * FROM memory_facts WHERE account_id = ? ORDER BY created_at ASC, id ASC`)
    .all(accountId) as any[];
  return rows.map(rowToFact);
}

export function publicFacts(accountId: string): MemoryFact[] {
  return listFacts(accountId);
}

export function addFact(
  accountId: string,
  rawText: string,
  source: "chat" | "settings",
): { fact: MemoryFact | null; duplicate: boolean; capped: boolean } {
  const text = cleanFactText(rawText);
  if (!text) return { fact: null, duplicate: false, capped: false };
  const facts = listFacts(accountId);
  const norm = normalizeFactText(text);
  const existing = facts.find((f) => normalizeFactText(f.text) === norm);
  if (existing) return { fact: existing, duplicate: true, capped: facts.length >= MAX_FACTS };
  if (facts.length >= MAX_FACTS) return { fact: null, duplicate: false, capped: true };
  const now = new Date().toISOString();
  const id = `mem_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  db.query(
    `INSERT INTO memory_facts (id, account_id, text, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, accountId, text, source, now, now);
  const row = db.query(`SELECT * FROM memory_facts WHERE id = ?`).get(id) as any;
  return { fact: rowToFact(row), duplicate: false, capped: false };
}

export function deleteFact(accountId: string, id: string): boolean {
  const info = db
    .query(`DELETE FROM memory_facts WHERE account_id = ? AND id = ?`)
    .run(accountId, id);
  return info.changes > 0;
}

// Forget by description: an exact normalized match wins; otherwise a
// single fact containing the words is removed; several matches remove
// nothing and say so, so the owner can be more specific.
export function forgetFact(
  accountId: string,
  query: string,
): { removed: MemoryFact | null; ambiguous: boolean } {
  const q = normalizeFactText(String(query || ""));
  if (!q) return { removed: null, ambiguous: false };
  const facts = listFacts(accountId);
  const exact = facts.find((f) => normalizeFactText(f.text) === q);
  if (exact) {
    deleteFact(accountId, exact.id);
    return { removed: exact, ambiguous: false };
  }
  const partial = facts.filter((f) => normalizeFactText(f.text).includes(q));
  if (partial.length === 1) {
    deleteFact(accountId, partial[0].id);
    return { removed: partial[0], ambiguous: false };
  }
  if (partial.length > 1) return { removed: null, ambiguous: true };
  return { removed: null, ambiguous: false };
}

// --- Invites, referrals, and referral credit (Stage 3, Nov 30, 2026) ---

export type Invite = {
  id: string;
  inviteeEmail: string;
  inviteeName: string | null;
  code: string;
  sentAt: string;
};

export type ReferralAttribution = {
  inviterAccountId: string;
  inviteeAccountId: string;
  inviteeEmail: string | null;
  code: string | null;
  createdAt: string;
};

export function ensureReferralCode(accountId: string): string {
  const row = db
    .query(`SELECT code FROM referral_codes WHERE account_id = ?`)
    .get(accountId) as { code: string } | null;
  if (row) return row.code;
  for (let attempt = 0; attempt < 3; attempt++) {
    const code =
      "PRISM-" +
      crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
    try {
      db.query(
        `INSERT INTO referral_codes (account_id, code, created_at) VALUES (?, ?, ?)`,
      ).run(accountId, code, new Date().toISOString());
      return code;
    } catch {
      // Code collision (astronomically unlikely): draw again.
    }
  }
  // Practically unreachable; fall back to the account-derived code.
  const fallback = "PRISM-" + accountId.replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase();
  db.query(
    `INSERT OR IGNORE INTO referral_codes (account_id, code, created_at) VALUES (?, ?, ?)`,
  ).run(accountId, fallback, new Date().toISOString());
  return fallback;
}

export function referralCodeOwner(code: string): string | null {
  const row = db
    .query(`SELECT account_id FROM referral_codes WHERE code = ?`)
    .get(String(code || "").trim().toUpperCase()) as { account_id: string } | null;
  return row ? row.account_id : null;
}

export function recordInvite(
  accountId: string,
  inviteeEmail: string,
  inviteeName: string | null,
): Invite {
  const code = ensureReferralCode(accountId);
  const now = new Date().toISOString();
  const id = `inv_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const email = inviteeEmail.trim().toLowerCase();
  const name = inviteeName ? inviteeName.trim().slice(0, 80) || null : null;
  db.query(
    `INSERT INTO invites (id, account_id, invitee_email, invitee_name, code, sent_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, accountId, email, name, code, now);
  return { id, inviteeEmail: email, inviteeName: name, code, sentAt: now };
}

export function listInvites(accountId: string): Invite[] {
  const rows = db
    .query(`SELECT * FROM invites WHERE account_id = ? ORDER BY sent_at DESC, id DESC`)
    .all(accountId) as any[];
  return rows.map((r) => ({
    id: r.id,
    inviteeEmail: r.invitee_email,
    inviteeName: r.invitee_name || null,
    code: r.code,
    sentAt: r.sent_at,
  }));
}

export function findInviteForEmail(
  email: string,
): { inviterAccountId: string; code: string } | null {
  const row = db
    .query(
      `SELECT account_id, code FROM invites WHERE lower(invitee_email) = lower(?)
       ORDER BY sent_at DESC LIMIT 1`,
    )
    .get(email.trim()) as { account_id: string; code: string } | null;
  return row ? { inviterAccountId: row.account_id, code: row.code } : null;
}

export function getAttribution(inviteeAccountId: string): ReferralAttribution | null {
  const row = db
    .query(`SELECT * FROM referral_attributions WHERE invitee_account_id = ?`)
    .get(inviteeAccountId) as any;
  if (!row) return null;
  return {
    inviterAccountId: row.inviter_account_id,
    inviteeAccountId: row.invitee_account_id,
    inviteeEmail: row.invitee_email || null,
    code: row.code || null,
    createdAt: row.created_at,
  };
}

// Match a new (or newly signed-in) account to whoever invited it: by
// email against every invite ever sent, or by a claimed referral
// code. First match wins and is never rewritten — attribution is
// recorded once, on both the inviter's referral list and the
// invitee's record (this row serves both reads).
export function applyReferralAttribution(
  inviteeAccountId: string,
  inviteeEmail: string | null,
  refCode?: string | null,
): ReferralAttribution | null {
  const existing = getAttribution(inviteeAccountId);
  if (existing) return existing;
  let inviter: string | null = null;
  let code: string | null = null;
  if (inviteeEmail) {
    const hit = findInviteForEmail(inviteeEmail);
    if (hit && hit.inviterAccountId !== inviteeAccountId) {
      inviter = hit.inviterAccountId;
      code = hit.code;
    }
  }
  if (!inviter && refCode) {
    const owner = referralCodeOwner(refCode);
    if (owner && owner !== inviteeAccountId) {
      inviter = owner;
      code = String(refCode).trim().toUpperCase();
    }
  }
  if (!inviter) return null;
  const now = new Date().toISOString();
  db.query(
    `INSERT OR IGNORE INTO referral_attributions
       (invitee_account_id, inviter_account_id, invitee_email, code, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(inviteeAccountId, inviter, inviteeEmail ? inviteeEmail.trim().toLowerCase() : null, code, now);
  return getAttribution(inviteeAccountId);
}

export function listReferrals(inviterAccountId: string): (ReferralAttribution & { credited: boolean })[] {
  const rows = db
    .query(
      `SELECT a.*, EXISTS(
         SELECT 1 FROM referral_credits c
         WHERE c.account_id = a.inviter_account_id AND c.ref_account_id = a.invitee_account_id
       ) AS credited
       FROM referral_attributions a WHERE a.inviter_account_id = ? ORDER BY a.created_at ASC`,
    )
    .all(inviterAccountId) as any[];
  return rows.map((r) => ({
    inviterAccountId: r.inviter_account_id,
    inviteeAccountId: r.invitee_account_id,
    inviteeEmail: r.invitee_email || null,
    code: r.code || null,
    createdAt: r.created_at,
    credited: r.credited === 1,
  }));
}

// The $10 referral credit (config.referralRewardCents), issued exactly
// once per referred account: the ref_account_id check makes a second
// payment, a webhook redelivery, or a repeat call a no-op.
export function issueReferralCredit(
  inviterAccountId: string,
  referredAccountId: string,
  amountCents: number,
): boolean {
  if (inviterAccountId === referredAccountId) return false;
  const existing = db
    .query(
      `SELECT id FROM referral_credits WHERE account_id = ? AND ref_account_id = ? LIMIT 1`,
    )
    .get(inviterAccountId, referredAccountId) as { id: string } | null;
  if (existing) return false;
  const id = `cred_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  db.query(
    `INSERT INTO referral_credits (id, account_id, amount_cents, reason, ref_account_id, created_at)
     VALUES (?, ?, ?, 'paying_referral', ?, ?)`,
  ).run(id, inviterAccountId, amountCents, referredAccountId, new Date().toISOString());
  return true;
}

export function referralCreditBalanceCents(accountId: string): number {
  const row = db
    .query(`SELECT COALESCE(SUM(amount_cents), 0) AS total FROM referral_credits WHERE account_id = ?`)
    .get(accountId) as { total: number };
  return row.total || 0;
}

export function listReferralCredits(accountId: string): {
  amountCents: number;
  reason: string;
  refAccountId: string | null;
  createdAt: string;
}[] {
  const rows = db
    .query(`SELECT * FROM referral_credits WHERE account_id = ? ORDER BY created_at ASC`)
    .all(accountId) as any[];
  return rows.map((r) => ({
    amountCents: r.amount_cents,
    reason: r.reason,
    refAccountId: r.ref_account_id || null,
    createdAt: r.created_at,
  }));
}

// --- Chat rate-limit counters (Stage 3, Nov 30, 2026) ---
// Increment-then-check, Nova's discipline: the count stands either
// way, so a sender at the ceiling keeps counting, not resetting. The
// ceiling is config.chatHourlyLimit per rolling hour bucket and
// config.chatDailyLimit per day bucket (UTC keys).

export function consumeChatQuota(accountId: string): {
  limited: boolean;
  hourCount: number;
  dayCount: number;
} {
  const now = new Date();
  const hourKey = `h:${now.toISOString().slice(0, 13)}`;
  const dayKey = `d:${now.toISOString().slice(0, 10)}`;
  const bump = (bucket: string): number => {
    const row = db
      .query(
        `INSERT INTO chat_usage (account_id, bucket, count) VALUES (?, ?, 1)
         ON CONFLICT(account_id, bucket) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .get(accountId, bucket) as { count: number };
    return row.count;
  };
  const hourCount = bump(hourKey);
  const dayCount = bump(dayKey);
  // Prune this account's stale buckets: hours older than two days and
  // days older than four never count again.
  const hourCutoff = `h:${new Date(now.getTime() - 48 * 3600_000).toISOString().slice(0, 13)}`;
  const dayCutoff = `d:${new Date(now.getTime() - 4 * 24 * 3600_000).toISOString().slice(0, 10)}`;
  db.query(`DELETE FROM chat_usage WHERE account_id = ? AND bucket LIKE 'h:%' AND bucket < ?`).run(
    accountId,
    hourCutoff,
  );
  db.query(`DELETE FROM chat_usage WHERE account_id = ? AND bucket LIKE 'd:%' AND bucket < ?`).run(
    accountId,
    dayCutoff,
  );
  return {
    limited: hourCount > config.chatHourlyLimit || dayCount > config.chatDailyLimit,
    hourCount,
    dayCount,
  };
}

export function chatUsageCounts(accountId: string): { hourCount: number; dayCount: number } {
  const now = new Date();
  const hourKey = `h:${now.toISOString().slice(0, 13)}`;
  const dayKey = `d:${now.toISOString().slice(0, 10)}`;
  const read = (bucket: string): number => {
    const row = db
      .query(`SELECT count FROM chat_usage WHERE account_id = ? AND bucket = ?`)
      .get(accountId, bucket) as { count: number } | null;
    return row ? row.count : 0;
  };
  return { hourCount: read(hourKey), dayCount: read(dayKey) };
}

// --- Daily database backup (Stage 3, Nov 30, 2026) ---
// One copy of app.db per day beside the live file, newest three kept —
// the same discipline Nova and Supernova run. Called once at server
// boot; a no-op when today's copy already exists. The WAL is
// checkpointed first so the copy is whole.

export function bootBackup(now = new Date()): string | null {
  const stamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  const target = join(config.dataDir, `app.db.bak-${stamp}`);
  try {
    if (existsSync(target)) return target;
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    copyFileSync(dbPath, target);
    const backups = readdirSync(config.dataDir)
      .filter((f) => /^app\.db\.bak-\d{8}$/.test(f))
      .sort();
    while (backups.length > 3) {
      const old = backups.shift() as string;
      try {
        unlinkSync(join(config.dataDir, old));
      } catch {
        // A copy that will not delete is left; the next boot retries.
      }
    }
    return target;
  } catch (e) {
    console.error("boot backup failed:", e);
    return null;
  }
}

// Imported memory for the Download-my-data export: the full rows, with
// one hard exception — a section carrying the friends-and-family free
// code never leaves the server, in an export or anywhere else. Rows
// whose section is the free-code section are dropped, and any row
// whose content contains the configured code value is dropped with
// them (belt and braces: the value is the secret, not the label).
export function importedMemoryForExport(accountId: string): {
  source: string;
  title: string;
  content: string;
  section: string | null;
  importedAt: string;
}[] {
  const rows = db
    .query(
      `SELECT source, title, content, section, imported_at FROM imported_memory
       WHERE account_id = ? ORDER BY imported_at ASC, id ASC`,
    )
    .all(accountId) as any[];
  return rows
    .filter((r) => {
      if (r.section && sectionKind(String(r.section)) === "freecode") return false;
      if (config.freeCode && typeof r.content === "string" && r.content.includes(config.freeCode))
        return false;
      return true;
    })
    .map((r) => ({
      source: r.source,
      title: r.title,
      content: r.content,
      section: r.section || null,
      importedAt: r.imported_at,
    }));
}

// --- Website demo requests (Nov 23, 2026) ---
// The "Text me the demo" form on prism5labs.com posts to
// /api/demo-request (see src/server/demoRequests.ts). One row per
// accepted request: the number the visitor asked to have the demo
// texted to, and whether the notification email to the business inbox
// went out. Nothing else is collected — no name, no email, no account.

db.exec(`
CREATE TABLE IF NOT EXISTS demo_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  phone_display TEXT NOT NULL,
  created_at TEXT NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_demo_requests_phone ON demo_requests (phone, created_at);
`);

export interface DemoRequest {
  id: number;
  phone: string;
  phoneDisplay: string;
  createdAt: string;
  notified: boolean;
}

export function addDemoRequest(phone: string, phoneDisplay: string): DemoRequest {
  const now = new Date().toISOString();
  const info = db
    .query(
      `INSERT INTO demo_requests (phone, phone_display, created_at) VALUES (?, ?, ?)`,
    )
    .run(phone, phoneDisplay, now);
  return {
    id: Number(info.lastInsertRowid),
    phone,
    phoneDisplay,
    createdAt: now,
    notified: false,
  };
}

// The most recent request for a number, or null. The endpoint uses it
// to keep a double-tap (or a flood) from emailing the business inbox
// twice for the same number in a day.
export function latestDemoRequest(phone: string): DemoRequest | null {
  const row = db
    .query(`SELECT * FROM demo_requests WHERE phone = ? ORDER BY id DESC LIMIT 1`)
    .get(phone) as any;
  if (!row) return null;
  return {
    id: row.id,
    phone: row.phone,
    phoneDisplay: row.phone_display,
    createdAt: row.created_at,
    notified: row.notified === 1,
  };
}

export function markDemoRequestNotified(id: number): void {
  db.query(`UPDATE demo_requests SET notified = 1 WHERE id = ?`).run(id);
}

// The app account that has a given Gmail address connected, or null.
// The demo-request notification is sent through the business
// mailbox's own Gmail connection when one exists in this app (the
// same connection the Switchboard sends from).
export function gmailConnectionForEmail(
  email: string,
): { accountId: string; label: string } | null {
  const row = db
    .query(
      `SELECT account_id, label FROM gmail_accounts WHERE lower(email) = lower(?) LIMIT 1`,
    )
    .get(email) as any;
  return row ? { accountId: row.account_id, label: row.label } : null;
}
