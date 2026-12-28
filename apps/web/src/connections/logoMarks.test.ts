// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { MCP_CATALOG } from "@based/brain/mcp";
import { PROVIDERS } from "../chat/aiConfig.js";
import { AI_APP_CLIENTS } from "../desktop/aiApps.js";
import { logoFor, logoSymbol, MARKS, modelMark } from "./logoMarks.js";

it("jedes Modell trägt das Logo seines Herstellers", () => {
  const cases: Record<string, string | undefined> = {
    "chatgpt/auto": "openai", "claude/opus@high": "claude", "anthropic/claude-opus-5-6": "claude", "openai/gpt-5": "openai", "openai/o3-mini": "openai",
    "openrouter/google/gemini-pro": "gemini", "openrouter/meta-llama/llama-3": "meta", "openrouter/x-ai/grok-4": "grok", "openrouter/auto": "openrouter",
    "gpt-5": "openai", "Claude Code": "claude", "Codex (your plan)": "openai", "Gemini CLI": "gemini", codex: "openai",
    // Bei Ollama vergibt der Nutzer die Namen: immer Ollama. Unbekanntes bekommt kein Zeichen.
    "ollama/claude-clone": "ollama", "compatible/my-model": undefined, "my-openai-thing": undefined, constructor: undefined, "x/constructor/y": undefined, Scripted: undefined, "": undefined,
  };
  for (const [model, mark] of Object.entries(cases)) expect(modelMark(model), model).toBe(mark);
  expect(modelMark(undefined)).toBeUndefined();
  expect(logoSymbol("chatgpt/auto")).toBe("logo.openai");
});

it("alle eingebauten Anbieter und KI-Apps haben ein Logo", () => {
  for (const { kind } of PROVIDERS) if (kind !== "compatible") {
    expect(MARKS[modelMark(kind)!], kind).toBeDefined();
    expect(logoFor("model:" + kind)?.kind, kind).toBe("mark");
  }
  for (const { id } of AI_APP_CLIENTS) expect(MARKS[modelMark(id)!], id).toBeDefined();
});

it("jeder Dienst im Katalog trägt sein Logo; nur für Fireflies gibt es kein freies Zeichen", () => {
  // „Files on this computer“ ist kein Anbieter und behält das allgemeine Symbol.
  const plain = MCP_CATALOG.filter((e) => !["mark", "colors", "google"].includes(logoFor("tool:" + e.id)?.kind ?? "")).map((e) => e.id);
  expect(plain.sort()).toEqual(["filesystem", "fireflies"]);
  expect(logoFor("account:fastmail")?.kind).toBe("colors");
  // Ein Name aus der Hand des Nutzers bekommt nie ein Zeichen.
  expect(logoFor("slack")).toBeUndefined();
  expect(logoFor("tool:constructor")).toBeUndefined();
});
