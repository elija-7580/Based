// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aiConfig } from "../chat/aiConfig.js";
import { MainConversation } from "../chat/MainConversation.js";
import { firstDays } from "../home/firstDays.js";
import { composerDraft } from "../shell/composerDraft.js";
import { mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Home } from "./Home.js";

const ui = vi.hoisted(() => ({ ready: true, approvals: [], active: [] }));
vi.mock("../tasks/runtime.js", () => {
  return { tasksRuntime: () => ({ canConverse: () => true, getState: () => ui, subscribe: () => () => undefined, agents: {} }) };
});
vi.mock("../home/HomeMailReview.js", () => ({ useHomeMail: () => ({ count: 0, action: null }) }));
vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));

let view: ReturnType<typeof mount>;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { view?.unmount(); ui.ready = true; firstDays.set(undefined); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup(inProject = false) {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  if (inProject) composerDraft("home-project").write(store.createProject("Atlas", { createLead: true }).id);
  const state = { ready: true, status: { state: "local" }, titles: new Map(), agents: store.snapshot(),
    outline: { workspaceName: "Sample", sections: [], nodes: {}, trash: [], favorites: [] } } as unknown as ShellState;
  const empty = async () => [];
  const client = {
    objectRevision: 0, subscribeObjects: () => () => undefined,
    getState: () => state, subscribe: () => () => undefined, request: empty, dueItems: empty, openTasks: empty,
    openTodos: async () => ({ items: [], total: 0 }), calls: async () => undefined,
    agents: async ({ op }: { op: string }) => op === "homePriorities" ? { due: [], open: [], projects: [] } : undefined,
  } as unknown as StoreClient;
  const noop = () => undefined;
  const home = <Home client={client} state={state} showDetails={false} onOpenPage={noop} onNavigate={noop} onNewPage={noop} />;
  view = mount(<>{home}</>);
  return (id?: string) => view.render(<>{id !== "full" && home}{id && <MainConversation key={id} client={client} chats={[]}
    compact inputID={id} autoFocus onNavigate={noop} onSetup={noop} />}</>);
}

const field = (id: string) => document.getElementById(id) as HTMLTextAreaElement;
function type(el: HTMLTextAreaElement, value: string) {
  flushSync(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("moves the same main draft and selection from Home to the panel, full chat and back", async () => {
  const show = setup();
  await settle();
  type(field("home-ask"), "Review the sample");
  field("home-ask").setSelectionRange(2, 6);
  show("panel");
  expect(view.host.querySelectorAll("textarea.composer-input")).toHaveLength(1);
  expect(field("panel").value).toBe("Review the sample");
  expect(document.activeElement).toBe(field("panel"));
  expect([field("panel").selectionStart, field("panel").selectionEnd]).toEqual([2, 6]);
  show("full");
  expect(field("full").value).toBe("Review the sample");
  expect([field("full").selectionStart, field("full").selectionEnd]).toEqual([2, 6]);
  type(field("full"), "Keep this change");
  show("panel");
  expect(field("panel").value).toBe("Keep this change");
  show();
  expect(field("home-ask").value).toBe("Keep this change");
  expect(document.activeElement).toBe(field("home-ask"));
});

it("keeps an explicit page reference and forwards Home's ask shortcut to the actual editor", async () => {
  const show = setup();
  await settle();
  type(field("home-ask"), "Review [Notes](based://page/sample)");
  show("panel");
  expect(field("panel").value).toBe("Review @Notes");
  expect(view.host.querySelectorAll("[data-testid=draft-pages]")).toHaveLength(1);
  field("panel").blur();
  flushSync(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "i", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(field("panel"));
  show("full");
  expect(view.button("Preview page 1: Notes")).toBeTruthy();
});

it("keeps a separately addressed Home project and the main agent editable without sharing their text", async () => {
  const show = setup(true);
  await settle();
  type(field("home-ask"), "Project only");
  show("panel");
  expect(field("panel").value).toBe("");
  type(field("panel"), "Main only");
  expect(field("home-ask").value).toBe("Project only");
  show();
  expect(field("home-ask").value).toBe("Project only");
});

const baseURL = "http://localhost:11434/v1", planned = () => firstDays.set({ startedAt: Date.now(), task: { id: "ROW-1", at: Date.now() } });

it("asks for a model in the first-days list only while the chat has none, whatever the tasks use", async () => {
  const config = aiConfig();
  config.setProvider("ollama", { baseURL, models: ["A", "B"] });
  config.setModel("ollama/A");
  config.setModel("ollama/B");
  config.setProvider("ollama", { baseURL, models: ["B"] });
  ui.ready = config.taskModel() !== undefined;
  expect(ui.ready).toBe(false);
  planned();
  setup();
  await settle();
  expect(view.button("Prepare it")).toBeTruthy();
  view.unmount();
  config.setProvider("ollama", { baseURL, models: [] });
  ui.ready = true;
  setup();
  await settle();
  expect(view.button("Prepare it")).toBeUndefined();
});

it("reads the stored keys when only the chat model needs one", async () => {
  const config = aiConfig(), unread = { ...config.getState(), loaded: false };
  vi.spyOn(config, "getState").mockReturnValue(unread);
  const load = vi.spyOn(config, "load").mockResolvedValue();
  planned();
  setup();
  await settle();
  expect(load).toHaveBeenCalled();
});
