// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { AiConfig, ModelChoice } from "./aiConfig.js";
import { shortTitle, type ModelRow } from "./modelChoices.js";

const config = { isLocal: (c: ModelChoice) => c.kind === "ollama" } as unknown as AiConfig;
const row = (kind: string, model: string): ModelRow => ({ id: model, label: "Auto", group: "", detail: "", keywords: "", api: false,
  choice: { kind, model, ref: `${kind}/${model}`, source: "device" } as unknown as ModelChoice });

describe("Beschriftung am Modellknopf auf Home", () => {
  it("nennt nur den Namen, mit Agenten-Details auch die Denkstufe", () => {
    expect(shortTitle(config, row("chatgpt", "auto"))).toBe("ChatGPT");
    expect(shortTitle(config, row("chatgpt", "auto"), true)).toBe("ChatGPT · Standard");
    expect(shortTitle(config, row("claude", "auto"), true)).toBe("Claude");
    expect(shortTitle(config, row("ollama", "llama3"))).toBe("llama3");
  });
  it("sagt weiter dazu, wenn jeder Aufruf kostet", () => {
    expect(shortTitle(config, row("openai", "gpt-5"))).toBe("gpt-5 · OpenAI API");
  });
  it("nimmt ohne eigenes Modell die feste Beschriftung", () => {
    const { choice: _, ...auto } = row("x", "");
    expect(shortTitle(config, auto)).toBe("Auto");
  });
});
