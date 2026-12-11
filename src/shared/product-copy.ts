// Buyer-facing product descriptions (Dec 10, 2026 words pass).
//
// src/shared/catalog.ts is auto-generated and must never be hand-edited,
// and regeneration is NOT safe from every checkout: scripts/gen-catalog.ts
// resolves its sources relative to the checkout (../stripe-payment-links.md,
// ../products/), and a test regeneration on Dec 10, 2026 changed
// photonBuyUrl's client_reference_id hint from "Supernova-<Name>" back to
// "Photon-<Name>" (which would break named-Face fulfillment) and changed
// the Start My Day description. So the mechanism words in the generated
// descriptions ("one prompt that…", "a single-purpose module that…") are
// replaced here, in a hand-written display map, and every surface that
// shows a description reads it through productDisplayDescription().
// Prices, URLs, hints, slugs and kinds stay catalog-only and untouched.
//
// Spark: "One button that …". Plug: "Runs on its own: it …".
// If the catalog is ever regenerated from fixed source files, entries
// here that then match the catalog can simply be dropped.

import type { CatalogProduct } from "./catalog";

export const PRODUCT_DISPLAY_DESCRIPTIONS: Record<string, string> = {
  // Sparks
  "morning-briefing":
    "One button that gathers your calendar and messages into a short morning summary, so you know your day in 60 seconds.",
  "weekly-planner-check":
    "One button that turns a list of tasks into a plain weekly plan.",
  "check-in-drafts":
    "One button that drafts a check-in message in your words for you to approve and send.",
  "meeting-notes-summary":
    "One button that turns notes into a summary with decisions and action items.",
  "review-request-drafts":
    "One button that drafts a request for a review or referral after a completed job.",
  "file-sorting-plan":
    "One button that proposes a folder plan for a set of files.",
  // Plugs
  "bill-reminder-list":
    "Runs on its own: it keeps one list of bills and due dates and shows it once a week, before anything goes late.",
  "inbox-sorting-drafts":
    "Runs on its own: it sorts messages into piles and drafts replies for your approval.",
  "lead-follow-up-drafts":
    "Runs on its own: it drafts a first reply to a new inquiry for your approval.",
  "invoice-reminder-drafts":
    "Runs on its own: it drafts polite reminders about unpaid invoices for your approval.",
  "spreadsheet-report":
    "Runs on its own: it builds a recurring report from your spreadsheet.",
  "form-copy-helper":
    "Runs on its own: it copies information from one place to another and flags entries that do not match.",
};

/** The description a buyer sees: the display map when it has the slug,
 *  the catalog's own words otherwise. */
export function productDisplayDescription(
  p: Pick<CatalogProduct, "slug" | "description">,
): string {
  return PRODUCT_DISPLAY_DESCRIPTIONS[p.slug] ?? p.description;
}
