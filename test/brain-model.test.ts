// Anthropic model resolution tests (Dec 20, 2026).
//
// Anthropic retired Claude Sonnet 4.5 on Nov 30, 2026. Prism's code
// default moved to the replacement on Nov 15, 2026, but a stale
// ANTHROPIC_MODEL override in the Render dashboard naming the retired
// model would still send every chat call to a dead model — the same
// stacked fault that broke Supernova on Dec 19, 2026. resolveAnthropicModel
// (src/server/config.ts) normalises the override the way Nova and
// Supernova do; these tests pin that behaviour down.

import { describe, test, expect } from "bun:test";

const { resolveAnthropicModel, DEFAULT_ANTHROPIC_MODEL } = await import(
  "../src/server/config"
);

describe("resolveAnthropicModel", () => {
  test("unset and empty resolve to the current default", () => {
    expect(resolveAnthropicModel(undefined)).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(resolveAnthropicModel("")).toBe(DEFAULT_ANTHROPIC_MODEL);
    expect(resolveAnthropicModel("   ")).toBe(DEFAULT_ANTHROPIC_MODEL);
  });

  test("the retired model, alias or dated id, resolves to the default", () => {
    expect(resolveAnthropicModel("claude-sonnet-4-5")).toBe(
      DEFAULT_ANTHROPIC_MODEL,
    );
    expect(resolveAnthropicModel("claude-sonnet-4-5-20250929")).toBe(
      DEFAULT_ANTHROPIC_MODEL,
    );
    expect(resolveAnthropicModel("  claude-sonnet-4-5  ")).toBe(
      DEFAULT_ANTHROPIC_MODEL,
    );
  });

  test("the current default and any other deliberate choice pass through", () => {
    expect(resolveAnthropicModel("claude-sonnet-5-5")).toBe(
      "claude-sonnet-5-5",
    );
    expect(resolveAnthropicModel("claude-opus-4-5")).toBe("claude-opus-4-5");
  });

  test("the default is the current model, not the retired one", () => {
    expect(DEFAULT_ANTHROPIC_MODEL).toBe("claude-sonnet-5-5");
  });
});
