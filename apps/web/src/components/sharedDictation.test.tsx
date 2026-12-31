// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { RequestComposer, homeDraftKey } from "./RequestComposer.js";

const voice = vi.hoisted(() => ({ readyServer: vi.fn(), recordDictation: vi.fn() }));
vi.mock("./serverDictation.js", async original => ({
  ...await original<typeof import("./serverDictation.js")>(), ...voice,
}));

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  sessionStorage.clear();
});

function setup(strict = false) {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const first = store.createProject("Atlas", { createLead: true }), second = store.createProject("Atlas", { createLead: true });
  const client = {} as StoreClient, submit = vi.fn(), abort = vi.fn(), stop = vi.fn();
  const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn() }, configurable: true });
  vi.stubGlobal("MediaRecorder", class {});
  vi.stubGlobal("OfflineAudioContext", class {});
  voice.readyServer.mockResolvedValue({ local: false, url: "https://based.example", token: "fixture" });
  voice.recordDictation.mockReturnValue({ abort, stop });
  cleanup.push(() => {
    root.unmount(); host.remove();
    if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  const view = (id: string, project = "", disabled = false, workspace = client) => <RequestComposer key={id} client={workspace} inputID={id} disabled={disabled}
    snap={store.snapshot()} projectID={project} draftKey={homeDraftKey(project, undefined, false, true)}
    showDetails={false} onSubmit={text => submit(project, text)} />;
  const show = (...views: ReturnType<typeof view>[]) => flushSync(() => root.render(strict ? <StrictMode>{views}</StrictMode> : <>{views}</>));
  const field = (id: string) => host.querySelector<HTMLTextAreaElement>("#" + id)!;
  const click = (id: string, selector: string) => flushSync(() => field(id).closest(".composer")!.querySelector<HTMLButtonElement>(selector)!.click());
  const type = (id: string, text: string) => flushSync(() => {
    const input = field(id);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const start = async (id: string) => {
    click(id, '[data-testid="dictate"]');
    await vi.waitFor(() => expect(host.textContent).toContain("Start dictation"));
    click(id, ".dictation-status button");
    expect(voice.recordDictation).toHaveBeenCalledOnce();
  };
  const end = (id: string) => click(id, '[data-testid="dictate"]');
  const finish = (words: string) => flushSync(() => voice.recordDictation.mock.calls[0]![2].finish(words));
  const send = (id: string) => flushSync(() => { field(id).form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return { view, show, field, click, type, start, end, finish, send, first, second, submit, abort, stop, host, store };
}

it.each([false, true])("hands off Home, panel and full view with one insertion at the original selection (Strict Mode %s)", async strict => {
  const t = setup(strict);
  t.show(t.view("home"));
  t.type("home", "Call someone tomorrow.");
  t.field("home").setSelectionRange(5, 12);
  await t.start("home");
  t.end("home");
  expect(t.stop).toHaveBeenCalledOnce();
  t.show(t.view("panel"));
  t.show(t.view("full"));
  await Promise.resolve();
  t.finish("Léa");
  t.finish("Léa");
  expect(t.field("full").value).toBe("Call Léa tomorrow.");
  expect(t.abort).not.toHaveBeenCalled();
  expect(t.submit).not.toHaveBeenCalled();
  t.show(t.view("home"), t.view("panel"));
  expect(t.field("panel").value).toBe("Call Léa tomorrow.");
  t.send("home");
  expect(t.submit).toHaveBeenCalledExactlyOnceWith("", "Call Léa tomorrow.");
});

it("can stop during microphone startup and cancel before a late transcript reaches the draft", async () => {
  const t = setup();
  t.show(t.view("home"));
  t.type("home", "My draft");
  await t.start("home");
  t.end("home");
  expect(t.stop).toHaveBeenCalledOnce();
  flushSync(() => voice.recordDictation.mock.calls[0]![2].transcribing());
  t.click("home", ".dictation-status button");
  expect(t.abort).toHaveBeenCalledOnce();
  t.finish("late");
  expect(t.field("home").value).toBe("My draft");
  expect(t.submit).not.toHaveBeenCalled();
});

it("does not submit partially dictated text from another view", async () => {
  const t = setup();
  t.show(t.view("home"), t.view("panel"));
  t.type("home", "Bitte");
  await t.start("panel");
  t.end("panel");
  t.send("home");
  expect(t.submit).not.toHaveBeenCalled();
  t.finish("prüfen");
  expect(t.field("home").value).toBe("Bitte prüfen");
  expect(t.field("panel").value).toBe("Bitte prüfen");
});

it("never puts a late result in another project and leaves its own draft editable", async () => {
  const t = setup();
  t.show(t.view("home", t.first.id));
  t.type("home", "A");
  await t.start("home");
  t.end("home");
  t.show(t.view("home", t.second.id));
  t.type("home", "B");
  await Promise.resolve();
  t.finish("private words");
  expect(t.abort).toHaveBeenCalledOnce();
  expect(t.field("home").value).toBe("B");
  t.send("home");
  expect(t.submit).toHaveBeenCalledExactlyOnceWith(t.second.id, "B");
});

it("editing the shared draft cancels dictation even when the recorder belongs to another view", async () => {
  const t = setup();
  t.show(t.view("home"), t.view("panel"));
  await t.start("panel");
  t.type("home", "My edit");
  t.finish("stale");
  expect(t.field("panel").value).toBe("My edit");
  expect(t.abort).toHaveBeenCalledOnce();
});

it("hands over the recording controls only to an identical project and accepts a stop there", async () => {
  const t = setup();
  t.show(t.view("home", t.first.id));
  await t.start("home");
  flushSync(() => voice.recordDictation.mock.calls[0]![2].preview("Listening…"));
  t.show(t.view("full", t.first.id), t.view("other", t.second.id));
  expect(t.field("full").form!.querySelector('[aria-label="Finish dictation"]')).not.toBeNull();
  expect(t.field("other").form!.querySelector('[aria-label="Finish dictation"]')).toBeNull();
  t.end("full");
  t.finish("Guten Morgen");
  expect(t.stop).toHaveBeenCalledOnce();
  expect(t.field("full").value).toBe("Guten Morgen");
  expect(t.field("other").value).toBe("");
  expect(t.submit).not.toHaveBeenCalled();
});

it.each(["close", "read-only", "lead", "workspace", "escape", "pagehide", "login"])("rejects a late result after %s", async change => {
  const t = setup(), id = t.first.id;
  const login = vi.spyOn(syncConfig, "get").mockReturnValue({ url: "https://based.example", token: "fixture" });
  t.show(t.view("home", id), t.view("panel", id));
  await t.start("home");
  t.end("home");
  if (change === "close") t.show();
  if (change === "read-only") t.show(t.view("home", id, true), t.view("panel", id));
  if (change === "lead") {
    t.store.updateProject(id, { lead: t.second.data.lead! });
    t.show(t.view("home", id), t.view("panel", id));
  }
  if (change === "workspace") t.show(t.view("home", id, false, {} as StoreClient));
  if (change === "escape") flushSync(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  if (change === "pagehide") flushSync(() => { window.dispatchEvent(new Event("pagehide")); });
  if (change === "login") {
    login.mockReturnValue({ url: "https://based.example", token: "other" });
    flushSync(() => syncConfig.announce());
  }
  t.finish("late");
  expect(t.abort).toHaveBeenCalledOnce();
  for (const field of t.host.querySelectorAll("textarea")) expect(field.value).toBe("");
  expect(t.submit).not.toHaveBeenCalled();
  t.show(t.view("home", id));
  expect(t.field("home").value).toBe("");
});

it("does not copy a result back from a stale project snapshot into a replacement with a different lead", async () => {
  const t = setup(), id = t.first.id;
  const old = t.view("home", id);
  t.show(old, t.view("panel", id));
  await t.start("panel");
  t.end("panel");
  t.store.updateProject(id, { lead: t.second.data.lead! });
  t.show(old, t.view("panel", id));
  t.finish("late");
  expect(t.field("panel").value).toBe("");
  t.send("panel");
  expect(t.submit).not.toHaveBeenCalled();
});
