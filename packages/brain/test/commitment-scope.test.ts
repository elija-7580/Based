// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, pv, setValue, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs } from "../src/agents/records.js";
import { AgentStore } from "../src/agents/store.js";
import { createContact } from "../src/crm/customers.js";
import { linkProjectOption } from "../src/domain/projects.js";
import type { BriefingSource } from "../src/home/sourceState.js";
import { readAgreement } from "../src/memory/commitmentRecord.js";
import { changeCommitment, commitmentLines, commitmentStates } from "../src/memory/commitments.js";
import { dailyOverview } from "../src/tools/dailyOverview.js";
import { commitmentWorkspace, HOUR, WEDNESDAY } from "./commitment-fixture.js";

type Workspace = ReturnType<typeof commitmentWorkspace>;
const conflictOf = (t: Workspace, sources: BriefingSource[], taskRowID: string, nowMs = WEDNESDAY) =>
  commitmentStates(t.store, sources, nowMs).find(s => s.taskRowID === taskRowID)?.conflict;
const resolve = (t: Workspace, sources: BriefingSource[], taskRowID: string, choice: "accept" | "keep" | "separate" | "later", nowMs = WEDNESDAY) =>
  changeCommitment(t.store, sources, nowMs, { op: "resolve", taskRowID, choice, key: conflictOf(t, sources, taskRowID, nowMs)!.key });

describe("a message which could belong to several tasks", () => {
  function setup() {
    const t = commitmentWorkspace();
    const ids = [t.task("Send proposal"), t.task("Send proposal")].sort();
    const sources = [t.channel("chat", [t.message("m", "How about Monday?", { candidates: { taskRowID: ids } })])];
    return { t, first: ids[0]!, second: ids[1]!, sources };
  }

  it("raises one question, marks the date as unconfirmed and changes only the confirmed task", () => {
    const { t, first, second, sources } = setup();
    const states = commitmentStates(t.store, sources, WEDNESDAY);
    expect(states.map(s => s.taskRowID)).toEqual([first]);
    expect(states[0]!.conflict).toMatchObject({ unclear: true });
    expect(states[0]!.conflict!.question.match(/\?/g)).toHaveLength(1);
    expect(commitmentLines(states).join("\n")).toContain("Mark this date as unconfirmed in every answer");
    expect([t.dueDay(first), t.dueDay(second)]).toEqual(["2027-01-01", "2027-01-01"]);

    resolve(t, sources, first, "accept");
    expect([t.dueDay(first), t.dueDay(second)]).toEqual(["2027-01-04", "2027-01-01"]);
    expect(commitmentStates(t.store, sources, WEDNESDAY)).toEqual([]);
  });

  it("asks about the other task once the first one keeps its date", () => {
    const { t, first, second, sources } = setup();
    resolve(t, sources, first, "keep");
    expect(commitmentStates(t.store, sources, WEDNESDAY).map(s => s.taskRowID)).toEqual([second]);
  });

  it("names the ambiguity in the briefing too", () => {
    const { t, sources } = setup();
    expect(dailyOverview(t.store, WEDNESDAY, { sources })).toContain("could also belong to another person, project or task");
  });
});

describe("two projects with the same name", () => {
  function setup() {
    const t = commitmentWorkspace();
    const agents = new AgentStore(t.store, () => WEDNESDAY);
    const task = () => {
      const projectID = agents.createProject("Relaunch").id, taskRowID = t.task("Deliver the draft");
      const db = t.store.databases.get(t.dbID)!;
      const column = db.properties.find(p => p.type === "select" && /^project$/i.test(p.name))!;
      const optionID = "option-" + projectID;
      // Two options with the same name, as an import can create them.
      t.store.transact("Project option", tx => tx.put({ kind: "database", data: { ...db, properties: db.properties.map(p => p.id === column.id
        ? { ...p, options: [...(p.options ?? []), { id: optionID, name: "Relaunch", color: "default" }] } : p) } }), { undoable: false });
      linkProjectOption(t.store, projectID, { databaseID: t.dbID, optionID });
      setValue(t.store, taskRowID, column.id, pv("select", optionID));
      return { projectID, taskRowID };
    };
    return { t, a: task(), b: task() };
  }

  it("changes the deadline only in the affected project", () => {
    const { t, a, b } = setup();
    const sources = [t.channel("chat", [t.message("m", "How about Monday?", a)])];
    expect(commitmentStates(t.store, sources, WEDNESDAY).map(s => s.taskRowID)).toEqual([a.taskRowID]);
    expect(conflictOf(t, sources, a.taskRowID)!.unclear).toBeUndefined();
    resolve(t, sources, a.taskRowID, "accept");
    expect([t.dueDay(a.taskRowID), t.dueDay(b.taskRowID)]).toEqual(["2027-01-04", "2027-01-01"]);
    expect(readAgreement(t.store, b.taskRowID)).toBeUndefined();
  });

  it("marks a message from the other project instead of treating it as settled", () => {
    const { t, a, b } = setup();
    const sources = [t.channel("chat", [t.message("m", "How about Monday?", { taskRowID: a.taskRowID, projectID: b.projectID })])];
    expect(conflictOf(t, sources, a.taskRowID)).toMatchObject({ unclear: true });
    expect(t.dueDay(a.taskRowID)).toBe("2027-01-01");
  });
});

describe("who and when", () => {
  it("shows both people with the same name and never merges statements of different people", () => {
    const t = commitmentWorkspace();
    const [anna, other] = [0, 1].map(() => createContact(t.store, { name: "Anna Berg", linkCompany: false }).id) as [string, string];
    const taskRowID = t.task("Send proposal");
    const unsure = [t.channel("chat", [t.message("m", "How about Monday?", { taskRowID, candidates: { contactID: [anna, other] } })])];
    const question = conflictOf(t, unsure, taskRowID)!;
    expect(question).toMatchObject({ unclear: true, people: { [anna]: "Anna Berg", [other]: "Anna Berg" } });

    const contradicting = [t.channel("chat", [
      t.message("a", "Friday is confirmed.", { taskRowID, contactID: anna }), t.message("b", "How about Monday?", { taskRowID, contactID: other }),
    ])];
    expect(conflictOf(t, contradicting, taskRowID)).toBeUndefined();
  });

  it.each([
    ["a forwarded subject", "WG: Delivery", "How about Monday?"],
    ["a quoted tail", "Delivery", "See below.\nOn Tue, Ann wrote:\n> How about Monday?"],
  ])("does not read %s as a new agreement", (_name, title, detail) => {
    const t = commitmentWorkspace(), taskRowID = t.task("Send proposal");
    expect(conflictOf(t, [t.channel("mail", [t.message("m", title, { taskRowID, detail })])], taskRowID)).toBeUndefined();
  });

  it("does not repeat a rejected date for a late synced old mail, only for a new message", () => {
    const t = commitmentWorkspace(), taskRowID = t.task("Send proposal");
    const items = [t.message("m", "How about Monday?", { taskRowID })], sources = [t.channel("chat", items)];
    resolve(t, sources, taskRowID, "keep");
    items.push(t.message("late", "Monday would suit me better.", { taskRowID, atMs: WEDNESDAY - 2 * HOUR }));
    expect(conflictOf(t, sources, taskRowID, WEDNESDAY + 2 * HOUR)).toBeUndefined();
    items.push(t.message("new", "How about Tuesday?", { taskRowID, atMs: WEDNESDAY + HOUR }));
    const next = conflictOf(t, sources, taskRowID, WEDNESDAY + 2 * HOUR)!;
    expect(next.previous).toMatchObject({ choice: "keep", before: "2027-01-01", after: "2027-01-01" });
    expect(next.evidence.map(i => i.id)).toEqual(["new"]);
  });

  it("needs an explicit day when the messages propose several dates", () => {
    const t = commitmentWorkspace(), taskRowID = t.task("Send proposal");
    const sources = [t.channel("chat", [
      t.message("a", "How about Monday?", { taskRowID }), t.message("b", "Or Tuesday?", { taskRowID, atMs: WEDNESDAY - HOUR / 2 }),
    ])];
    const q = conflictOf(t, sources, taskRowID)!;
    expect(q.proposals).toHaveLength(2);
    const accept = (day?: string) => changeCommitment(t.store, sources, WEDNESDAY,
      { op: "resolve", taskRowID, choice: "accept", key: q.key, ...(day ? { day } : {}) });
    expect(() => accept()).toThrow(/Choose one of the proposed dates: 2027-01-04, 2027-01-05/);
    expect(() => accept("2027-01-06")).toThrow(/Choose one of the proposed dates/);
    expect(t.dueDay(taskRowID)).toBe("2027-01-01");
    accept("2027-01-05");
    expect(t.dueDay(taskRowID)).toBe("2027-01-05");
    expect(conflictOf(t, sources, taskRowID)).toBeUndefined();
  });
});

describe("withdrawn sources and other devices", () => {
  it("drops the question and the evidence when a source is withdrawn and keeps no copy of it", () => {
    const t = commitmentWorkspace(), taskRowID = t.task("Send proposal");
    const secret = t.message("m", "How about Monday? The discount stays confidential.", { taskRowID });
    const sources = [t.channel("chat", [secret])], withdrawn = [t.channel("chat", [])];
    const key = conflictOf(t, sources, taskRowID)!.key;
    expect(commitmentLines(commitmentStates(t.store, sources, WEDNESDAY)).join()).not.toContain("discount");
    expect(commitmentStates(t.store, withdrawn, WEDNESDAY)).toEqual([]);
    expect(() => changeCommitment(t.store, withdrawn, WEDNESDAY, { op: "resolve", taskRowID, choice: "accept", key })).toThrow(/dates or sources changed/);
    expect(t.dueDay(taskRowID)).toBe("2027-01-01");

    resolve(t, sources, taskRowID, "keep");
    const saved = JSON.stringify(readAgreement(t.store, taskRowID));
    expect(saved).not.toContain("discount");
    expect(saved).not.toContain(secret.href);
  });

  it("carries the decision to a second device and lets it be undone there", () => {
    const t = commitmentWorkspace(), taskRowID = t.task("Send proposal"), later = WEDNESDAY + HOUR;
    const sources = [t.channel("chat", [t.message("m", "How about Monday?", { taskRowID })])];
    const { question } = conflictOf(t, sources, taskRowID)!;
    resolve(t, sources, taskRowID, "accept");
    const tablet = new WorkspaceStore({ node: "tablet", persistence: new MemoryPersistence(), now: () => fromMs(later) });
    tablet.applyRemote([...t.store.allRecords()]);
    expect(t.dueDay(taskRowID, tablet)).toBe("2027-01-04");
    expect(commitmentStates(tablet, sources, later)).toEqual([]);

    changeCommitment(tablet, sources, later, { op: "undo", taskRowID });
    t.store.applyRemote([...tablet.allRecords()]);
    for (const s of [tablet, t.store]) {
      expect(t.dueDay(taskRowID, s)).toBe("2027-01-01");
      expect(commitmentStates(s, sources, later)[0]!.conflict!.question).toBe(question);
      expect([...s.rootIDs("agentCommitment")]).toHaveLength(1);
    }
  });
});
