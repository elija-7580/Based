// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { AiConfig, ModelChoice } from "./aiConfig.js";
import { modelText, shortTitle, type ModelRow } from "./modelChoices.js";

const config = { isLocal: (c: ModelChoice) => c.kind === "ollama", planModels: () => undefined } as unknown as AiConfig;
const row = (kind: string, model: string): ModelRow => ({ id: model, label: "Auto", group: "", detail: "", keywords: "", api: false,
  choice: { kind, model, ref: `${kind}/${model}`, source: "device" } as unknown as ModelChoice });

describe("Beschriftung am Modellknopf auf Home", () => {
  it("nennt nur den Namen, mit Agenten-Details auch die Denkstufe", () => {
    expect(shortTitle(config, row("chatgpt", "auto"))).toBe("ChatGPT");
    expect(shortTitle(config, row("chatgpt", "auto"), true)).toBe("ChatGPT · Standard");
    expect(shortTitle(config, row("claude", "auto"), true)).toBe("Claude");
    expect(shortTitle(config, row("ollama", "llama3"))).toBe("llama3");
  });
  it("nennt ein beim Namen gewähltes Abo-Modell, die Denkstufe hat dann ihre eigene Pille", () => {
    const plan = { isLocal: () => false, planModel: () => undefined, planModels: () => ({ models: [{ id: "gpt-a", name: "GPT A" }] }) } as unknown as AiConfig;
    expect(shortTitle(plan, row("chatgpt", "gpt-a"))).toBe("GPT A");
    expect(shortTitle(plan, row("chatgpt", "auto"))).toBe("ChatGPT");
    expect(shortTitle(plan, row("chatgpt", "auto"), true)).toBe("ChatGPT");
  });
  it("sagt weiter dazu, wenn jeder Aufruf kostet", () => {
    expect(shortTitle(config, row("openai", "gpt-5"))).toBe("gpt-5 · OpenAI API");
  });
  it("nennt einen eigenen Modellserver nur dann lokal, wenn seine Adresse oder der Based-Server das belegt", () => {
    const at = (local: boolean) => ({ isLocal: () => local, planModels: () => undefined }) as unknown as AiConfig;
    const detail = (local: boolean, kind: string, extra: Partial<ModelChoice> = {}) =>
      modelText(at(local), { ...row(kind, "gpt-4.1").choice!, source: undefined, ...extra } as ModelChoice);
    expect(detail(true, "compatible")).toMatchObject({ detail: "Local", api: false });
    expect(detail(false, "compatible")).toMatchObject({ detail: "Remote · May charge", api: true });
    expect(detail(true, "ollama")).toMatchObject({ detail: "Local", api: false });
    expect(detail(false, "ollama")).toMatchObject({ detail: "Remote · May charge", api: true });
    expect(detail(false, "ollama", { source: "server" })).toMatchObject({ detail: "Local · Server", api: false });
    expect(detail(false, "compatible", { source: "server" })).toMatchObject({ detail: "compatible API", api: true });
    // Hinter einer lokalen Adresse eines bezahlten Anbieters steht ein Proxy, kein eigenes Modell.
    expect(detail(true, "openai")).toMatchObject({ detail: "OpenAI API", api: true });
  });
  it("nimmt ohne eigenes Modell die feste Beschriftung", () => {
    const { choice: _, ...auto } = row("x", "");
    expect(shortTitle(config, auto)).toBe("Auto");
  });
});
