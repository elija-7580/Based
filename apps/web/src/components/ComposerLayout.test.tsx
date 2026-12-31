// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { ChatScope } from "../chat/ChatScope.js";
import type { History } from "../shell/router.js";
import { mountView } from "../test/dom.js";
import { Composer } from "./Composer.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([false, true])("shows a real project on both layouts and avoids an empty picker (phone %s)", phone => {
  vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener() {}, removeEventListener() {} }));
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const history = { navigate: vi.fn() } as unknown as History;
  const view = mountView(<ChatScope history={history} snap={undefined} />);
  try {
    expect(view.host.textContent).toBe("");
    view.render(<ChatScope history={history} snap={store.snapshot()} />);
    expect(view.host.textContent).toBe(phone ? "" : "General chat");
    expect(view.host.querySelector("button")).toBeNull();
    const project = store.createProject("Garden party");
    view.render(<ChatScope history={history} snap={store.snapshot()} projectID={project.id} />);
    expect(view.host.querySelector("button")?.textContent).toContain("Garden party");
    view.render(<ChatScope history={history} snap={store.snapshot()} projectID="missing" />);
    expect(view.host.querySelector("button")?.textContent).toContain("Unavailable");
    expect(history.navigate).not.toHaveBeenCalled();
  } finally { view.close(); }
});

it("reserves a wrapped toolbar even at unchanged input width and cancels pending measurements", () => {
  const tasks = new Map<number, FrameRequestCallback>();
  let token = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { tasks.set(++token, fn); return token; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => tasks.delete(id));
  let resized: (() => void) | undefined;
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe(target: Element) { if (target instanceof HTMLFormElement) resized = this.callback; }
    disconnect() {}
  });
  const view = mountView(<Composer onSubmit={() => false} showDetails={false} />);
  const input = view.host.querySelector("textarea")!, form = input.form!;
  const frame = () => {
    const queue = [...tasks.values()];
    tasks.clear();
    for (const fn of queue) fn(0);
  };
  try {
    let height = 220.25;
    vi.spyOn(form, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 300, height));
    vi.spyOn(input, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 280, 160));
    resized!();
    resized!();
    expect(form.style.getPropertyValue("--composer-rest")).toBe("");
    frame();
    expect(form.style.getPropertyValue("--composer-rest")).toBe("61px");
    height = 262;
    resized!();
    frame();
    expect(form.style.getPropertyValue("--composer-rest")).toBe("102px");
    expect(form.getBoundingClientRect).toHaveBeenCalledTimes(2);
    height = 210;
    resized!();
  } finally { view.close(); }
  frame();
  expect(form.style.getPropertyValue("--composer-rest")).toBe("102px");
});
