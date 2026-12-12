// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Agent stumm schalten (11.12.2026, Vorbild Orca): „fertig“ und „gescheitert“ melden sich nicht, „braucht dich“ schon.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, InboxStore, MAIN_AGENT_ID } from "../src/index.js";

const T0 = Date.UTC(2026, 11, 11, 9);
function setup() {
  let t = fromMs(T0);
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 0.001) });
  const agents = new AgentStore(store, () => T0);
  return { agents, inbox: new InboxStore(store, agents, () => T0) };
}

describe("Agent stumm", () => {
  it("fertig/gescheitert still, Freigaben melden sich weiter; wieder einschalten wirkt für neue Läufe", () => {
    const { agents, inbox } = setup();
    const res = agents.createAgent({ name: "Researcher" });
    inbox.setAgentMuted(res.id, true);
    inbox.setAgentMuted(MAIN_AGENT_ID, true);
    expect(inbox.prefs().mutedAgents).toEqual([MAIN_AGENT_ID, res.id].sort());
    const a = agents.assign({ agentID: res.id }, "Compare pricing");
    agents.updateRun(a.id, { status: "done", result: "ok" });
    const b = agents.assign({ agentID: MAIN_AGENT_ID }, "Clean up");
    agents.updateRun(b.id, { status: "failed", result: "no" });
    const c = agents.assign({ agentID: res.id }, "Send mails");
    agents.updateRun(c.id, { status: "needsYou", approval: { callID: "x", name: "send_mail", arguments: {} } });
    expect(inbox.sync().created.map((n) => n.data.kind)).toEqual(["needsYou"]);

    inbox.setAgentMuted(res.id, false);
    inbox.setAgentMuted(MAIN_AGENT_ID, false);
    expect(inbox.prefs().mutedAgents).toBeUndefined();
    const d = agents.assign({ agentID: res.id }, "Summarise");
    agents.updateRun(d.id, { status: "done", result: "ok" });
    expect(inbox.sync().created.map((n) => n.data.subject)).toContain("Summarise");
  });
});
