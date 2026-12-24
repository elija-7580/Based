// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Modelle eines Abos: Schreibweise im Modellfeld, Auswahl der CLI über ACP (`configOptions`), Liste je Agent.
// Gegen den Fake-ACP-Agenten als echten Kindprozess (fixtures/fake-acp-agent.mjs, Startargument "--models").
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CodingSessions, CodingError, parseConfigOptions, parsePlanModel, parseSessionUpdate, planModelBase, planModelValue, planSessionChoice,
  type AgentDefinition,
} from "../src/index.js";
import { spawnAgent, type SpawnedAgent } from "../src/acp/stdio.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const agent = (id: string, ...args: string[]): AgentDefinition => ({ id, name: "Fake Agent", command: process.execPath, args: [FAKE, ...args], env: {}, icon: "🤖", enabled: true, note: "" });
const withModels = agent("fake", "--models");
const legacy = agent("old", "--legacy-models");
const plain = agent("plain");

const running: SpawnedAgent[] = [];
afterEach(() => { for (const a of running.splice(0)) a.stop(); });

function sessions(agents: AgentDefinition[], extra: Partial<ConstructorParameters<typeof CodingSessions>[0]> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plan-models-")));
  let starts = 0;
  const coding = new CodingSessions({ agents: () => agents, roots: [root], ...extra,
    connect: async (a, cwd, roots, permissions) => {
      starts += 1;
      const p = await spawnAgent(a, { cwd, allowedRoots: roots, permissions, baseEnv: { PATH: process.env.PATH, HOME: "/home/x" } });
      running.push(p);
      return p;
    } });
  return { coding, root, starts: () => starts };
}

async function turn(coding: CodingSessions, id: string, prompt: string) {
  coding.prompt(id, prompt);
  const all: { type: string; text?: string }[] = [];
  for (let i = 0, next = 0; i < 50 && !all.some((e) => e.type === "result"); i++) {
    const r = await coding.events(id, next, 500);
    all.push(...r.events);
    next = r.next;
  }
  return all;
}
const said = (events: { type: string; text?: string }[]) => events.filter((e) => e.type === "textDelta").map((e) => e.text ?? "").join("");

describe("Schreibweise der Abo-Wahl", () => {
  it("alte Werte bleiben, was sie waren", () => {
    expect(parsePlanModel("auto")).toEqual({ model: undefined, effort: undefined, level: "auto" });
    expect(parsePlanModel("low")).toEqual({ model: undefined, effort: "low", level: "low" });
    expect(parsePlanModel("high")).toEqual({ model: undefined, effort: "high", level: "high" });
    expect(parsePlanModel(undefined)).toEqual({ model: undefined, effort: undefined, level: "auto" });
  });

  it("Modell, Modell mit Stufe, nur Stufe", () => {
    expect(parsePlanModel("gpt-5.5")).toEqual({ model: "gpt-5.5", effort: undefined, level: undefined });
    expect(parsePlanModel("gpt-5.5@xhigh")).toEqual({ model: "gpt-5.5", effort: "xhigh", level: undefined });
    expect(parsePlanModel("auto@xhigh")).toEqual({ model: undefined, effort: "xhigh", level: undefined });
    expect(parsePlanModel("opus[1m]@high")).toEqual({ model: "opus[1m]", effort: "high", level: undefined });
  });

  it("schreiben: alte Form, wo sie reicht; hin und zurück gleich", () => {
    expect(planModelValue(undefined, undefined)).toBe("auto");
    expect(planModelValue("auto", "low")).toBe("low");
    expect(planModelValue(undefined, "high")).toBe("high");
    expect(planModelValue(undefined, "medium")).toBe("auto@medium");
    expect(planModelValue("gpt-5.5", undefined)).toBe("gpt-5.5");
    expect(planModelValue("gpt-5.5", "low")).toBe("gpt-5.5@low");
    for (const v of ["auto", "low", "high", "auto@xhigh", "gpt-5.5", "gpt-5.5@medium"]) {
      const p = parsePlanModel(v);
      expect(planModelValue(p.model, p.effort)).toBe(v);
    }
    expect(["auto", "low", "auto@xhigh", "m", "m@low"].map(planModelBase)).toEqual(["auto", "auto", "auto", "m", "m"]);
  });

  it("Sitzung: Codex behält den Override für alte Werte, Claude bekommt die Stufe über die Sitzung", () => {
    expect(planSessionChoice("high", true)).toEqual({ level: "high" });
    expect(planSessionChoice("high", false)).toEqual({ level: "auto", thinking: "high" });
    expect(planSessionChoice("auto", false)).toEqual({ level: "auto" });
    expect(planSessionChoice("gpt-5.5@xhigh", true)).toEqual({ level: "auto", model: "gpt-5.5", thinking: "xhigh" });
    expect(planSessionChoice("sonnet", false)).toEqual({ level: "auto", model: "sonnet" });
  });
});

describe("ACP configOptions", () => {
  it("liest Auswahllisten, Gruppen flach; anderes wird übersprungen", () => {
    const options = parseConfigOptions([
      { id: "model", name: "Model", category: "model", type: "select", currentValue: "a", options: [{ group: "g", name: "G", options: [{ value: "a", name: "A", description: "first" }] }, { value: "b", name: "B" }] },
      { id: "fast", name: "Fast", type: "boolean", currentValue: true },
      { id: "broken" },
      "nope",
    ]);
    expect(options).toEqual([{ id: "model", name: "Model", category: "model", current: "a", options: [{ value: "a", name: "A", description: "first" }, { value: "b", name: "B" }] }]);
    expect(parseConfigOptions(undefined)).toEqual([]);
    expect(parseSessionUpdate({ update: { sessionUpdate: "config_option_update", configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "b", options: [{ value: "b", name: "B" }] }] } }))
      .toMatchObject({ type: "configOptions", options: [{ id: "model", current: "b" }] });
  });
});

describe("Modelle der angemeldeten CLI", () => {
  it("Liste mit Denkstufen je Modell; eine halbe Stunde aus dem Speicher, refresh fragt neu", async () => {
    let now = 1_000;
    const { coding, starts } = sessions([withModels], { now: () => now });
    const list = await coding.models("fake");
    expect(list).toMatchObject({ agent: "fake", current: "gpt-fake", at: 1_000 });
    expect(list.models.map((m) => [m.id, m.name, m.effort, m.efforts?.map((e) => e.id)])).toEqual([
      ["gpt-fake", "GPT Fake", "medium", ["low", "medium", "high"]],
      ["gpt-fake-mini", "GPT Fake mini", "medium", ["low", "medium"]],
      ["gpt-fake-pro", "GPT Fake Pro", "medium", ["medium", "high", "xhigh"]],
    ]);
    expect(list.models[0]!.description).toBe("Best for most tasks");
    now += 29 * 60_000;
    expect(await coding.models("fake")).toBe(list);
    expect(starts()).toBe(1);
    now += 2 * 60_000;
    expect((await coding.models("fake")).at).toBe(now);
    expect((await coding.models("fake", true)).at).toBe(now);
    expect(starts()).toBe(3);
    expect(coding.list()).toEqual([]);
    coding.closeAll();
  });

  it("ältere Adapter (models + session/set_model): Modelle ohne Denkstufen; Agent ohne Auswahl: leer und nicht gemerkt", async () => {
    const { coding, starts } = sessions([legacy, plain]);
    const old = await coding.models("old");
    expect(old.models.map((m) => m.id)).toEqual(["gpt-fake", "gpt-fake-mini", "gpt-fake-pro"]);
    expect(old.models.every((m) => m.efforts === undefined)).toBe(true);
    expect((await coding.models("plain")).models).toEqual([]);
    await coding.models("plain");
    expect(starts()).toBe(3);
    await expect(coding.models("nope")).rejects.toThrow(CodingError);
    coding.closeAll();
  });

  it("Sitzung mit Modell und Denkstufe: die CLI läuft damit", async () => {
    const { coding, root } = sessions([withModels]);
    const v = await coding.create({ agentId: "fake", cwd: root, model: "gpt-fake-pro", thinking: "xhigh" });
    expect(v).toMatchObject({ state: "idle", model: "gpt-fake-pro", thinking: "xhigh" });
    expect(said(await turn(coding, v.id, "config"))).toBe("gpt-fake-pro@xhigh");
    const only = await coding.create({ agentId: "fake", cwd: root, thinking: "low" });
    expect(said(await turn(coding, only.id, "config"))).toBe("gpt-fake@low");
    coding.closeAll();
  });

  it("Wahl, die die CLI nicht anbietet: Sitzung läuft mit dem Standard und sagt es", async () => {
    const { coding, root } = sessions([withModels, plain]);
    const v = await coding.create({ agentId: "fake", cwd: root, model: "gone", thinking: "xhigh" });
    expect(v.state).toBe("idle");
    const first = await coding.events(v.id, 0, 10);
    expect(first.events.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text)).toEqual([
      "Fake Agent does not offer the model “gone” with this sign-in. Using its default.",
      "Fake Agent does not offer the thinking level “xhigh” with this sign-in. Using its default.",
    ]);
    expect(said(await turn(coding, v.id, "config"))).toBe("gpt-fake@medium");
    const none = await coding.create({ agentId: "plain", cwd: root, model: "gpt-fake" });
    expect(none.state).toBe("idle");
    coding.closeAll();
  });

  it("ältere Adapter: Modell setzen geht über session/set_model", async () => {
    const { coding, root } = sessions([legacy]);
    const v = await coding.create({ agentId: "old", cwd: root, model: "gpt-fake-mini" });
    expect(said(await turn(coding, v.id, "config"))).toBe("gpt-fake-mini@medium");
    coding.closeAll();
  });
});
