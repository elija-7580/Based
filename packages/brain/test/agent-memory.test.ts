// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Etappe 7: Gedächtnis je Agent – `remember` in einem Agenten-Lauf trägt „Saved by:“, auch über run_tool.
import { describe, expect, it } from "vitest";
import { AgentBrain, attributeMemories, savedByID, withSavedBy, WorkspaceTools, type ToolHost } from "../src/index.js";
import { memoryStore } from "./helpers.js";

describe("memory per agent", () => {
  it("sets saved_by on remember, directly and through run_tool, and overrides what the model sent", () => {
    const by = { id: "agent-1", name: "Mail sorter" };
    expect(withSavedBy("remember", { fact: "x", saved_by: { id: "forged", name: "Me" } }, by)).toEqual({ fact: "x", saved_by: by });
    expect(withSavedBy("run_tool", { name: "remember", args: '{"fact":"y"}' }, by)).toEqual({ name: "remember", args: { fact: "y", saved_by: by } });
    expect(withSavedBy("search", { query: "a" }, by)).toEqual({ query: "a" });
  });

  it("stores who saved a memory and reads it back from the body", async () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store).host();
    const host: ToolHost = attributeMemories(tools, { id: "agent-1", name: "Mail sorter", runID: "a b" });
    const r = await host.call("remember", { fact: "Elena prefers calls in the morning.", type: "People" });
    expect(r.isError).toBe(false);
    const own = await tools.call("remember", { fact: "The office closes at six on Fridays." });
    expect(own.isError).toBe(false);
    const memories = new AgentBrain(store).memories();
    const saved = memories.find((m) => m.title.startsWith("Elena"))!;
    expect(saved.by).toBe("agent-1");
    expect(saved.body).toContain("Run: [Open run](based://run/a%20b)");
    expect(saved.body).toContain("Saved by: [Mail sorter](based://agent/agent-1)");
    expect(memories.find((m) => m.title.startsWith("The office"))!.by).toBeUndefined();
    expect(savedByID("Saved by: [A](based://agent/a%20b)")).toBe("a b");
  });
});
