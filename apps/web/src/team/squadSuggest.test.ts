// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID as MAIN, type AgentSnapshot } from "@based/brain";
import { expect, it } from "vitest";
import { templates } from "./agentBlueprint.js";
import { draftOf, mergeSuggestion, parseSquad, rolesFor, squadPrompt, suggestAgents, suggestSquads, teamInput, type SquadDraft } from "./squadSuggest.js";

const agent = (id: string, name: string, role?: string) => ({ id, name, data: { v: 1, kind: "agent", instructions: "secret", permissions: { mode: "askEdits", rules: "" }, ...(role ? { role } : {}) } });
const snap = (o: { agents?: unknown[]; squads?: unknown[]; projects?: unknown[] }) => ({ agents: [], squads: [], projects: [], ...o }) as unknown as AgentSnapshot;
const empty: SquadDraft = { name: "", how: "", seats: { leaderID: MAIN, memberIDs: [] }, fresh: {} };

it("findet Rollen aus Name und Beschreibung, auf Deutsch und Englisch", () => {
  expect(rolesFor("Publit Development Developing Publit autonomously")).toEqual(expect.arrayContaining(["developer", "issues", "reviewer", "coordinator"]));
  expect(rolesFor("Kalender und Mails beantworten")).toEqual(expect.arrayContaining(["inbox", "schedule"]));
  // „appointment“ ist keine App
  expect(rolesFor("appointment")).toEqual(["schedule"]);
  expect(rolesFor("")).toEqual(["coordinator", "research", "writer"]);
});
it("schlägt nur vor, wer noch fehlt, und nimmt vorhandene Agenten statt sie doppelt anzulegen", () => {
  const list = suggestAgents(snap({ agents: [agent("d", "developer", "codes")] }), "develop the app", ["Reviewer"]);
  expect(list.map((s) => s.draft.name)).not.toContain("Reviewer");
  expect(list.find((s) => s.id === "d")).toMatchObject({ key: "d", draft: { name: "developer", role: "codes" } });
});
it("Projekte ohne Squad kommen zuerst, abgedeckte fehlen", () => {
  const project = (id: string, name: string, goal?: string, status = "active") => ({ id, name, data: { status, goal } });
  const s = suggestSquads(snap({ squads: [{ id: "q", name: "Publit Development", data: {} }], projects: [project("1", "Publit"), project("2", "Newsletter", "Write a weekly newsletter"), project("3", "Old", "", "done")] }));
  expect(s.map((x) => x.name)).toEqual(["Newsletter", "Product development", "Mail and calendar"]);
  expect(s[0]!.how).toBe("Write a weekly newsletter");
  expect(teamInput(draftOf(s[1]!)).newAgents!.map((a) => a.input.name)).toEqual(["Project coordinator", "Issue triage", "Developer", "Reviewer"]);
});
it("liest die Antwort des Modells: vorhandene nach Name, Leitung zuerst, Unvollständiges fällt weg", () => {
  const w = templates.writer!;
  const answer = "```json\n" + JSON.stringify({ name: "Blog", how: "Weekly.", lead: "Ada", budget: 9, agents: [{ ...w, permissions: "free" }, { name: "ada" }, { name: "Half" }, { ...w, name: "x\u202ey" }] }) + "\n```";
  const s = parseSquad(answer, snap({ agents: [agent("a", "Ada", "edits")] }));
  expect(s.agents).toEqual([{ key: "a", id: "a", draft: { name: "Ada", role: "edits", instructions: "" } }, { key: "ai:writer", draft: w }]);
  for (const bad of ["", "null", "[]", "{}", '{"agents":[]}', '{"agents":[null]}']) expect(() => parseSquad(bad, snap({}))).toThrow("usable squad");
});
it("Vorschlag in den Entwurf: leer bekommt die Leitung, Ausgefülltes bleibt", () => {
  const s = parseSquad(JSON.stringify({ name: "Blog", how: "Weekly.", lead: "Editor", agents: [{ name: "Editor", role: "r", instructions: "i" }, { name: "Ada" }] }), snap({ agents: [agent("a", "Ada")] }));
  const d = mergeSuggestion(empty, s, ["Ada"]);
  expect(d).toMatchObject({ name: "Blog", how: "Weekly.", seats: { leaderID: "ai:editor", memberIDs: ["a"] } });
  const again = mergeSuggestion({ ...d, name: "Mine" }, s, ["Ada"]);
  expect(again).toEqual({ ...d, name: "Mine" });
  expect(mergeSuggestion({ ...empty, seats: { leaderID: "z", memberIDs: [] } }, s, []).seats).toEqual({ leaderID: "z", memberIDs: ["ai:editor", "a"] });
});
it("an das Modell gehen Namen und Rollen, keine Anweisungen und nur genannte Projekte", () => {
  const p = JSON.parse(squadPrompt({ snap: snap({ agents: [agent("a", "Ada", "edits")], projects: [{ id: "1", name: "Publit", data: { goal: "Ship" } }, { id: "2", name: "Taxes", data: { goal: "private" } }] }), name: "Publit Development", how: "", current: [] }));
  expect(p.colleagues).toEqual([{ name: "Ada", role: "edits" }]);
  expect(p.projects).toEqual([{ name: "Publit", goal: "Ship" }]);
});
it("nur Agenten mit Platz werden angelegt", () => {
  expect(teamInput({ ...empty, name: "A", fresh: { x: templates.writer!, y: templates.research! }, seats: { leaderID: "x", memberIDs: ["m"] } }, "q"))
    .toEqual({ squads: [{ id: "q", patch: { name: "A", leaderID: "x", memberIDs: ["m"], instructions: "" } }], newAgents: [{ key: "x", input: templates.writer }] });
});
it("Projekte zählen nur als ganzes Wort: „App“ steckt nicht in „appointments“", () => {
  const projects = [{ id: "1", name: "App", data: { status: "active", goal: "private" } }, { id: "2", name: "Mac app", data: { status: "active", goal: "Ship" } }];
  const named = (how: string) => JSON.parse(squadPrompt({ snap: snap({ projects }), name: "", how, current: [] })).projects.map((p: { name: string }) => p.name);
  expect(named("Book appointments")).toEqual([]);
  expect(named("Release the Mac-App.")).toEqual(["App", "Mac app"]);
  expect(suggestSquads(snap({ projects, squads: [{ id: "q", name: "Appointments", data: {} }] })).map((s) => s.name)).toContain("App");
});
it("Unbrauchbare Einträge des Modells nehmen niemandem den Platz", () => {
  const s = parseSquad(JSON.stringify({ agents: [...Array.from({ length: 40 }, () => ({ name: "Half" })), { name: "Editor", role: "r", instructions: "i" }] }), snap({}));
  expect(s.agents.map((a) => a.draft.name)).toEqual(["Editor"]);
});
