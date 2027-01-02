// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it } from "vitest";
import { requestContext } from "./requestContext.js";

const setup = () => new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));

it("uses each project's own lead and access, including two projects with the same name", () => {
  const store = setup();
  store.saveMain(d => { d.model = "local/main"; d.permissions.mode = "ask"; });
  const a = store.createProject("Portfolio"), b = store.createProject("Portfolio");
  const lead = store.createAgent({ name: "Editor", model: "local/editor" });
  store.updateProject(a.id, { lead: { agentID: lead.id }, permissions: "mode plan" });
  const snap = store.snapshot();
  expect(requestContext(snap, a.id)?.label).toBe("Editor · local/editor · Plan first");
  expect(requestContext(snap, b.id)?.label).toBe("Main agent · Ask every time");
  expect(requestContext(snap, "")?.label).toBe("Main agent · Ask every time");
  // Am Feld steht nur, was vom Üblichen abweicht (`note`): ein anderes Recht nie verschwiegen, das übliche nie ausgeschrieben.
  expect(requestContext(snap, a.id)).toMatchObject({ unusual: "Plan first", note: "Editor · Plan first" });
  expect(requestContext(snap, b.id)).toMatchObject({ unusual: "Ask every time", note: "Ask every time" });
  expect(requestContext(setup().snapshot(), "")).toMatchObject({ unusual: "", note: "" });
  expect(requestContext({ ...snap, agents: [] }, a.id)).toBeUndefined();
  expect(requestContext(snap, "missing")).toBeUndefined();
});

it("uses the same permission layers as the runner and refuses a changed team", () => {
  const store = setup();
  const p = store.createProject("Site", { createLead: true });
  const leaderID = p.data.lead!.agentID;
  const member = store.createAgent({ name: "Review" });
  const team = store.createSquad({ name: "Studio", leaderID, memberIDs: [member.id] });
  store.updateProject(p.id, { lead: { agentID: leaderID, squadID: team.id } });
  const snap = store.snapshot();
  snap.agents!.find(a => a.id === leaderID)!.data.permissions.rules = "mode plan";
  expect(requestContext(snap, p.id)?.label).toBe("Studio · Site · Default model · Plan first");
  snap.squads![0]!.data.leaderID = member.id;
  expect(requestContext(snap, p.id)).toBeUndefined();
  store.updateProject(p.id, { status: "paused" });
  expect(requestContext(store.snapshot(), p.id)).toBeUndefined();
});
