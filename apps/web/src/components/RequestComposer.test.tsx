// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentStore } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RequestComposer, homeDraftKey, mainDraftKey } from "./RequestComposer.js";

const cleanup: (() => void)[] = [];
afterEach(() => { for (const close of cleanup.splice(0)) close(); sessionStorage.clear(); });

function setup() {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const first = store.createProject("Atlas", { createLead: true });
  const other = store.createProject("Atlas", { createLead: true });
  const host = document.createElement("main");
  document.body.append(host);
  const send = vi.fn();
  const root = createRoot(host);
  cleanup.push(() => { root.unmount(); host.remove(); });
  const render = (id = first.id, followID?: string) => flushSync(() => root.render(<RequestComposer
    draftKey="test" snap={store.snapshot()} projectID={id} followID={followID} showDetails={false} onSubmit={send} />));
  const type = (value: string) => flushSync(() => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => flushSync(() => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return { host, store, first, other, send, render, type, submit, close: () => flushSync(() => root.render(null)) };
}

it("keeps a draft when the lead changes and requires review even after reopening", () => {
  const t = setup();
  t.render();
  t.type("Review the budget");
  t.close();
  t.store.updateProject(t.first.id, { lead: null });
  t.render();
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  expect(t.host.querySelector("textarea")!.value).toBe("Review the budget");
  t.type("Review it tomorrow");
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  flushSync(() => t.host.querySelector<HTMLButtonElement>('[role="status"] button')!.click());
  expect(t.send).not.toHaveBeenCalled();
  t.submit();
  expect(t.send).toHaveBeenCalledExactlyOnceWith("Review it tomorrow");
});

it("distinguishes equal names and follow-ups, but preserves a rename or a return to the same project", () => {
  const t = setup();
  t.render();
  t.type("Draft");
  t.render(t.other.id);
  t.submit();
  t.render(t.first.id, "old-run");
  t.submit();
  expect(t.send).not.toHaveBeenCalled();
  t.store.updateProject(t.first.id, { name: "Updated" });
  t.render();
  t.submit();
  expect(t.send).toHaveBeenCalledExactlyOnceWith("Draft");
});

it("allows a new draft after explicitly clearing the previous one", () => {
  const t = setup();
  t.render();
  t.type("For the first project");
  t.render(t.other.id);
  t.type("");
  t.type("For the second project");
  t.submit();
  expect(t.send).toHaveBeenCalledExactlyOnceWith("For the second project");
});

it("keeps Home on the matching chat, separating older drafts, offline requests and specific follow-ups", () => {
  expect(homeDraftKey("", undefined, false, true)).toBe(mainDraftKey);
  expect(homeDraftKey("a", undefined, false, true)).toBe(JSON.stringify(["project-chat", "a"]));
  expect(homeDraftKey("a", undefined, false, true)).not.toBe(homeDraftKey("b", undefined, false, true));
  expect(homeDraftKey("a", "r", false, true)).not.toBe(homeDraftKey("a", "s", false, true));
  expect(homeDraftKey("", undefined, false, false)).toBe("home");
  expect(homeDraftKey("a", undefined, true, true)).toBe("home");
});

it("mirrors both open views of one conversation, clears on receipt and keeps edits across a late reply", async () => {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  cleanup.push(() => { root.unmount(); host.remove(); });
  const client = {} as import("../worker/client.js").StoreClient;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const send = vi.fn().mockImplementationOnce(() => true).mockReturnValueOnce(pending);
  const view = (id: string, key: string) => <RequestComposer key={id} client={client} inputID={id}
    snap={store.snapshot()} projectID="" draftKey={key} showDetails={false} onSubmit={send} />;
  flushSync(() => root.render(<>{view("home", homeDraftKey("", undefined, false, true))}{view("panel", mainDraftKey)}
    {view("other", "unrelated")}</>));
  const [a, b, other] = Array.from(host.querySelectorAll("textarea")) as [HTMLTextAreaElement, HTMLTextAreaElement, HTMLTextAreaElement];
  const type = (field: HTMLTextAreaElement, value: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = (field: HTMLTextAreaElement) => flushSync(() => {
    field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  type(a, "Home");
  expect(b.value).toBe("Home");
  expect(other.value).toBe("");
  submit(b);
  expect(send).toHaveBeenCalledExactlyOnceWith("Home");
  expect([a.value, b.value]).toEqual(["", ""]);
  type(b, "Again");
  submit(a);
  submit(b);
  expect(send).toHaveBeenCalledTimes(2);
  type(b, "Changed");
  type(a, "Again");
  // Open full chat after the edit, while the original request is still pending.
  flushSync(() => root.render(<>{view("home", mainDraftKey)}{view("panel", mainDraftKey)}
    {view("other", "unrelated")}{view("full", mainDraftKey)}</>));
  const full = host.querySelector<HTMLTextAreaElement>("#full")!;
  expect(full.value).toBe("Again");
  const sendButtons = [a, b, full].map(field => field.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!);
  expect(sendButtons.map(button => button.disabled)).toEqual([true, true, true]);
  finish();
  await pending;
  // Promise settlement does not guarantee that React has committed the receipt to all three views.
  await vi.waitFor(() => expect(sendButtons.map(button => button.disabled)).toEqual([false, false, false]));
  expect([a.value, b.value, other.value, full.value]).toEqual(["Again", "Again", "", "Again"]);
  submit(full);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith("Again");
  expect([a.value, b.value, full.value]).toEqual(["", "", ""]);
});

it("waits for the main recipient before offering dictation or file selection while keeping text editable", () => {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const host = document.body.appendChild(document.createElement("main"));
  const root = createRoot(host);
  cleanup.push(() => { root.unmount(); host.remove(); });
  const client = {} as import("../worker/client.js").StoreClient;
  const render = (ready: boolean) => flushSync(() => root.render(<RequestComposer client={client} projectID=""
    draftKey={mainDraftKey} snap={ready ? store.snapshot() : undefined} showDetails={false} onSubmit={vi.fn()} />));
  const controls = () => ["Attach", "Dictate"].map(label => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!;
    return button.disabled || button.getAttribute("aria-disabled") === "true";
  });
  render(false);
  expect(host.querySelector("textarea")!.disabled).toBe(false);
  expect(controls()).toEqual([true, true]);
  render(true);
  expect(controls()).toEqual([false, false]);
});
