// Chat contrast guard (Dec 13, 2026): no look may put its ink on
// the wrong scrim or lose the message sheet again.
const css = await Bun.file("public/styles.css").text();
let fails = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "ok" : "FAIL"} ${name}`); if (!ok) fails++; };
const tail = css.slice(css.lastIndexOf("Chat contrast"));
check("signal-red dark scrim", tail.includes("look-signal-red) .app-bg-scrim") && tail.includes("rgba(14, 14, 16, 0.84)"));
check("night-watch dark scrim", tail.includes("look-night-watch) .app-bg-scrim") && tail.includes("rgba(5, 7, 10, 0.84)"));
check("ledger cream scrim", tail.includes("look-ledger-lake) .app-bg-scrim") && tail.includes("rgba(255, 246, 224, 0.86)"));
check("look message sheet", tail.includes("color-mix(in srgb, var(--cream) 95%, transparent)"));
check("portrait in flow", /\.thread-portrait \{\s+position: static/.test(tail));
const lum = (c: number[]) => { const v = c.map((x) => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
const hx = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const cr = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
// Worst case: the 95% sheet straight over pure white / pure black art.
for (const [name, ground, art, inks] of [
  ["signal", "#0E0E10", [255,255,255], ["#F7F2E7", "#D9D3C3", "#B9B2A2"]],
  ["night", "#05070A", [255,255,255], ["#E9E4D6", "#C4BFAF", "#9AA3AD"]],
  ["ledger", "#F7F0DC", [0,0,0], ["#141210", "#3D3831", "#6E6455"]],
] as const) {
  const g = hx(ground), bg = g.map((x, i) => x * .95 + art[i] * .05);
  for (const ink of inks) check(`${name} ${ink} >=4.5 (${cr(hx(ink), bg).toFixed(2)})`, cr(hx(ink), bg) >= 4.5);
}
if (fails) process.exit(1);
console.log("chat contrast: all checks passed");

export {};
