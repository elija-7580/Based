// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// @vitest-environment jsdom
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentStore } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RequestComposer } from "./RequestComposer.js";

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
