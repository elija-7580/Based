// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentBrain, AgentStore, ScriptedEngine, WorkspaceTools, type TextEmbedder } from "@based/brain";
import { expect, it, vi } from "vitest";
import { startApp } from "./helpers.js";

it.each(["0", "1"])("scheduler ranks own memories with the existing server model when opted in (%s)", async flag => {
  const model: TextEmbedder = { id: "test", async embed(texts) {
    return texts.map(t => {
      const v = new Float32Array(32);
      v[/water|gießen/i.test(t) ? 0 : 1] = 1;
      return v;
    });
  } };
  vi.stubEnv("BASED_AGENT_MEMORY_VECTORS", flag);
  const prompts: string[] = [];
  const app = await startApp({ brain: { embedder: async () => model, pauseMs: 0 },
    agentEngine: store => ({ policy }) => new ScriptedEngine({
      policy, tools: new WorkspaceTools(store).host(),
      script: request => { prompts.push(request.system ?? ""); return [{ text: "Done" }]; },
    }),
  }).finally(() => vi.unstubAllEnvs());
  try {
    const agents = new AgentStore(app.sync.store);
    const brain = new AgentBrain(app.sync.store);
    const by = agents.createAgent({ name: "Garden" });
    brain.remember({ fact: "Water the basil", by });
    brain.remember({ fact: "Water the orchids", by: agents.createAgent({ name: "Other" }) });
    for (let i = 0; i < 25; i++) brain.remember({ fact: "Budget " + i, by });
    await app.brain.start();
    await app.brain.idle();
    const run = async () => {
      const r = agents.assign({ agentID: by.id }, "Pflanzen gießen");
      await vi.waitFor(() => expect(agents.run(r.id)?.data.status).toBe("done"), { timeout: 5000 });
      return prompts.at(-1)!;
    };
    const result = await run();
    expect(result).not.toContain("orchids");
    expect(result.includes("Water the basil")).toBe(flag === "1");
    await app.brain.remove();
    expect(await run()).not.toContain("Water the basil");
  } finally { await app.close(); }
});
