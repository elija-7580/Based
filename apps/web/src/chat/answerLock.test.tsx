// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_PAUSE_MS } from "../components/answering.js";
import type { History } from "../shell/router.js";
import { mountView } from "../test/dom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { MainConversation } from "./MainConversation.js";
import { ProjectChat } from "./ProjectChat.js";

const seen = vi.hoisted(() => ({ answer: vi.fn() }));
vi.mock("../tasks/runtime.js", () => {
  const ui = { ready: true, approvals: [], active: [] };
  return { tasksRuntime: () => ({ canConverse: () => true, getState: () => ui, subscribe: () => () => undefined, agents: {}, runner: { answer: seen.answer } }) };
});
vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { seen.answer.mockReset(); vi.unstubAllGlobals(); });

/** Ein Auftrag wartet auf die Abnahme; `arrive` bringt währenddessen ein neues Ergebnis. */
function fixture(inProject: boolean) {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const project = store.createProject("Website");
  const id = store.createTask("Website", inProject ? { projectID: project.id } : {}).id;
  const state = (resultKey: string, result: string) => {
    const snap = store.snapshot();
    return { ready: true, status: { state: "local" }, titles: new Map(), outline: { nodes: {}, sections: [], trash: [], favorites: [] },
      agents: { ...snap, tasks: snap.tasks.map((t) => ({ ...t, data: { ...t.data, state: "question", runID: "main", delegatedRunIDs: ["main"],
        question: { text: result, options: ["Mark complete", "File as note"], resultKey } } })) } } as unknown as ShellState;
  };
  let now = state("first", "First draft");
  const listeners = new Set<() => void>();
  const client = {
    objectRevision: 0, subscribeObjects: () => () => undefined, getState: () => now,
    subscribe: (tell: () => void) => { listeners.add(tell); return () => listeners.delete(tell); },
    request: async () => [], calls: async () => undefined, agents: async () => undefined,
  } as unknown as StoreClient;
  return { client, id, projectID: project.id, arrive: () => flushSync(() => { now = state("second", "Second draft"); for (const tell of listeners) tell(); }) };
}

it.each(["main", "project"] as const)("eine langsame Abnahme im Chat (%s) gibt den Auftrag nicht schon währenddessen wieder frei", async (kind) => {
  const { client, id, projectID, arrive } = fixture(kind === "project");
  let reject = (_: Error) => {};
  seen.answer.mockReturnValue(new Promise<void>((_, no) => { reject = no; }));
  const view = mountView(kind === "main"
    ? <MainConversation client={client} chats={[]} compact inputID="talk" autoFocus={false} onNavigate={() => undefined} onSetup={() => undefined} />
    : <ProjectChat client={client} projectID={projectID} history={{ navigate: () => undefined } as unknown as History} />);
  try {
    view.press("Mark complete");
    expect(seen.answer).toHaveBeenCalledExactlyOnceWith(id, "Mark complete", expect.objectContaining({ resultKey: "first" }));
    await new Promise((done) => setTimeout(done, ANSWER_PAUSE_MS + 100));
    arrive();
    reject(new Error("The result changed."));
    await vi.waitFor(() => expect(view.host.textContent).toContain("The result changed."));
    expect(view.host.textContent).toContain("Second draft");
    view.press("Mark complete");
    expect(seen.answer).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(view.maybeButton("Mark complete")?.disabled).toBe(false), 3_000);
  } finally { view.close(); }
});
