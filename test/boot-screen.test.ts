// Boot loading screen (Dec 22, 2026): the cover in index.html stands
// over the app while everything behind it loads. Refinements the
// same evening, at Neil's word: the cover stands a full couple of
// seconds even when the app is ready sooner, and as it lifts the
// app itself animates in. These are source-wiring checks in the
// house pattern: the markup, the animation, the minimum stay, the
// entrance, the dismissal, both failsafes, and the cache bump must
// all be present and agree.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const indexSrc = readFileSync(join(root, "public/index.html"), "utf8");
const mainSrc = readFileSync(join(root, "client/main.ts"), "utf8");
const stylesSrc = readFileSync(join(root, "public/styles.css"), "utf8");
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

  test("the cover stands its couple of seconds: dismissal waits out the minimum", () => {
    // A named minimum of two seconds, measured from boot start,
    // and a dismissal that defers the fade by whatever of it is
    // left when the app becomes ready early.
    expect(mainSrc).toContain("const BOOT_MIN_MS = 2000;");
    expect(mainSrc).toContain("const bootStartedAt = performance.now();");
    expect(mainSrc).toContain("BOOT_MIN_MS - (performance.now() - bootStartedAt)");
    expect(mainSrc).toContain("window.setTimeout(fadeBootScreen, remaining);");
    expect(mainSrc).toContain("function fadeBootScreen()");
    // The minimum is a floor, never a gate: past it, the fade is
    // immediate — the same dismissal falls straight through.
    expect(mainSrc).toContain("fadeBootScreen();");
  });

  test("the failsafes stand unchanged, so the minimum can never trap anyone", () => {
    // main.ts's own 9s backstop still arms the same dismissal (by
    // then the minimum is long past, so it fades at once), and the
    // independent inline failsafe in index.html still brings the
    // cover down at 12s knowing nothing of the minimum.
    expect(mainSrc).toContain("window.setTimeout(dismissBootScreen, 9000);");
    expect(indexSrc).toContain("}, 12000);");
  });

  test("as the cover lifts, the app animates in — and rests under reduced motion", () => {
    // main.ts marks the body as the fade begins, and clears the
    // mark once the entrance has played.
    expect(mainSrc).toContain('document.body.classList.add("boot-entered")');
    expect(mainSrc).toContain('document.body.classList.remove("boot-entered")');
    // styles.css answers with the entrance on the app's chrome —
    // header, view and nav — on the view timing.
    expect(stylesSrc).toContain("body.boot-entered .app-top");
    expect(stylesSrc).toContain("body.boot-entered .view");
    expect(stylesSrc).toContain("body.boot-entered .nav");
    expect(stylesSrc).toContain("@keyframes boot-enter");
    expect(stylesSrc).toContain("animation: boot-enter var(--t-view) var(--ease) both;");
    // Reduced motion: no entrance movement at all.
    expect(stylesSrc).toContain(
      "body.boot-entered .app-top, body.boot-entered .view, body.boot-entered .nav { animation: none; }",
    );
  });

  test("the v123 phone-taps guidance survived", () => {
    expect(mainSrc).toContain("function phoneTapsCapable()");
    expect(mainSrc).toContain("Open this app in Chrome, or install it from Chrome");
  });

  test("cache bump is present", () => {
    expect(swSrc).toContain('const CACHE = "prism5-v128"');
  });
});
