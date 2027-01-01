// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { mailSourceID, mailTaskSet } from "@based/brain/mail";
import { objectLink } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onOpenLinks } from "../shell/openLinks.js";
import type { StoreClient } from "../worker/client.js";
import { Connected } from "./Connected.js";

let host: HTMLElement, root: Root;
const source = mailSourceID("inbox", "thread");
const linked = { type: "task", linked: true, id: "proposal", title: "Check quote", label: "linked" };
const task = vi.fn(), agents = vi.fn(), connected = vi.fn();
const snapshot = { titles: new Map() };
const client = { subscribe: () => () => undefined, getState: () => snapshot, agents, connected } as unknown as StoreClient;
const render = (request: number) => flushSync(() => root.render(<Connected client={client} id={source} quiet
  ask={{ link: 0, task: request }} via={{ task, taskTitle: "Check quote", link: vi.fn() }} />));
const form = () => host.querySelector<HTMLElement>("[role=form]")!;
const button = (label: string) => [...form().querySelectorAll("button")].find(b => b.textContent?.trim().startsWith(label));
const click = (label: string) => flushSync(() => button(label)!.click());
const ask = async () => {
  render(0);
  render(1);
  await vi.waitFor(() => expect(form()).toBeTruthy());
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  vi.unstubAllGlobals();
});

it("opens the completed task by its row ID without creating anything", async () => {
  connected.mockResolvedValue([linked]);
  agents.mockResolvedValue({ done: true, title: "Updated quote" });
  await ask();
  await vi.waitFor(() => expect(form().textContent).toContain("Updated quoteDone"));
  expect(agents).toHaveBeenCalledWith({ op: "taskState", rowID: linked.id });
  expect(form().querySelector("input")).toBeNull();
  const open = vi.fn(), stop = onOpenLinks(open);
  try {
    click("Updated quote");
    expect(open).toHaveBeenCalledWith(objectLink({ type: "task", id: linked.id }));
    expect(task).not.toHaveBeenCalled();
  } finally { stop(); }
});

it("requires a fresh choice if a linked task arrives while writing and allows an intentional second task", async () => {
  connected.mockResolvedValue([{ ...linked, id: "mention", linked: false }, { ...linked, type: "page", id: "page" }]);
  agents.mockResolvedValue({ done: false, title: "Check quote" });
  task.mockResolvedValue("next");
  await ask();
  expect(form().querySelector("input")?.value).toBe("Check quote");
  connected.mockResolvedValue([linked]);
  flushSync(() => window.dispatchEvent(new Event("based:relations-changed")));
  await vi.waitFor(() => expect(form().textContent).toContain("Check quoteOpen"));
  flushSync(() => form().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })));
  expect(task).not.toHaveBeenCalled();
  click("Create another task");
  const create = button("Create")!;
  flushSync(() => { create.click(); create.click(); });
  await vi.waitFor(() => expect(form().textContent).toContain("Task linked"));
  expect(task).toHaveBeenCalledExactlyOnceWith("Check quote", mailTaskSet(source, [linked.id]), {});
});

it("does not mistake a failed status lookup for a missing task", async () => {
  connected.mockResolvedValue([linked]);
  agents.mockRejectedValue(new Error("offline"));
  await ask();
  await vi.waitFor(() => expect(form().textContent).toContain("Check quoteStatus unavailable"));
  expect(form().querySelector("input")).toBeNull();
  expect(task).not.toHaveBeenCalled();
});

it("displays a conflict without automatically retrying or claiming the task was created", async () => {
  connected.mockResolvedValue([]);
  task.mockRejectedValue(new Error("The linked tasks changed."));
  await ask();
  click("Create");
  await vi.waitFor(() => expect(form().textContent).toContain("The linked tasks changed."));
  expect(task).toHaveBeenCalledExactlyOnceWith("Check quote", mailTaskSet(source, []), {});
  expect(form().querySelector("input")?.value).toBe("Check quote");
  expect(button("Open task")).toBeUndefined();
});
