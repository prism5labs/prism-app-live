// Boot loading screen (Dec 22, 2026): the cover in index.html stands
// over the app while everything behind it loads, and comes down the
// moment the first render lands. These are source-wiring checks in
// the house pattern: the markup, the animation, the dismissal, both
// failsafes, and the cache bump must all be present and agree.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const indexSrc = readFileSync(join(root, "public/index.html"), "utf8");
const mainSrc = readFileSync(join(root, "client/main.ts"), "utf8");
const swSrc = readFileSync(join(root, "public/sw.js"), "utf8");

describe("boot screen: source wiring", () => {
  test("the cover, its prism art, and its wordmark are in index.html", () => {
    expect(indexSrc).toContain('id="boot-screen"');
    expect(indexSrc).toContain('class="boot-prism"');
    expect(indexSrc).toContain('class="boot-beam"');
    expect(indexSrc).toContain('class="boot-ray r1"');
    expect(indexSrc).toContain('class="boot-word">Prism 5<');
    // Reduced motion is respected: the animations switch off.
    expect(indexSrc).toContain("prefers-reduced-motion: reduce");
    // The fade-out state the dismissal toggles.
    expect(indexSrc).toContain("#boot-screen.boot-done");
  });

  test("an independent failsafe in index.html brings the cover down at 12s", () => {
    expect(indexSrc).toContain('getElementById("boot-screen")');
    expect(indexSrc).toContain("}, 12000);");
  });

  test("main.ts dismisses on ready and arms its own 9s backstop", () => {
    expect(mainSrc).toContain("function dismissBootScreen()");
    expect(mainSrc).toContain("window.setTimeout(dismissBootScreen, 9000);");
    // Dismissal is called from boot: after the first render, and on
    // the no-state retry render.
    const calls = mainSrc.split("dismissBootScreen();").length - 1;
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  test("cache bump is present", () => {
    expect(swSrc).toContain('const CACHE = "prism5-v124"');
  });
});
