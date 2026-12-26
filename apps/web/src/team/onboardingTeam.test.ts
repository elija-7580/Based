// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { describe, expect, it } from "vitest";
import { applyTeamAnswer, firstTeam, fittingModel, rowText, SECURITY, teamChanges, teamPrompt, type TeamModel } from "./onboardingTeam.js";

const plan = (ref: string): TeamModel => ({ ref, plan: true }), key = (ref: string): TeamModel => ({ ref, plan: false });
const ALL = [plan("claude/auto"), plan("chatgpt/auto"), key("mistral/mistral-large-latest"), key("deepseek/deepseek-chat")];
type Snap = Pick<AgentSnapshot, "agents" | "main">;
const main = (model?: string) => ({ v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" }, ...(model ? { model } : {}) }) as AgentSnapshot["main"];
const agent = (id: string, name: string, model?: string) => ({ id, name, data: { ...main(model), kind: "agent", role: "Does " + name } }) as NonNullable<AgentSnapshot["agents"]>[number];

describe("Team im Einstieg", () => {
  it("gibt jeder Rolle das passende verbundene Modell", () => {
    expect(firstTeam({ main: main() }, ALL).map((r) => [r.name, r.model])).toEqual([
      ["Main agent", "claude/auto"], ["Inbox editor", "chatgpt/auto"], ["Researcher", "deepseek/deepseek-chat"], [SECURITY.name, "mistral/mistral-large-latest"]]);
  });

  it("nimmt, was da ist, das Abo vor dem Schlüssel, und für die Inbox DeepSeek nur ohne Alternative", () => {
    expect(fittingModel([key("anthropic/claude-x"), plan("claude/auto")], ["claude"])).toBe("claude/auto");
    const two = firstTeam(undefined, [key("deepseek/deepseek-chat"), key("ollama/llama3")]);
    expect(two.every((r) => r.model)).toBe(true);
    expect(firstTeam(undefined, [key("deepseek/deepseek-chat"), key("openrouter/google/gemini-pro")])[1]!.model).toBe("openrouter/google/gemini-pro");
    expect(firstTeam(undefined, []).every((r) => r.model === "")).toBe(true);
  });

  it("sagt beim Inbox-Agenten, ob sein Modell Fremdem standhält", () => {
    const inbox = firstTeam({ main: main() }, ALL)[1]!;
    expect(rowText(inbox)).toContain("has a model that is hard to trick");
    expect(rowText({ ...inbox, model: "deepseek/deepseek-chat" })).toContain("Claude, GPT or Gemini are harder to trick");
  });

  it("zeigt vorhandene Agenten statt eines neuen Vorschlags", () => {
    const snap: Snap = { main: main("chatgpt/auto"), agents: [agent("a1", "Mika", "claude/auto")] };
    const rows = firstTeam(snap, ALL);
    expect(rows.map((r) => [r.id, r.model])).toEqual([[MAIN_AGENT_ID, "chatgpt/auto"], ["a1", "claude/auto"]]);
    expect(teamChanges(rows, snap)).toEqual({ fresh: [], updates: [] });
  });

  it("schreibt nur, was sich ändert; neue Agenten bekommen keine Verbindungen", () => {
    const snap: Snap = { main: main("chatgpt/auto"), agents: [agent("a1", "Mika", "claude/auto")] };
    const rows = firstTeam(snap, ALL).map((r) => ({ ...r, model: "" }));
    expect(teamChanges(rows, snap)).toEqual({ fresh: [], updates: [{ id: "a1", patch: { model: "", role: "Does Mika" } }], main: "" });
    const fresh = teamChanges(firstTeam({ main: main() }, ALL), { main: main() });
    expect(fresh.main).toBe("claude/auto");
    expect(fresh.fresh).toHaveLength(3);
    expect(fresh.fresh.every((f) => f.input.connections?.length === 0 && f.input.instructions)).toBe(true);
  });

  const rows = firstTeam({ main: main() }, ALL), refs = ALL.map((m) => m.ref);
  it("übernimmt die Antwort des Modells, aber nur bekannte Modelle", () => {
    const next = applyTeamAnswer(rows, '```json\n{"add":[{"name":"Meeting prep","role":"Prepares your meetings","instructions":"Read the notes first.","model":"claude/auto"},{"name":"X","role":"Y","model":"openai/none"},{"name":"researcher","role":"again"}],"change":[{"name":"Inbox editor","model":"claude/auto"},{"name":"Main agent","role":"Evil","model":"chatgpt/auto"}],"remove":["Security reviewer","Main agent"]}\n```', refs);
    expect(next.map((r) => [r.name, r.model])).toEqual([["Main agent", "chatgpt/auto"], ["Inbox editor", "claude/auto"], ["Researcher", "deepseek/deepseek-chat"], ["Meeting prep", "claude/auto"], ["X", ""]]);
    expect(next[0]!.role).toBe(rows[0]!.role);
  });

  it("wirft vorhandene Agenten nie hinaus und meldet unbrauchbare Antworten", () => {
    const own = firstTeam({ main: main(), agents: [agent("a1", "Mika")] }, ALL);
    expect(() => applyTeamAnswer(own, '{"remove":["Mika"]}', refs)).toThrow(/usable/);
    expect(() => applyTeamAnswer(rows, "Sorry, I can't.", refs)).toThrow(/usable/);
    expect(() => applyTeamAnswer(rows, "{}", refs)).toThrow(/usable/);
  });

  it("schickt dem Modell nur Namen, Rollen und Modelle", () => {
    expect(JSON.parse(teamPrompt(rows, [{ ref: "claude/auto", name: "Claude" }], " more "))).toEqual({ request: "more", team: rows.map(({ name, role, model }) => ({ name, role, model })), models: [{ ref: "claude/auto", name: "Claude" }] });
  });
});
