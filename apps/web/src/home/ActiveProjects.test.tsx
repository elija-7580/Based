// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { AgentSnapshot } from "@based/brain";
import type { HomeItem, HomeList } from "@based/brain/home";
import { expect, it, vi } from "vitest";
import { projectHomeHidden, projectHomePins } from "../shell/storage.js";
import { mount } from "../shell/testDom.js";
import { ActiveProjects } from "./ActiveProjects.js";
import type { ProjectsWork } from "./mapSteps.js";

const snap: AgentSnapshot = {
  tasks: [], schedules: [], runs: [], spentEUR: 0,
  main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  projects: ["a", "b", "c", "d", "paused", "done"].map(id => ({
    id, name: "Same name", createdAt: 0, updatedAt: 0,
    data: { v: 1, status: id === "done" ? "done" : id === "paused" ? "paused" : "active", createdAt: 0 },
  })),
};
const item = (projectID: string, title: string, kind: "running" | "question" | "finished" = "running"): HomeItem =>
  ({ projectID, key: projectID + kind, kind, group: kind === "question" ? "needs" : kind, title, atMs: 1, canDone: false });
const list = (...items: HomeItem[]): HomeList => ({ items, waiting: 0, groups: [] });
const work: ProjectsWork = {
  a: { open: [{ id: "t", title: "Check release", phase: "open", assignees: [], runIDs: [], updatedAtMs: 1 }], doneIDs: ["closed"] },
};

it("omits inactive, unassigned, unknown and completed-only work, even with a late update", () => {
  const view = mount(<ActiveProjects snap={snap} list={list(item("done", "stale"), item("paused", "late"), item("", "orphan"),
    item("missing", "unknown"), item("a", "result", "finished"))} onNavigate={vi.fn()} />);
  try {
    expect(view.host.innerHTML).toBe("");
  } finally { view.unmount(); }
});

it("shows three actionable projects in priority order, strips formatting and uses IDs even for identical names", () => {
  const go = vi.fn(), ask = vi.fn();
  const view = mount(<ActiveProjects snap={snap} list={list(item("a", "Compile"), item("b", "Build"),
    item("b", "**Review**", "question"), item("c", "**Test**"), item("d", "Package"))} onNavigate={go} onAsk={ask} work={work} />);
  try {
    const rows = view.host.querySelectorAll<HTMLButtonElement>("li .backlink");
    expect(rows.length).toBe(3);
    // The decision itself stands above, under "Needs you"; here only its state.
    expect(rows[0]!.textContent).toContain("Needs you");
    expect(rows[0]!.textContent).not.toContain("Review");
    expect(rows[2]!.textContent).toContain("Test");
    expect(rows[2]!.textContent).not.toContain("**");
    expect(rows[0]!.textContent).not.toContain("done");
    expect(rows[1]!.textContent).toContain("1 of 2 done");
    expect(rows[1]!.querySelector("[data-part]")?.getAttribute("data-part")).toBe("0.50");
    rows[0]!.click();
    expect(go).toHaveBeenLastCalledWith({ name: "project", id: "b" });
    // Opening and choosing for the message field are separate (#705).
    view.host.querySelector<HTMLButtonElement>("li .backlink-action button")!.click();
    expect(ask).toHaveBeenCalledExactlyOnceWith("b");
    expect(go).toHaveBeenCalledOnce();
    view.press("View all projects");
    expect(go).toHaveBeenLastCalledWith({ name: "team", tab: "projects" });
  } finally { view.unmount(); }
});

it("shows an open tracker task without an agent, then removes the section when it closes", () => {
  const go = vi.fn();
  const view = mount(<ActiveProjects snap={snap} list={list()} work={work} onNavigate={go} />);
  try {
    expect(view.text()).toContain("Next · Check release");
    expect(view.text()).not.toContain("View all");
    view.render(<ActiveProjects snap={snap} list={list()} work={{ a: { open: [], doneIDs: ["closed", "t"] } }} onNavigate={go} />);
    expect(view.host.innerHTML).toBe("");
  } finally { view.unmount(); }
});

it("respects Home pins and hides by project ID without altering project data", () => {
  projectHomeHidden.set(["a"]);
  projectHomePins.set(["b"]);
  const view = mount(<ActiveProjects snap={snap} list={list()} work={work} onNavigate={vi.fn()} />);
  try {
    expect(view.text()).toContain("Pinned");
    expect(view.text()).not.toContain("Check release");
    expect(work.a?.open).toHaveLength(1);
  } finally { view.unmount(); projectHomeHidden.set([]); projectHomePins.set([]); }
});

it("shows milestone progress without a task and separates a neglected goal from a colleague’s backlog", () => {
  const recent = { projectID: "b", name: "Same name", goal: "Publish", next: "Review", lastMs: +new Date(2026, 11, 31), neglected: false };
  const go = vi.fn();
  const view = mount(<ActiveProjects snap={snap} list={list()} work={work} onNavigate={go}
    priorities={[{ ...recent, progress: "Completed · Proofs" }, { ...recent, projectID: "a", lastMs: +new Date(2026, 10, 4), neglected: true }]} />);
  try {
    expect(view.text()).toContain("Update · Completed · Proofs");
    expect(view.text()).toContain("Last active Nov 4, 2026");
    expect(view.text()).not.toContain("Check release");
    [...view.host.querySelectorAll("button")].find(b => b.textContent?.includes("Proofs"))!.click();
    expect(go).toHaveBeenCalledExactlyOnceWith({ name: "project", id: "b" });
  } finally { view.unmount(); }
});
