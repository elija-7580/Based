// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createPage } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AgentBrain, emptyLearnState, LEARN_MAX_PER_HOUR, learnBudgetLeft, markStyle, parseLearnState,
  parseStyle, personalContext, relevantMemories, STYLE_REFRESH_MS, STYLE_TITLE, styleDue, learnHash, type MemoryKind, type MemoryRecord,
} from "../src/index.js";
import { memoryStore } from "./helpers.js";

const long = (s: string) => (s + " ").repeat(80);
const NOW = 10_000_000_000;

/** So hat das Lernen aus Seiten bis 28.12.2026 abgelegt; solche Zeilen gibt es in Workspaces weiter. */
const learned = (brain: AgentBrain, title: string, kind: MemoryKind, body: string, page: string) =>
  brain.saveMemory({ title, kind, body: `${body}\n\nLearned from: [Page](based://page/${page})` });

describe("state on this device", () => {
  it("stops at the hourly budget and recovers an hour later", () => {
    let s = emptyLearnState();
    for (let i = 0; i < LEARN_MAX_PER_HOUR; i++) s = markStyle(s, "x" + i, NOW);
    expect(learnBudgetLeft(s, NOW)).toBe(0);
    expect(learnBudgetLeft(s, NOW + 3_600_001)).toBe(LEARN_MAX_PER_HOUR);
  });

  it("keeps its state through storage, drops the old page list and ignores broken values", () => {
    const s = markStyle(emptyLearnState(), "samples", NOW);
    expect(parseLearnState(JSON.parse(JSON.stringify({ ...s, seeded: true, pages: { a: { hash: "h", at: 1 } } })))).toEqual(s);
    expect(parseLearnState("nope")).toEqual(emptyLearnState());
    expect(parseLearnState({ runs: ["x", 5] })).toEqual({ v: 1, runs: [5] });
  });
});

describe("writing style", () => {
  it("is read once there is enough text and refreshed weekly when the samples changed", () => {
    const samples = long("Ich schreibe kurz und direkt.").repeat(3);
    let s = emptyLearnState();
    expect(styleDue(s, "too short", NOW)).toBe(false);
    expect(styleDue(s, samples, NOW)).toBe(true);
    s = markStyle(s, samples, NOW);
    expect(styleDue(s, samples + " more", NOW + 1000)).toBe(false);
    expect(styleDue(s, samples, NOW + STYLE_REFRESH_MS)).toBe(false);
    expect(styleDue(s, samples + " more", NOW + STYLE_REFRESH_MS)).toBe(true);
    expect(learnHash(samples)).not.toBe(learnHash(samples + " more"));
  });

  it("keeps only the bullets of the answer", () => {
    expect(parseStyle("Here is the style:\n- Short sentences.\n* German, informal\n\nHope this helps!")).toBe("- Short sentences.\n- German, informal");
    expect(parseStyle("- a\n".repeat(9)).split("\n")).toHaveLength(6);
    expect(parseStyle("No bullets at all.")).toBe("");
  });

  it("lives in one memory whose body is replaced", () => {
    const brain = new AgentBrain(memoryStore());
    const id = brain.setStyle("- Short sentences.");
    expect(brain.setStyle("- Long sentences.")).toBe(id);
    const m = brain.memories().filter((x) => x.title === STYLE_TITLE);
    expect(m).toHaveLength(1);
    expect(m[0]!.body).toBe("- Long sentences.");
    expect(m[0]!.kind).toBe("Preference");
  });
});

describe("what was learned from pages earlier", () => {
  it("can be forgotten as a whole – what the user saved stays", () => {
    const store = memoryStore();
    const brain = new AgentBrain(store);
    const page = createPage(store, { title: "Ideas" });
    const own = brain.saveMemory({ title: "Role", kind: "Profile", body: "Founder." });
    learned(brain, "Project Based", "Work", "Building a notes app.", page);
    brain.remember({ fact: "Health: Sees a doctor monthly.", kind: "Profile", review: true, detail: `Learned from: [Ideas](based://page/${page})` });
    brain.setStyle("- Short.");
    expect(brain.learnedMemories()).toHaveLength(3);
    expect(brain.forgetLearned()).toBe(3);
    expect(brain.memories().map((m) => m.id)).toEqual([own]);
    expect(brain.forgetLearned()).toBe(0);
  });
});

describe("forgetting what was learned (BSD-667)", () => {
  it("keeps the user's own memory and removes only what learning added to it", () => {
    const store = memoryStore();
    const brain = new AgentBrain(store);
    const page = createPage(store, { title: "Ideas" });
    const other = createPage(store, { title: "Journal" });
    const own = brain.saveMemory({ title: "Project Based", kind: "Work", body: "My own note about Based.\n\nSecond own paragraph." });
    expect(learned(brain, "Project Based", "Work", "Building a notes app.", page)).toBe(own);
    learned(brain, "Project Based", "Work", "Wants to replace Notion.", other);
    const routine = learned(brain, "Morning routine", "Preference", "Runs at six.", page);
    expect(brain.learnedMemories().map((m) => m.id).sort()).toEqual([own, routine].sort());

    expect(brain.forgetLearned()).toBe(2);
    const left = brain.memories();
    expect(left.map((m) => m.id)).toEqual([own]);
    expect(left[0]!.body).toContain("My own note about Based.");
    expect(left[0]!.body).toContain("Second own paragraph.");
    expect(left[0]!.body).not.toContain("Building a notes app.");
    expect(left[0]!.body).not.toContain("Wants to replace Notion.");
    expect(left[0]!.body).not.toContain("Learned from");
    expect(brain.learnedMemories()).toHaveLength(0);
    expect(brain.forgetLearned()).toBe(0);
  });
});

describe("personal context for writing", () => {
  const mem = (title: string, kind: MemoryRecord["kind"], body: string): MemoryRecord => ({ id: title, title, kind, body });
  const memories = [
    mem(STYLE_TITLE, "Preference", "- Short, direct sentences.\n- German."),
    mem("Project Based", "Work", "A notes app that should replace Notion.\n\nLearned from: [Ideas](based://page/p1)"),
    mem("Anna", "People", "Designs the website."),
    mem("Role", "Profile", "Solo founder."),
  ];

  it("is empty when nothing is known", () => {
    expect(personalContext({ about: "## Role\n\n## Current work\n", memories: [], query: "write a mail" })).toBe("");
  });

  it("carries the voice, the profile and what matches the request – without link lines", () => {
    const c = personalContext({ about: "## Role\nFounder of Based", memories, query: "Write a short update about Based for the website" });
    expect(c).toContain("How the user writes");
    expect(c).toContain("- Short, direct sentences.");
    expect(c).toContain("Founder of Based");
    expect(c).toContain("- Project Based: A notes app that should replace Notion.");
    expect(c).toContain("- Anna: Designs the website.");
    expect(c).toContain("- Role: Solo founder.");
    expect(c).not.toContain("Learned from:");
    expect(c.length).toBeLessThanOrEqual(2400);
  });

  it("ranks by shared words and returns nothing for an unrelated request", () => {
    expect(relevantMemories(memories, "Based").map((m) => m.title)).toEqual(["Project Based"]);
    expect(relevantMemories(memories, "the and of")).toEqual([]);
  });
});
