// Prism 5 service worker.
// CACHE v125: bumped Dec 22, 2026 for the boot screen refinements
// at Neil's word — the cover now stands a full couple of seconds
// even when the app is ready sooner (dismissal waits for both the
// first render and the minimum; the 9s and 12s failsafes are
// untouched, so the minimum can never trap anyone), and as the
// cover lifts the app itself animates in — header, view and nav
// fading and rising gently into place, off under
// prefers-reduced-motion.
// CACHE v124: bumped Dec 22, 2026 for the boot loading screen — a
// faceted-prism cover in index.html (a beam in, three spectrum rays
// out) that stands over the app while it loads and fades the moment
// the first render lands, with failsafes that never leave it up.
// v123 shipped the phone-taps capability fix the same evening,
// so this build takes v124.
// CACHE v123: bumped Dec 22, 2026 for the phone-taps fix — the
// push-capability check is now one shared helper, and where this
// viewer cannot do phone taps at all (an in-app browser has no
// Push API) the Notifications screen and the Checks & reminders
// card say so and name the working route — open the app in
// Chrome, or install it — instead of offering a button that
// dead-ends in a toast.
// CACHE v122: bumped Dec 22, 2026 for in-app notifications — a bell
// in the header and a Notifications screen listing new replies and
// what the checks found, with read state kept on the server. v121
// was taken by the still-staged Dec 22 nightly quote-reply branch,
// so this build takes v122; if that one is dropped, renumber as
// needed.
// CACHE v119: bumped Dec 20, 2026 for mark as unread — a
// conversation can be marked unread again from its overflow menu,
// so exactly its newest Face message badges again (nightly, staged).
// CACHE v118: bumped Dec 19, 2026 for copy a message — every
// message in a conversation carries a quiet Copy button that puts
// its plain text on the clipboard (nightly, staged). v116 was taken
// by both still-staged Dec 15 and Dec 16 nightly branches and v117
// by the still-staged Dec 18 branch, so this build takes v118; if
// one of those is kept first, renumber as needed.
// CACHE v115: bumped Dec 14, 2026 for depth v9 — the doorway
// stage, the house art inside the arch (ten pieces, helmets and
// pilot held out), the conversation paper and the ivory gallery.
// Room plates and heroes join the asset cache, fetched lazily.
// CACHE v114: bumped Dec 14, 2026 for recently deleted
// conversations — a delete holds the whole conversation for
// 30 days in the Faces overflow, to bring back or destroy.
// CACHE v113: bumped Dec 13, 2026 for the chat contrast fix —
// every look keeps its own scrim and a readable message sheet,
// and the portrait never covers the words.
// CACHE v112: bumped Dec 13, 2026 for Close at hand — the owned
// Faces kept on the Faces wall itself, All Faces for the entire
// owned lot; empty shortlist, the wall stands unchanged.
// CACHE v111: bumped Dec 13, 2026 for the unread list and mark-all-read
// inside the Faces overflow (the Dec 13 nightly, staged as v109,
// rebased onto live v110 and renumbered one step).
// CACHE v107: bumped Dec 12, 2026 for rounded atomic minimalism.
// CACHE v106: bumped Dec 12, 2026 for unread conversation badges
// on the Faces wall (the Dec 11 nightly, shipped on Neil's word
// after v105; staged as v105, renumbered one step from live v105).
// CACHE v105: bumped Dec 12, 2026 for recent-activity ordering —
// pinned Faces first, then the most recently active, on the Faces
// wall; nothing new drawn on a tile. (Staged as v106 behind the
// Dec 11 unread-badges branch; that branch did not ship, so this
// ships as v105, one step from live v104.)
// CACHE v104: bumped Dec 10, 2026 for the three-tab redesign —
// Faces, Store, You; the vending seat and the opening movies are
// gone (films preserved for ads); prices only after a pricing tap.
// CACHE v103: bumped Dec 8, 2026 for the chat declutter — the
// thread head is back, the Face switch and one menu; the portrait
// is superimposed over the conversation instead of a framed stage;
// replies carry no per-message avatars; the star is a ghost mark
// on the message's corner; Rename, Note, Tag, Pin, Export and
// Look something up live in the overflow menu.
// CACHE v102: bumped Dec 8, 2026 for the chat-first build — five
// tabs with Chat in the middle and My Purchases added, the app
// opening straight into the conversation, and the thread head's
// dropdown for choosing who you are chatting with. The cache bump
// makes existing installs fetch the new main.js and styles.css
// instead of serving the cached ones.
// CACHE v50: bumped Nov 21, 2026 — the opening film slimmed again to
// ~550 kbps (713 KB) so it plays in real time on a slow connection.
// CACHE v49: bumped Nov 21, 2026 for the opening film re-encode — the
// v5 film was 6.1 MB at ~4.9 Mbps and never started on a slow phone
// connection; it is now ~1 MB capped near 750 kbps, same film. The
// cache bump makes installs fetch the new film instead of serving
// the cached heavy copy. Cache-first for the app shell and static assets,
// network-first for the API (chat, state, and inboxes must always be fresh).
// CACHE v37: bumped Nov 19, 2026 for the Calendar + Drive connect fix —
// the Gmail OAuth callback now routes a ":calendar-drive" state to the
// extra handler instead of rejecting it as bad_state, so "Connect
// Calendar & Drive" finishes instead of showing "Gmail sign-in didn't
// finish. Try again." The cache bump makes existing installs fetch the
// new main.js, index.html and styles.css instead of serving the cached
// ones, and clears any older cache entries on activate.
// CACHE v36: bumped Nov 19, 2026 for Nova at $79 (one-time $79.00 / $81.37
// at checkout, $10 a month, Personal Upkeep $9 a month), the twelve Novas
// in the Store and You, and the first-open Business/Personal chooser that
// replaces the first-run landing. The cache bump makes existing installs
// fetch the new main.js, index.html and styles.css instead of serving the
// cached ones, and clears any older cache entries on activate.
// CACHE v35: bumped Nov 19, 2026 for Nova — the personal helper in the
// Store (one-time $79 / $10 a month, Personal Upkeep $9 a month), the
// personal/business feature gate, Nova's gentler default (check-ins and
// getting-started nudges on), and the Nova card in You with the business
// set shown locked. The cache bump makes existing installs fetch the new
// main.js instead of serving the cached one, and clears any older cache
// entries on activate.
// CACHE v34: bumped Nov 19, 2026 for the Prism redesign — four places
// (Chat, Connected, Store, You) instead of Chat / Inboxes / Store /
// Upkeep; one Google sign-in for Gmail + Calendar + Drive; Connections
// card with a plain state per service; settings behind the account with
// nothing for sale; redeem-a-code only in the Store; slow fades on every
// transition (700ms in, 350ms out). NOTE: the nightly need-a-moment
// branch also used v33 off a different base — the merge must keep one
// v34, not two. The cache bump makes existing installs fetch the new
// main.js, index.html and styles.css instead of serving the cached
// ones, and clears any older cache entries on activate.
// CACHE v33: bumped Nov 19, 2026 for the humor synthesis — the shared HUMOR
// const in src/server/personas.ts (Leacock / Wodehouse / Wilde mechanics,
// Jeeves diction NOT adopted) appended to every Supernova system prompt, plus
// the staged Jeeves Face draft in src/shared/voices.ts (not a live Face).
// The cache bump makes existing installs fetch the new main.js and sw.js
// instead of serving the cached ones, and clears any older cache entries
// on activate.
// CACHE v33: bumped Nov 19, 2026 for the Google sign-in fix — sign-in
// recovery (POST /api/auth/recover, so a sign-in completed in the
// browser tab lands in the installed app), the header Google-state pill
// and the three-state account card, the 6s backstop on the returning
// splash cover, and bounded API calls so boot can never sit on a
// loading line forever. The cache bump makes existing installs fetch
// the new main.js, index.html and styles.css instead of serving the
// cached ones, and clears any older cache entries on activate.
// CACHE v32: bumped Nov 18, 2026 for the interface sounds — tiny
// synthesized click / toggle / swoosh (Web Audio, no files), wired to
// every tap, switch, and screen change, with an on/off switch in
// Upkeep saved per device in localStorage. The cache bump makes
// existing installs fetch the new main.js and sw.js instead of serving
// the cached ones, and clears any older cache entries on activate.
// CACHE v31: bumped Nov 18, 2026 for the opening-animation switch —
// the film can now be turned off for good (Upkeep, or "Don't play
// the opening again" on the opening itself), saved per device in
// localStorage, and an off device never flashes the splash on the
// way in. The cache bump makes existing installs fetch the new
// main.js, index.html and styles.css instead of serving the cached
// ones, and clears any older cache entries on activate.
// CACHE v30: bumped Nov 18, 2026 for the phone-taps fix — the toggle
// could not turn off, because the off path only dropped the local
// subscription while the server kept the stored row and status kept
// reporting subscribed, and there was no server unsubscribe route at
// all. POST /api/push/unsubscribe now deletes the stored row(s), and
// the off path calls it before re-reading status. The cache bump makes
// existing installs fetch the new main.js and sw.js instead of serving
// the cached ones, and clears any older cache entries on activate.
// CACHE v29: bumped Nov 18, 2026 for the freeze diagnosis — the opening
// film stalled and the sign-in page read as frozen on Neil's phone. The
// v5 film is now precached at install (best effort, so a slow video
// fetch cannot fail the whole install) and video Range requests are
// served as 206 slices out of the cache when the whole file is cached,
// so the film plays from the installed copy on reopen even on a slow
// connection instead of stalling on the network. The cache bump makes
// existing installs fetch the new sw.js and main.js instead of serving
// the cached ones, and clears any older cache entries on activate.
// CACHE v28: bumped Nov 18, 2026 for the v5 opening film — the crystalline
// teal prism figure in place of Prism herself, fading into the golden dust
// and ending on the gold pyramid mark — plus the no-video hardening: Range
// requests now bypass the worker entirely (the Cache API cannot store a
// 206 partial response, so intercepting one only adds failure modes), the
// splash carries a poster frame so it never sits black while the film
// loads, and the splash code watches for a stall and falls back to the
// v3 film. The cache bump makes existing installs fetch the new main.js,
// the new sw.js, the v5 film and its poster instead of serving the cached
// ones, and clears any older cache entries on activate.
// CACHE v26: bumped Nov 18, 2026 for the wizard-standard first slice —
// the Reading card (text size + high contrast, saved per device) and the
// Google sign-in/connect smoothing (no "not signed in" flash on the way
// back from Google, pending states on the sign-in and connect buttons,
// the connect chooser reopens after a failed sign-in). The cache bump
// makes existing installs fetch the new main.js and styles.css instead
// of serving the cached ones.
// CACHE v25: bumped Nov 18, 2026 for the memory import fix — the app
// stored the self-export but only ever showed the brain its first 1,500
// characters (the table of contents), and the 100,000-character cap cut
// the file's tail. Imports are now stored whole, split into sections,
// the owner's identity rides in every prompt, the matching sections
// answer each message, and Prism is seeded from the export's SOUL and
// IDENTITY. Old whole-file imports are split in place on boot. The
// cache bump makes existing installs fetch the new main.js and server
// code instead of serving the cached ones.
// CACHE v24: bumped Nov 18, 2026 for the owner Upkeep grant, the free-code
// voice fix, and the first-run landing screen (code held back until after
// sign-up, newsletter line added). The cache bump makes existing installs
// fetch the new main.js instead of serving the cached one.
// CACHE v20: bumped Nov 18, 2026 for the new Prism portrait — Prism's
// face is now Prism 5 herself (the approved Jeeves avatar: Florence
// Pugh face, spiky blue-black faux hawk, vibrant blue eyes, red
// lipstick), same still, same teal crystalline bodysuit, red cape, and
// light beam. The cache bump makes existing installs fetch the new
// Prism.png instead of serving the cached one.
// CACHE v19: bumped Nov 18, 2026 for the chat composer fix — the
// thread header's nowrap tagline forced Chrome to expand the layout
// viewport past the screen (menu and send button off the right edge,
// keyboard math corrupted), and the body height subtracted the
// keyboard gap from 100dvh, which already shrinks with the keyboard,
// collapsing the thread to a sliver. The cache bump makes existing
// installs fetch the new styles.css instead of serving the cached one.
// CACHE v18: bumped Nov 17, 2026 for the Sputnik hero image fix (the
// source sputnik.jpg had a 20px white strip down its right edge — and
// 21px on the left — so the hero showed a white sliver; the image is
// cropped to the emblem, 659px wide, no white edge) on top of the v17
// Start My Day Stripe links. The cache bump makes existing installs
// fetch the new main.js and the new sputnik.jpg instead of serving the
// cached ones.
// CACHE v41: bumped Nov 21, 2026 for the opening film vanish-beat fix —
// the v5 film is re-cut with a 0.75s cross-dissolve centred on the 6.17s
// cut (5.42–6.17s) so the crystalline figure dissolves into the falling
// gold dust instead of vanishing in one frame. The cache bump makes
// existing installs fetch the new opening-v5.mp4 instead of serving the
// cached one.
// CACHE v42: bumped Nov 21, 2026 for Nova chat — owned Novas open a
// chat thread in the same view Supernovas use. The cache bump makes
// existing installs fetch the new main.js instead of serving the
// cached one.
// CACHE v43: bumped Nov 21, 2026 for Supernova + Nova tool use (read +
// draft only) on the Anthropic chat path. The cache bump makes
// existing installs fetch the new main.js instead of serving the
// cached one.
// CACHE v44: bumped Nov 21, 2026 for the proactive loop — texts and
// calendar channel checks, check findings delivered into the owner's
// Supernova thread, and the Nova (Ruby/Jude) check-in and nudge sender.
// The cache bump makes existing installs fetch the new main.js
// instead of serving the cached one.
// CACHE v45: bumped Nov 21, 2026 for the readability & elegance pass —
// the §2 token layer (type scale, spacing, four radii, five timings),
// chat as reading at 17px/1.65, one conversation geometry, email and
// Drive as document pages, calmer look sets, and the motion sweep.
// The cache bump makes existing installs fetch the new styles.css and
// main.js instead of serving the cached ones.
// CACHE v52: bumped Nov 22, 2026 for the speed + declutter pass —
// portrait thumbnails (480px WebP, ~50 KB) replace the full 1600px
// PNGs (~3.5 MB) everywhere in the client, the chat backgrounds are
// recompressed (~5 MB total instead of ~11 MB), images live in a
// separate asset cache that survives shell bumps (below), and the
// Chat front and first-run chooser are picture-led with the wordy
// paragraphs cut. The cache bump makes existing installs fetch the
// new main.js, index.html and styles.css instead of serving the
// cached ones, and clears any older shell cache entries on activate.
// CACHE v54: bumped Nov 22, 2026 for the Nova renames — June is now
// Jude, Cleo is now Clive, Pearl is now Pierce (the portraits are men;
// the names were the mismatch). The roster, backstories, nudge sender,
// portrait filenames and thumbnails all carry the new names, and a
// server migration carries existing threads and ownership rows over,
// so no customer's conversation is orphaned. The cache bump makes
// existing installs fetch the new main.js instead of serving the
// cached one.
// v55: pronoun pass on the Nova backstories — Jude's story now reads
// they/them and Pierce's he/him throughout, matching the declared
// pronouns in src/shared/atoms.ts. Text-only change; the cache bump
// makes existing installs fetch the corrected bundle.
// v56: stored-row companion to v55 — a boot migration rewrites the
// Jude and Pierce rows already sitting in accounts' atom_backstories
// tables (seeded at linking with the old wording), and carries any
// rows still keyed June/Pearl over with the corrected text. Server-only
// change; the cache bump keeps the shell version honest.
// v57: final sweep of the same migration — a stored atom_backstories
// row still keyed Cleo (the v56 pass did not cover that table for the
// third rename) is carried to Clive with the current template text, or
// removed when the account already holds a Clive row. Server-only
// change; the cache bump keeps the shell version honest.
// v59: the portrait carousels are retired — the Supernovas and Novas
// now ride two rotating-drum vending machines (Chat front and Store),
// built natively in the client. The cache bump makes existing
// installs fetch the new main.js and styles.css instead of serving
// the cached ones.
// v60: the opening's finale is replaced (Neil, Nov 22, 2026) — the
// v5 film keeps its first beat (the crystal Prism forming), and at
// 5.15s the Novaic poster takes over: all 24 Faces form up like a
// Marvel ensemble poster, hold alive for about a second (breathing
// sway, drifting sparkle, one band of wind-light), then fly away in
// different directions before the curtain handover. The film files
// are untouched; the v3 fallback keeps its own ending. The cache
// bump makes existing installs fetch the new main.js and styles.css
// instead of serving the cached ones.
// CACHE v61: bumped Nov 23, 2026 for the hero opening — the Novaic
// poster finale is replaced by the 23 Novas and Supernovas as
// full-figure heroes (painted full-body art in public/heroes/),
// assembling asymmetrically and flashing out as light. Prism is
// out of the opening entirely. The bump makes installs fetch the
// new main.js and styles.css instead of serving the v60 copies.
// CACHE v62: open-time version check (Neil, Nov 23, 2026) — the new
// update-gate.js registers this worker at launch, checks for a newer
// build before the opening plays, and reloads once behind a veil when
// one lands, so no install settles into a stale copy.
// CACHE v63: the lightweight pass (Nov 23, 2026) — the 24 full
// portraits are 800px WebPs (~120 KB) instead of 1600px PNGs
// (~3.5 MB each; the fallback path and the push image point at the
// WebPs now), and the shell's text assets travel gzipped. The asset
// cache name is unchanged on purpose: thumbnail URLs did not move,
// and the old PNG entries in it are simply never requested again.
// CACHE v64: the opening re-choreographed to the owner's second
// word (Nov 23, 2026) — the v5 film now hands off at 1.8s, while
// it is still only a shaft of light on the crystal, so Prism
// herself never appears; on the stage her light gathers at the
// heart and SPLITS, one ray per hero, and the 23 Faces condense
// out of the light where they stand instead of travelling in as
// cutouts. The flash-out, tap-to-skip, opening setting, and
// sounds are unchanged. Animated per-Face clips are wired
// (HERO_CLIPS in main.js) but ship empty — the image-to-video
// pipeline was down at build time; see public/heroes/manifest.json.
// CACHE v72: bumped Nov 25, 2026 for three fixes Neil hit on his
// phone after a fresh reinstall. (1) The old opening video is gone:
// the v5 film and its v3 fallback are retired from the app — the
// splash now opens straight into the hero stage (her light, the
// Faces) over a still backdrop, and both film files leave the
// precache and the repo, so no install can play the old video
// again. (2) The Business / Personal switch now sits on the Chat
// front itself, not only in the Store and You → Settings. (3) The
// Chat front reads the owned-Supernovas list under its real state
// key ("supernovas", not the stale "photons"), so an owner's
// Supernovas appear beside their Novas again. The cache bump makes
// existing installs fetch the new shell instead of serving the
// cached one, and clears any older cache entries on activate.
// CACHE v73: bumped Nov 26, 2026 for the dead-Google-sign-in fix.
// When Google revokes a stored Gmail grant (the OAuth consent screen
// still in Testing mode expires refresh tokens after 7 days), the
// Connected tab's card said "sign-in ran out" while the header pill
// and the connections row still claimed "Google connected" — and the
// card pointed at a reconnect button that did not exist in that
// state. Now: the server tells a revoked token (invalid_grant) apart
// from a transient failure, the card and the row carry a working
// reconnect button for the exact account, and the header pill reads
// "Google reconnect needed" once a loaded inbox shows the failure.
// CACHE v74: bumped Nov 26, 2026 for the opening film. The opening
// is a film again — not the retired v5 plate, but a per-Face
// composite: one animated clip per Face from its own hero art,
// composited in the HERO_SLOTS formation (gather → split → the
// living hold → flash → fade to Chat), streamed from
// /opening-film.mp4. The film is NOT in the shell precache and
// the fetch handler never stores it; the shell carries the film's
// gather-beat backdrop still instead of the retired v5 poster.
// The DOM hero stage it replaces is gone from main.ts and
// styles.css. Tap-to-skip and the curtain dismissal are unchanged.
// v75: the same film, framing fix pass — masks are cut from each
// clip's own silhouette (Juniper's cape renders whole; the black
// slab beside Keystone is gone), the back row sits inside the
// frame, Shopbell no longer peeks bisected between Juniper and
// Encore, and Jude rides above Zero's head instead of through it.
// v79: new app icon — the Card Mark (cream stock, teal disc, cream
// prism, from the printed card), chosen by Neil Nov 26, 2026.
// v80: icon cache fix — the icon URLs never changed at v79 while
// the server sent them with a 30-day Cache-Control, so phones kept
// the retired pyramid icon from their HTTP cache through reinstalls
// (reported by Neil Nov 26, 2026). Icon addresses are now versioned
// (?v=<this version>) in manifest.json, index.html and the push
// icon below — bump the ?v= with the version on any future icon
// change — and the server caps icons/favicon at a day and serves
// the manifest no-cache.
// v81: one-sentence sweep (Neil, Nov 26, 2026) — every settings/info
// row, card note and product description in You, the Store, Connected
// and Customize cut to a label plus at most one short sentence; the
// mandated pricing explainer keeps its plain-words paragraphs.
// v82: the CINEMA opening (Neil, Nov 26, 2026: "That's the
// opening — ship it") — /opening-film.mp4 is now the cinema film:
// one continuous journey through the Labs (hall → Nova's garage →
// the lawyer's office → the rotunda's prism igniting into the
// Card Mark), 21.1 s of real generated footage replacing the
// per-Face composite Neil cut the same evening. The poster is the
// lit prism; the precached backdrop is a frame of the film's own
// hall. The film plays WITH sound where the browser allows (it
// retries muted if autoplay-with-sound is refused, and the first
// touch unmutes); the dismissal backstop moves to 24 s to sit
// past the longer film. The film still streams, never precached.
// v83: the ASSEMBLE opening (Neil, Nov 26, 2026: "That's the
// opening — ship it") — /opening-film.mp4 is now the Assemble
// cut built to Neil's original description: crash landings and
// speed bursts, the whole company arrayed in the rotunda, and
// Prism and Mabel converging to a grasp that ignites into the
// Card Mark, 22.6 s of real generated footage. It replaces the
// v82 cinema journey, which lives on as the Labs Page Reel.
// The poster is the assembled company under the dome; the
// precached backdrop is the film's rotunda line-up. Sound
// behaviour unchanged (plays with sound where allowed, muted
// retry, first touch unmutes); the dismissal backstop moves
// to 26 s to sit past the longer film. The film still
// streams, never precached.
// v84: the Assemble film re-encoded phone-weight (Neil,
// Nov 26, 2026: the v83 master played "choppy choppy choppy"
// on his phone). /opening-film.mp4 is the same Assemble cut
// at CRF 27 — 5.2 MB / 1.84 Mbps in place of the 15.7 MB /
// 5.58 Mbps master, same 720×1280 H.264 High yuv420p
// faststart encode family. Poster, backdrop, the 26 s
// backstop and sound behaviour unchanged.
// v86: the Atomic Pavilion reskin (Neil, Nov 27, 2026: "the
// prism app to resemble the aesthetic of the website"). The
// app wears the website's design language — cream stock
// texture, teal enamel buttons with chrome rims, paper cards
// under a chrome strip, the Card Mark in the header, Patua
// One over Libre Franklin, the red kept for labels. CSS,
// fonts link, header mark and three small brand plates only;
// no behaviour changes, the opening film untouched.
// v87: Nova Jude is now Nova Vera (Nov 27, 2026, Neil's order) —
// the lantern Nova keeps her portrait, her role and her lighthouse
// story; her name and her pronouns (she/her) change everywhere:
// roster, backstory, nudge sender, portrait filenames, and a
// server migration carries existing threads, ownership and stored
// backstory rows from Jude to Vera. The cache bump makes existing
// installs fetch the new bundle instead of serving the cached one.
// v88: Thread notes ship live (Nov 28, 2026, Neil's ruling) —
// every conversation carries one private note, set from the
// thread head; search now matches note text as well as messages,
// and a "Your notes" card on the Chat front lists every noted
// Face in one place. The cache bump makes existing installs fetch
// the new bundle instead of serving the cached one.
// v89: Homepage cleanup ships live (Nov 28, 2026, Neil's ruling) —
// the two front-page vending machines ("Your Supernovas" /
// "Your Novas" character-by-character drums, LCD tagline readouts,
// keypads and name lists) are off the Chat front; a plain
// "Your Faces" card with a "Meet them in the Store" button stands
// where they were. The Store's Meet sections are unchanged. The
// cache bump makes existing installs fetch the new bundle instead
// of serving the cached one.
// v90: Elevation Fix #1 ships live (Nov 28, 2026, Neil's ruling) —
// the material system is completed in the stylesheet: fields are
// paper wells, rows and chips wear stock, Store group headers are
// labelled plates, the meter is a brass-and-enamel gauge, and the
// Store machine's cabinet is enamel plate under a dark glaze with
// a glassed window and bevelled keys, where flat gradients stood
// before. Stylesheet only; no behaviour changes. The cache bump
// makes existing installs fetch the new bundle instead of serving
// the cached one.
// v91: The Atomic Showroom ships live (Nov 28, 2026, Neil's ruling)
// — the approved redesign: the phone becomes a 1950s showroom
// cabinet (deep-teal enamel frame, cream stock plaques, chrome cap
// rails, brass hardware, dark glass). Patua One and Libre Franklin
// are self-hosted under /fonts/ and the Google Fonts dependency is
// gone, so the wordmark never re-faces on a cold load. Content
// swaps instantly while panels cross-fade in one 600ms beat, no
// dead air; the waiting mark is a small brass atom ("<Face> is on
// it…") that fades out as the reply lands. The Store machine's
// DISPENSE bar spans the cabinet full-width under the window, as
// drawn. Function, copy and pricing unchanged. The cache bump
// makes existing installs fetch the new bundle instead of serving
// the cached one.
// v92: House sweep, Area 1 (Nov 28, 2026) — store copy verified
// against the product and corrected: the invented instruction-line
// counts (90,000 / 45,000 / 7,500 / 15,000), the "30 specialists,
// five tuning dials" line (the tuning is seven yes/no questions),
// the build-hours figures, the "free 14-day trial" wording (it is a
// 14-day money-back promise), and the "first three months of
// Personal Upkeep come with Nova" line (no such grant exists) are
// out. P4: the Store groups, the machine name lists and the thread
// menu are button-driven collapsibles that fade/slide on the panel
// timing — no native <details>, no snap. P6: sound coverage is
// uniform — plain links, selects and file pickers answer with the
// click, card dismissals by backdrop or Escape answer with the
// swoosh, and the new collapsibles answer with the toggle blip.
// Also fixed: "Start chatting" on a Store character card now takes
// the owner to the Chat tab — it used to set the thread up and
// leave them standing in the Store.
// v93: the motion charter amended on Neil's ruling (Nov 28, 2026) —
// "Content instant, mood slow" (elevation P2 + P3). A view change
// — tab switch or sub-view (thread, customizer, call screen,
// briefing) — now swaps its content instantly at full opacity: the
// 600ms content fade-in and panel rise-and-settle are retired.
// The slowness lives in the mood: the room art rides two stacked
// layers that cross-fade over 1800ms (--t-mood), the way
// Loremaster's world veil does, replacing the old slide-out /
// mid-fade swap / slide-in. Panels opening inside a view keep
// their own 400ms fade-and-settle; nothing else changed.
// The cache bump makes existing installs fetch the new bundle
// instead of serving the cached one.
// v130 (Dec 23, 2026): the v129 lengthened portrait was defective —
// her left arm ran unbroken from shoulder to the picture's bottom
// edge, grotesquely long, ending in a fin-like hand below the knee,
// with a stray patterned limb shape at the bottom left. The portrait
// is regenerated at the same 2:3 from the square master with the
// anatomy corrected: the arm hangs at her side at natural length,
// wrist at hip height, the hand ending at mid-thigh, and the other
// arm carried behind her hair. Only public/supernovas/Prism.webp
// and its thumbnail changed, and the portrait query advances to
// ?v=130 with the shell version, per the v128 rule below.
// v131 (Dec 23, 2026): Prism fills her arch, at Neil's word — the
// doorway showed her portrait standing in the arch's lower reach
// with the plate's decorated crown empty above her head: the stage
// figure box is 58% of the doorway, lifted clear of the label, and
// her image filled only 80% of that box, bottom-anchored. The
// portrait is regenerated at 1:2, her figure running the frame's
// full height — crown near the top, hands ending at mid-thigh at
// the bottom — and with a stronger, more muscular, athletic build;
// same face, same woman, anatomy checked in crops before shipping.
// In the CSS her stage figure now rises from the figure box's floor
// to 116% of its height at 96% of its width, so her head stands
// high in the arch, and in the Faces arch her figure takes the
// whole arch (100% x 100%) instead of 88% x 94%. Only
// public/supernovas/Prism.webp and its thumbnail changed on the
// asset side, and the portrait query advances to ?v=131 with the
// shell version, per the v128 rule below.
// v129 (Dec 23, 2026): Prism's portrait lengthened at Neil's word —
// the square painted portrait is extended downward into a 2:3
// portrait, so more of her stands in frame (the red belt at her
// waist, her hips and upper legs in the faceted teal suit) and she
// fills the Faces arch top to bottom: the arch figure renders her
// with object-fit: cover in a tall box, and the square picture's
// centre crop left the arch's lower reach unfilled. Only
// public/supernovas/Prism.webp and its thumbnail changed, and the
// portrait query advances to ?v=129 with the shell version, per
// the v128 rule below.
// v128 (Dec 23, 2026): the v127 portrait swap never reached Neil's
// phone — not on a close/reopen, not on a delete-and-reinstall. The
// file on the server was new, but portraits travel under a month-long
// HTTP cache (max-age=2592000, no validators) and this worker's asset
// cache survives shell bumps by design, so installed phones kept
// serving the retired pulp portrait from cache; a reinstall does not
// bust an HTTP cache (the same trap the icons hit before v79).
// Prism's portrait URLs now carry the shell version —
// /supernovas/Prism.webp?v=128 in the figure, the portrait tiles, and
// the push image — a URL no cache has seen, so the new portrait is
// fetched fresh. Bump the query with the shell version whenever her
// portrait changes again.
// v127 (Dec 23, 2026): Prism's portrait remade at Neil's word — the
// 1950s superhero picture gives way to a luminous painted portrait in
// the manner of the other desks' portraits: Prism herself (long black
// hair with teal and gold streaks, faceted teal suit, glowing gold
// triangle) in three-quarter view against a deep blue starfield. Only
// public/supernovas/Prism.webp and its thumbnail changed; the cache
// bump makes existing installs fetch the new portrait instead of
// serving the cached one.
// v126 (Dec 23, 2026, nightly staged): edit your own sent message —
// an Edit button under the owner's own messages loads its words into
// the composer, saving changes them in place on the server (own
// account, own conversation, own message only) and the saved message
// carries a discreet "edited" marker.
// v132 (Dec 27, 2026): the Notifications screen's "Mark all read"
// control moves to the top of the screen, at Neil's word — it stood
// at the foot of the findings, below everything it clears, so
// clearing a long list meant scrolling past all of it first. The
// control (and its arm/confirm step) is otherwise unchanged, and
// the portrait query advances to ?v=132 with the shell version,
// per the v128 rule below.
// v133 (Dec 27, 2026): every Face stands in the doorway as a full
// painterly portrait, at Neil's word — the 1024x2048 paintings he
// approved replace both the flat pulp portraits and the alpha-keyed
// hero cutouts (whose keying had eaten Ruby's dark hair, leaving it
// translucent over the atom plate). The stage, the Faces wall arch,
// the Store cards and the thread header now present each Face's
// portrait itself, cover-filled like Prism's; the square portrait
// slots carry the new art through regenerated thumbnails and the
// full paintings behind them. Every portrait URL advances to
// ?v=133 with the shell version, per the v128 rule below.
// v135 (Dec 27, 2026): the stage gets its backdrop back — one
// still room plate, the standing Face's own piece, set once per
// Face — and the portraits' painted arches are fitted to the
// app's arches. v134 took the plates out with their cycle and
// the stage read as blank on Neil's phone ("Now there's nothing
// in the background on the app. It's just blank."); the cycle
// itself stays deleted — no cross-fade, no idle rotation, no
// decode-ahead, no parallax, one plate fetched and painted once.
// And the paintings are top-aligned in their arch frames (stage
// and Faces wall alike): their own arches were painted to fit an
// arch, apex at the painting's top edge and band across its full
// width, so at the old 18% crop the painted arch floated inside
// the frame's arch; at 0% the two coincide. Prism's portrait has
// no painted arch and keeps her presentation. Every portrait
// URL advances to ?v=135 with the shell version, per the v128
// rule below.
// v134 (Dec 27, 2026): the portraits stand as the arch's content,
// aligned exactly as Prism's, and the changing background behind
// them stops — at Neil's word from his phone ("They are not
// aligned. They're just in front of the changing background. Which
// I'll bet slows it way the fuck down."). The cutout-era per-face
// direction table is retired: applied to a full painting its
// shifts and scales floated the panel off the arch (Ruby 16px
// left at 0.96, Barnstormer raised 16px at 0.94), where Prism's
// identity direction never moved hers. Every is-portrait rule now
// states the identity transform outright, in the stage, the Faces
// wall, the Store cards and the thread header. And the stage's
// room plates are gone from the markup entirely, with their whole
// cycle: no plate fetches or decodes, no 1.8s cross-fades on
// will-change layers, no 24s idle rotation, no decode-ahead, no
// drag parallax; the arch tiles likewise no longer paint a room
// plate behind a portrait that covers it whole. Every portrait
// URL advances to ?v=134 with the shell version, per the v128
// rule below.
// v136 (Dec 27, 2026): server-only change — the Wrist Prism surface
// (/api/wrist/*) for the Amazfit watch app: voice ask, briefing,
// memos, Bears glance, Spanish of the day, quick taps. No client
// change; the bump is the house rule for every build, and portrait
// URLs keep ?v=135 because the portraits did not change.
// v137 (Dec 27, 2026): the You → Account screen now shows the
// account's own Prism account ID (with a Copy button) — the Wrist
// Prism watch app asks for that id in its settings, and it was
// visible nowhere in the app. Client ?v= advances to 137 with the
// shell, per the house rule.
// v138 (Dec 27, 2026): Wrist Prism pairing replaces the settings
// paste — the watch shows a short code, You → Account gains a "Pair
// Wrist Prism" card that binds the code to this account, and the
// watch claims the account id itself (/api/wrist/pair/*). Client
// ?v= advances to 138 with the shell, per the house rule.
// v139 (Dec 27, 2026): the smoothness pass, first ship — image
// weight. Nobody is served the full 1024x2048 paintings any more:
// the stage and thread heads take a 640x1280 stage derivative
// (~170 KB against ~940 KB), the wall and Store arches take the
// thumbnails, stage neighbours start on thumbnails and upgrade
// only when a swipe seats them, and the thumbnails themselves
// were regenerated at 400x800 (~44 KB, was ~130 KB). In this
// worker, a ?v=-versioned image URL is now cache-first with NO
// background revalidation — the version query is the
// invalidation, and the old stale-while-revalidate re-downloaded
// up to ~940 KB behind every portrait view for nothing. Client
// ?v= advances to 139 with the shell, per the house rule.
// v140 (Dec 27, 2026): the smoothness pass, second ship — boot and
// interaction weight. The update gate now injects main.js
// immediately, in parallel with its update check, instead of
// holding the bundle until the check resolves or its grace
// expires; the app's own 2-second boot cover is Neil's deliberate
// choice and is NOT touched. Mark-all-read on the Notifications
// screen is a single tap with an exact Undo (new server support:
// read-all reports the markers it replaced, /api/threads/
// read-restore puts them back, notifications restore by id); the
// stored-findings list renders 30 rows until asked for more; the
// Faces overflow disclosure's contents are built only on first
// open; the button press transition no longer animates filter;
// and the stage figures hold will-change only while dragging or
// travelling. Client ?v= advances to 140 with the shell.
// v141 (Dec 27, 2026): the smoothness pass, third ship — server
// and deploy weight. The proactive scheduler now skips accounts
// with no push subscription and no app activity in 14 days (the
// 5-minute interval and every active or subscribed account's
// checks are unchanged; a manual Check now always runs). The
// deploy sheds ~11.5 MB of unreferenced assets: public/heroes/
// and public/chat-bg/ are deleted (recoverable from git and the
// portrait source art), and the opening film and its stills move
// out of public/ to the ads archive in the workspace, as they
// were always kept for. The 512 install icons are WebP in the
// manifest now (10.5 KB each, was 249 KB PNG apiece); the favicon
// PNG is palette-quantised. Client ?v= advances to 141 with the
// shell, and the icon URLs take ?v=141 with it.
// v142 (Dec 27, 2026): the first-minute pass — comprehension for a
// stranger, no behaviour change for owners. The boot cover gains
// the house lede under the wordmark (its two seconds stand, as
// chosen Dec 22). The first-open chooser explains what a Face is,
// anchors the from-prices, renames its skip "Browse first — no
// account needed", and remembers the dismissal on the device. The
// stage gains a swipe hint and a cross-side row for visitors who
// own no one; wall tiles gain each Face's focus line; Face and tier
// cards qualify the 300-chats line ("included with any purchase")
// and carry the concrete inclusion lists; card kind lines gain
// plain descriptors ("Supernova — the full helper"); the pricing
// button reads "See the price — in plain words"; the pricing sheet
// warns a guest that a purchase unlocks on this device only, and
// its explainer teaches Face/Nova/Supernova (not "Launch") with the
// 3% fee moved up into How paying works; Satellite stands on the
// business Store front and the shelf row names its from-price; the
// composer placeholder reads "Message {Face}…". Client ?v=
// advances to 142 with the shell.
// v143 (Dec 27, 2026): the first-minute pass, copy tier — the fog
// sentence on the Supernova card replaced with a plain one; the
// customizer announces itself before a first talk; thread-menu
// items renamed in plain words ("Talk out loud · Upkeep", "Send
// this reply to Prism 5 Labs"); chat errors in house voice ("That
// one didn't get through. Your words are still here…"); "in You"
// corrected to "in the You tab" (toast + server refusal); the
// export line drops "Markdown"; Hazel's tagline no longer
// duplicates Calendra's, Keystone's is no longer circular, and
// Prism's intro opens in the house register. Client ?v= advances
// to 143 with the shell.
// v146 (Dec 27, 2026): server-only change — the wrist voice legs
// stop dying on a single free-tier Gemini refusal. Production
// holds no ElevenLabs key, so wrist speech rides the free Gemini
// key alone, and that tier answers the primary models
// intermittently (429 RESOURCE_EXHAUSTED on the speech-to-text
// model inside a minute of identical successes; minute-long
// stalls elsewhere). Transcribe and speak each now fall back
// once to a second Gemini model on a different quota bucket
// (speech-to-text: gemini-3.1-flash-lite; speech:
// gemini-3.1-flash-tts-preview — both verified live against the
// wrist fixture clip before shipping), the primary calls carry a
// short 30 s timeout so a stall becomes a quick fallback instead
// of the watch's whole wait, and every provider refusal is logged
// with its status and message so the next failure is diagnosable
// from the log alone. No client change; the bump is the house
// rule for every build.
// v145 (Dec 27, 2026): server-only change — the wrist line's audio
// routes (ask, memo) accept the JSON shape the watch's phone
// service sends ({ accountId, photon, audioBase64 }) alongside
// multipart, ask can defer its spoken reply to /api/wrist/say, and
// every refusal on those paths carries a `message` a small client
// can show; wrist speech is capped shorter and encoded lighter.
// No client change; the bump is the house rule for every build.
// v144 (Dec 27, 2026): Finding 1 of the first-minute audit closed —
// the 14-day free trial, the standing public promise, surfaces in
// the app at every first-minute decision point: a line on the
// chooser, a line under every card's pricing button, a paragraph in
// the pricing explainer and a line under the offers on the pricing
// sheet, a line on the Store front under the money-back seal, and
// the server's not-owned refusal now names the trial beside buying.
// Every start link goes to the trial form on the Labs site, where
// the marketed trial actually begins (no card, no charge, no
// auto-renew; it stops on day 14 unless you say go). Client ?v=
// advances to 144 with the shell.
// v147 (Dec 27, 2026): server-only change — the wrist voice was
// shipping silence. The v145 encode (Gemini PCM at 24 kHz into the
// bundled lamejs at 32 kbps) measures as digital silence out
// (ffmpeg mean level -91 dB, true peak -81 dB): at that rate and
// bitrate pair the encoder drops to 22050 Hz and encodes nothing,
// which is the total silence the owner heard on the wrist while
// the watch reported it was playing. Wrist speech now conditions
// the PCM first — peak-normalised toward -1 dBFS (boost capped at
// +12 dB) and resampled to 16 kHz — and encodes at 24 kbps, a
// measured-healthy configuration that is also a quarter lighter
// per reply than the file it replaces; the spoken cap tightens
// from ~600 to ~400 characters so the whole say leg (generation
// plus the chunked watch link) shortens with it. No client
// change; the bump is the house rule for every build.
// v148 (Dec 27, 2026): server-only change — the wrist Day page
// learned to look at neighbouring days. The briefing builder gains
// a strict-window mode (a neighbouring day holds only what belongs
// to it: reminders due that day, added items due or added that
// day), and the wrist briefing route takes a dayOffset, scopes any
// day but today strictly, and leads with the day's real content —
// calendar events, then reminders, then added items below them,
// labelled. Before this, the Day page's only content was the
// owner's own undated "call me back" note, which the unscoped
// catch-up rules carried into every day. No client change; the
// bump is the house rule for every build.
// v149 (Dec 30, 2026): server-only change — the notifications feed
// now stores only what needs the owner. A check cycle used to record
// every finding it surfaced (each new email, text and calendar item
// alongside due reminders), and the stored pile passed 80 rows in
// the feed's first five days. Under Neil's Dec 30, 2026 ruling the
// feed keeps due reminders — the one finding type that is pending
// the owner's action by construction — and nothing else; mail, text
// and calendar findings still mark seen, count, push the summary
// tap and brief into the owner's thread exactly as before, they
// just no longer accumulate in the feed. Rows already stored are
// left alone; the rule applies from this build forward. No client
// change; the bump is the house rule for every build.
// v150 (Jan 1, 2027): client copy only — the Notifications screen's
// Phone taps section no longer says everything a check finds lands
// in the feed. Since v149 the feed holds reminders that have come
// due; the section now says so (the unconfigured case also keeps the
// true half of the old line: the rest of a check's findings are
// briefed into the owner's conversations). No behaviour change.
// v152 (Jan 1, 2027): starter chips — an empty thread now offers a
// few example asks above the composer (first-minute audit), in the
// talk button's pill language; tapping one sends it down the typed
// message path. The chips render only while the thread is empty and
// retire with its first message. No other behaviour change.
// v153 (Jan 1, 2027): the 14-day free trial starts in the app. Trial
// links no longer leave for the website's mailto form: a signed-in
// visitor starts on one assistant with one tap (POST /api/trial/start,
// one trial per person ever, standard meter, day-11 reminder in the
// feed, automatic stop on day 14 with nothing deleted); a guest is
// routed to the You tab's sign-in card with the ask parked across
// the sign-in trip, and the website's ?trial= deep link lands in the
// same flow. The You tab's Account view carries the trial's card.
const CACHE = "prism5-v154";
// v110 (Dec 13, 2026): Prism own Android WebView shell behind her own sign-in, You > About this app, path-scoped auth return; Nova/Supernova downloads stay home. Auth and asset-link requests are never cached.
// v109 (Dec 13, 2026): server-only change — Nova's old download
// routes here redirect to Nova's own Android download
// (nova.prism5labs.com/api/download/android); Prism no longer holds
// her APK or asks for a Prism sign-in for it. No client change; the
// bump is the house rule for every build.
// v108 (Dec 13, 2026): retired Chrome-dependent Prism/Supernova TWA downloads and Prism App Link delegation; web-app/Silk copy. House-rule bump.
// v97 (Nov 28, 2026): server-only change — the website's app
// downloads are gated behind Google sign-in (/api/download/*). No
// client change; the bump is the house rule for every build.
// Images (portraits, thumbnails, brand art, chat backgrounds, icons)
// live in their own cache whose name does NOT change with the shell
// version. Before v52 every shell bump deleted the one cache on
// activate, so each deploy made every install re-download every
// portrait it touched. This cache survives bumps; unversioned
// entries are refreshed in the background by the fetch handler
// below (versioned ones are final once cached, since v139), and
// the name is only ever changed if the asset strategy itself changes.
const ASSETS = "prism5-assets-v1";
// The shell is the app itself. No opening movie or backdrop
// (Neil, Dec 10, 2026 — saved for ads): nothing film-shaped is
// referenced, loaded, or precached on open. The twelve chat
// backgrounds are NOT precached any more (v52): they were ~11 MB
// of the ~12 MB install, and the fetch handler now caches each
// one in the asset cache the first time the rotation reaches it.
const SHELL = ["/", "/index.html", "/styles.css", "/main.js", "/update-gate.js", "/manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/.well-known/") || url.pathname === "/oauth-return" || url.pathname === "/healthz") return;
  // Range requests (media streaming and seeking — the opening
  // film is the app's video now, v74): serve a 206 slice out of
  // the cache when the whole file is cached, so a clip plays from
  // the installed copy on reopen even on a slow connection. When
  // the file is not cached yet, fall through to the network
  // untouched — the opening film is never cached at all, so its
  // requests always take that path and stream. (The Cache API
  // cannot store a 206 partial response, so only whole 200s are
  // ever cached and sliced here.)
  if (event.request.headers.has("Range")) {
    event.respondWith(
      caches.match(event.request).then(async (cached) => {
        const range = event.request.headers.get("Range") || "";
        if (cached && cached.status === 200) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (m) {
            const buf = await cached.arrayBuffer();
            const total = buf.byteLength;
            let start;
            let end;
            if (m[1] === "" && m[2] !== "") {
              // Suffix range: the last N bytes.
              start = Math.max(0, total - parseInt(m[2], 10));
              end = total - 1;
            } else {
              start = parseInt(m[1] || "0", 10);
              end = m[2] !== "" ? parseInt(m[2], 10) : total - 1;
            }
            if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && start < total) {
              start = Math.max(0, start);
              end = Math.min(end, total - 1);
              return new Response(buf.slice(start, end + 1), {
                status: 206,
                headers: {
                  "content-type": cached.headers.get("content-type") || "video/mp4",
                  "content-range": `bytes ${start}-${end}/${total}`,
                  "content-length": String(end - start + 1),
                  "accept-ranges": "bytes",
                },
              });
            }
          }
        }
        return fetch(event.request);
      }),
    );
    return;
  }
  // Images go to the asset cache (see ASSETS above): cache-first with
  // a background refresh, in the cache that survives shell bumps, so a
  // deploy never makes an install re-download its portraits.
  // (The /heroes/ and /chat-bg/ prefixes left this list at v141
  // with the directories themselves: nothing has referenced either
  // since the paintings replaced the cutouts at v133 and the chat
  // backgrounds stopped riding along, so the routes were dead.)
  if (
    url.pathname.startsWith("/supernovas/") ||
    url.pathname.startsWith("/novas/") ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/brand/") ||
    url.pathname.startsWith("/rooms/") ||
    url.pathname.startsWith("/icons/")
  ) {
    event.respondWith(
      caches.open(ASSETS).then(async (cache) => {
        const cached = await cache.match(event.request);
        // Versioned image URLs (?v=...) are immutable by
        // construction — a new portrait takes a new version query,
        // so a cache hit is final and no background revalidation
        // fires (v139: the revalidation re-downloaded whole
        // portraits behind every view and almost never found
        // anything new). Unversioned paths keep the old
        // stale-while-revalidate refresh.
        if (cached && url.searchParams.has("v")) return cached;
        const network = fetch(event.request)
          .then((res) => {
            if (res.ok) cache.put(event.request, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request)
        .then((res) => {
          // Legacy guard: an old cached client asking for the
          // retired film never gets it stored in a cache.
          if (res.ok && url.pathname !== "/opening-film.mp4") {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});

// Web Push (Step 3): show the tap when a proactive check finds something
// new. The payload is a title and a body from the owner's own server, for
// the owner's own account — plus an image when the server sends one, so the
// picture and the message arrive as one notification.
self.addEventListener("push", (event) => {
  let data = { title: "Prism 5", body: "Something needs you." };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {}
  const options = {
    body: data.body,
    icon: "/icons/icon-192.png?v=80",
    tag: "prism5-proactive",
  };
  // The picture that goes with the message: shown big in the notification
  // when the server sends one; the app icon stays when it does not.
  if (typeof data.image === "string" && data.image) options.image = data.image;
  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if ("focus" in c) return c.focus();
      return self.clients.openWindow("/");
    }),
  );
});
