// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore, foldTranscript } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import type { StoreClient } from "../worker/client.js";
import { mount } from "../shell/testDom.js";
import { AnswerHooksContext, ChatMessages } from "./ChatMessages.js";
import { ArtifactText, ArtifactWorkspace, useShelf } from "./ArtifactWorkspace.js";
import { RequestEntry } from "./RequestEntry.js";
import { projectThread } from "./projectThread.js";
import { formReply, reviewQuestion } from "./formReply.js";

const code = "Form | Plan\nSource | Tasks\ntext | Project";
const result = "```based_v1\n" + code + "\n```";
function fixture() {
  const workspace = new WorkspaceStore({ node: "example", persistence: new MemoryPersistence() });
  const store = new AgentStore(workspace), host = new AgentHost(workspace);
  const client = { agents: async (a: AgentAction) => host.handle(a) } as unknown as StoreClient;
  return { store, host, client };
}

it("sends the preview as one ordinary main message and never activates an interrupted turn", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const { store, host, client } = fixture();
  const id = store.say("Plan?").id;
  store.updateRun(id, { status: "done", result });
  const render = (failed = false) => {
    const { items } = foldTranscript([{ type: "userMessage", text: "Plan?" }, { type: "text", text: result },
      failed ? { type: "failed", message: "offline" } : { type: "result", text: result, isError: false }]);
    return <AnswerHooksContext.Provider value={{ useText: text => text, reply: formReply(client, store.run(id)!, store.runs()) }}>
      <ChatMessages items={items} running={false} approvals={[]} onAnswer={vi.fn()} onRetry={vi.fn()} empty={null} />
    </AnswerHooksContext.Provider>;
  };
  const ui = mount(render(true));
  try {
    expect(ui.host.querySelector(".answer-block")).toBeNull();
    ui.render(render());
    ui.type("Project", "North");
    const offline = vi.spyOn(client, "agents").mockRejectedValue(new Error("offline"));
    ui.press("Send reply");
    await vi.waitFor(() => expect(ui.text()).toContain("Couldn’t send"));
    offline.mockRestore();
    ui.render(null);
    ui.render(render());
    expect(ui.field("Project")?.value).toBe("North");
    const text = "Plan\nProject: North\n\n" + reviewQuestion;
    expect(ui.text()).toContain(text);
    expect(ui.text()).toContain("Reply to Main agent");
    ui.press("Send reply");
    await vi.waitFor(() => expect(ui.text()).toContain("Answered"));
    ui.render(null);
    ui.render(render());
    expect(ui.text()).toContain("Answered");
    expect(store.runs().filter(r => r.id !== id).map(r => r.data)).toMatchObject([
      { instructions: text, kind: "chat", conversation: "main", foreign: true },
    ]);
    expect(store.snapshot().tasks).toHaveLength(0);
  } finally { ui.unmount(); host.dispose(); vi.unstubAllGlobals(); }
});

it("resolves competing project replies against the original result, even after a lost receipt", async () => {
  const { store, host, client } = fixture();
  try {
    const p = store.createProject("Workshop", { createLead: true });
    const lead = p.data.lead!;
    const id = store.messageProject(p.id, "Plan?", lead).id;
    store.updateRun(id, { status: "done", result });
    const project = { ...lead, id: p.id, name: p.name };
    const lost = { agents: async (a: AgentAction) => {
      const value = await host.handle(a);
      if (a.op === "messageProject") throw Error("offline");
      return value;
    } } as unknown as StoreClient;
    const first = formReply(lost, store.run(id)!, store.runs(), project)(code);
    const second = formReply(client, store.run(id)!, store.runs(), project)(code.replaceAll("\n", "\r\n"));
    expect(first.key).toBe(second.key);
    const replies = await Promise.all([first.send("North"), second.send("South")]);
    expect(replies.filter(Boolean)).toHaveLength(1);
    expect(store.runs()).toHaveLength(2);
    expect(store.run(first.key)?.data).toMatchObject({ projectID: p.id, parentID: id, via: "project-reply", foreign: true });
    expect(formReply(client, store.run(id)!, store.runs(), project)(code).answered).toBe(true);
  } finally { host.dispose(); }
});

it("binds the project card to its own project and keeps answered forms locked after sync", async () => {
  const { store, host, client } = fixture();
  const project = store.createProject("Workshop", { createLead: true });
  const id = store.messageProject(project.id, "Plan?", project.data.lead!).id;
  store.updateRun(id, { status: "done", result });
  const runner = { confirm: vi.fn(), dismiss: vi.fn(), answer: vi.fn(), retry: vi.fn(), undo: vi.fn() };
  Object.assign(client, { getState: () => ({ agents: store.snapshot() }) });
  const draw = () => <RequestEntry entry={projectThread(store.snapshot(), project.id).find(e => e.runs[0]?.id === id)!}
    client={client} runner={runner} projectName={() => project.name} writable disabled={false} busy={false} act={vi.fn()} onNavigate={vi.fn()} />;
  const ui = mount(draw());
  try {
    await vi.waitFor(() => expect(ui.text()).toContain("Reply to Project · Workshop"));
    ui.type("Project", "North");
    ui.press("Send reply");
    await vi.waitFor(() => expect(ui.text()).toContain("Answered"));
    ui.render(null);
    ui.render(draw());
    expect(ui.text()).toContain("Answered");
    expect(store.runs().find(r => r.data.parentID === id)?.data.instructions).toBe("Plan\nProject: North");
    expect(runner.confirm).not.toHaveBeenCalled();
  } finally { ui.unmount(); host.dispose(); }
});

it("indexes a late comparison in the main artifact shelf and removes it when leaving", async () => {
  const { client, host } = fixture();
  const table = "```based_v1\nTable | Work\nSource | Tasks\nName | Days" + "\nNorth | 10".repeat(11) + "\n```";
  function Contents() {
    return <span>{useShelf()?.items.length} artifacts</span>;
  }
  const draw = (show: boolean) => <ArtifactWorkspace client={client} sources={[]} scope="main" markdown={text => text}>
    <Contents />
    {show && <ArtifactText text={table + "\n" + result} render={text => text} />}
  </ArtifactWorkspace>;
  const ui = mount(draw(true));
  try {
    await vi.waitFor(() => expect(ui.button("Show Work")).toBeTruthy());
    expect(ui.text()).toContain("1 artifacts");
    expect(ui.text()).toContain(result);
    ui.render(draw(false));
    await vi.waitFor(() => expect(ui.text()).toContain("0 artifacts"));
  } finally { ui.unmount(); host.dispose(); }
});

it("rejects a stale main form when the original question has been replaced", async () => {
  const { store, host, client } = fixture();
  try {
    const id = store.say("Plan?").id;
    store.updateRun(id, { status: "done", result });
    const target = formReply(client, store.run(id)!, store.runs())(code);
    store.updateRun(id, { status: "done", result: "No further questions." });
    expect(await target.send("Plan\nProject: North\n\n" + reviewQuestion)).toBe(false);
    expect(store.runs()).toHaveLength(1);
  } finally { host.dispose(); }
});

it("keeps the expanded request and its answer on the same card while a parallel run stops", () => {
  const { store, client, host } = fixture();
  const project = store.createProject("Workshop", { createLead: true });
  const task = store.createTask("Check agenda", { projectID: project.id });
  const other = store.messageProject(project.id, "Check venue", project.data.lead!);
  store.apply(task.id, { type: "understand" });
  const ask = { id: "ask", type: "ask" as const, question: "Which date?", options: ["Tuesday", "Friday"], reason: "", confidence: 1 };
  store.apply(task.id, { type: "planned", plan: { actions: [ask] }, decisions: { ask: "ask" }, next: "question",
    question: { actionID: ask.id, text: ask.question, options: ask.options } });
  const runner = { confirm: vi.fn(), dismiss: vi.fn(), answer: vi.fn(), retry: vi.fn(), undo: vi.fn() };
  Object.assign(client, { getState: () => ({ agents: store.snapshot() }) });
  const draw = () => projectThread(store.snapshot(), project.id).map(entry => <RequestEntry key={entry.key} entry={entry}
    client={client} runner={runner} projectName={() => project.name} writable disabled={false} busy={false} act={vi.fn()} onNavigate={vi.fn()} />);
  const ui = mount(draw());
  try {
    const card = ui.host.querySelector('[data-object="task:' + task.id + '"]');
    ui.press("Request history");
    expect(card?.querySelector("ol")?.textContent).toContain("Asked back");
    expect(ui.button("Tuesday")).toBeTruthy();
    store.apply(task.id, { type: "answer", option: "Tuesday", questionAt: store.snapshot().tasks.find(t => t.id === task.id)!.data.updatedAt });
    store.updateRun(other.id, { status: "cancelled", result: "Stopped" });
    ui.render(draw());
    expect(ui.host.querySelectorAll("article.thread-entry")).toHaveLength(2);
    expect(ui.host.querySelector('[data-object="task:' + task.id + '"]')).toBe(card);
    expect(card?.querySelector("ol")?.textContent).toContain("Answered: Tuesday");
    expect(ui.button("Tuesday")).toBeUndefined();
    expect(ui.host.querySelector('[data-status="cancelled"]')).toBeTruthy();
    expect(runner.confirm).not.toHaveBeenCalled();
  } finally { ui.unmount(); host.dispose(); }
});

it("keeps a single main reply when two senders submit different values before the screen refreshes", async () => {
  const { store, host, client } = fixture();
  try {
    const id = store.say("Plan?").id;
    store.updateRun(id, { status: "done", result });
    const first = formReply(client, store.run(id)!, store.runs())(code);
    const second = formReply(client, store.run(id)!, store.runs())(code);
    const text = (value: string) => "Plan\nProject: " + value + "\n\n" + reviewQuestion;
    const receipts = await Promise.all([first.send(text("North")), second.send(text("South"))]);
    expect(receipts.filter(Boolean)).toHaveLength(1);
    expect(store.runs()).toHaveLength(2);
    expect(store.run(first.key)?.data.instructions).toBe(text(receipts[0] ? "North" : "South"));
    expect(formReply(client, store.run(id)!, store.runs())(code).answered).toBe(true);
  } finally { host.dispose(); }
});
