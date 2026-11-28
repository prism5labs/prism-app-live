// Launch copy. House sweep, Nov 28, 2026: the earlier builder-app (v9)
// numbers — 90,000 / 45,000 / 7,500 / 15,000 "lines of instructions",
// 30 specialists, five tuning dials, and the 300 / 150 / 50 / 25 build
// hours — do not match the product: the whole app is about 21,000 lines
// of code, the tuning is seven yes/no questions (src/shared/voices.ts),
// and no build-hours record exists. They are out. What remains is what
// the server actually does, stated plainly.

export const TIER_COPY = {
  supernova: {
    title: "Supernova",
    body: "A Supernova is the full helper — one Brain, one Face, every job duty. Its instructions are written carefully and tested until they work, and how it talks is tuned to what matters to you, by seven plain yes/no questions. When you buy a Supernova, you get all of it, built in.",
  },
  satellite: {
    title: "Satellite",
    body: "A Satellite is a smaller build — one Brain, one Face, one job duty — written and tested the same careful way, built from the same system.",
  },
  plug: {
    title: "Plug",
    body: "A Plug is one job, fully automated, written and tested the same way.",
  },
  spark: {
    title: "Spark",
    body: "A Spark is one button, one job, written and tested the same way.",
  },
};

// Upkeep, in plain words (decided Nov 15, 2026).
export const UPKEEP_COPY = {
  title: "Upkeep",
  priceLine: "$29 a month",
  body: "Upkeep is the care that keeps your Launch alive: unlimited chat, Launch updates as they come out, priority support, and voice calls in chat. Every purchase already includes 300 chats a month, free forever, and Upkeep is never required to use what you bought.",
  included: [
    "Unlimited chat",
    "Launch updates",
    "Priority support",
    "Voice calls in chat",
  ],
};

// The free 300 chats a month, in plain words.
export const FREE_CHATS_COPY =
  "Every purchase includes 300 chats a month, free forever — no subscription needed.";
