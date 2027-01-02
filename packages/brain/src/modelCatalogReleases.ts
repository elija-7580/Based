// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Reviewed model facts, oldest release first. To update, append a release with a higher version that keeps every
// earlier entry. `loadModelCatalog` checks each one at start and stays on the last valid release if one is faulty.
// Claude standard API rates (cachedInput is a cache read): https://platform.claude.com/docs/en/about-claude/pricing
// Claude IDs and limits: https://platform.claude.com/docs/en/models/<name>/overview
// Claude Haiku 5.5 has no entry because its price depends on the prompt length, which one rate cannot express.
// GPT-4.1 standard API rates and limits: https://developers.openai.com/api/docs/models/gpt-4.1
const claude = (model: string, input: number, output: number, cachedInput: number) => ({
  provider: "anthropic", model, access: "api", contextTokens: 1000000, outputTokens: 128000,
  images: true, tools: true, estimate: { input, output, cachedInput },
});
const gpt41 = {
  provider: "openai", model: "gpt-4.1", access: "api", contextTokens: 1047576, outputTokens: 32768,
  images: true, tools: true, estimate: { input: 2, output: 8, cachedInput: 0.5 },
};

export const MODEL_CATALOG_RELEASES: readonly unknown[] = [
  {
    // Version 2 also listed two Claude planning values without an official source. They are left out here, so a
    // fallback shows those prices as unknown.
    version: 2, asOf: "2027-01-01", source: "OpenAI GPT-4.1 API model page",
    currency: "USD", unit: "millionTokens",
    entries: [gpt41],
  },
  {
    version: 3, asOf: "2027-01-02", source: "Claude API pricing and model pages",
    currency: "USD", unit: "millionTokens",
    entries: [
      claude("claude-sonnet-5-5", 2, 10, 0.1),
      claude("claude-opus-5-5", 4, 20, 0.2),
      claude("claude-sonnet-5-6", 2, 10, 0.1),
      claude("claude-opus-5-6", 4, 20, 0.2),
      claude("claude-opus-5", 5, 25, 0.5),
      claude("claude-fable-5-1", 10, 50, 0.25),
      claude("claude-fable-5-2", 8, 40, 0.2),
      { ...gpt41, source: "OpenAI GPT-4.1 API model page", asOf: "2027-01-01" },
    ],
  },
];
