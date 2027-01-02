// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { AgentStore } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { projectEntries } from "../chat/projectEntries.js";
import type { StoreClient } from "../worker/client.js";
import { Composer, type ComposerProps } from "./Composer.js";
import { PictureDraft } from "./PictureDraft.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  document.querySelectorAll("[role=menu]").forEach((menu) => menu.remove());
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function mount(props: Partial<ComposerProps> = {}) {
  const host = document.body.appendChild(document.createElement("main")), root = createRoot(host);
  cleanup.push(() => { root.unmount(); host.remove(); });
  flushSync(() => root.render(<Composer draftKey="add-test" client={{} as StoreClient} pictures={new PictureDraft()} showDetails={false}
    onSubmit={vi.fn()} {...props} />));
  return {
    host,
    add: () => host.querySelector<HTMLButtonElement>('[aria-label="Add"]'),
    open: () => flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Add"]')!.click()),
  };
}
const entries = () => [...document.querySelectorAll<HTMLElement>("[role=menu] [role=menuitem]")];
const choose = (name: string) => flushSync(() => entries().find((e) => e.textContent!.includes(name))!.click());

it("keeps the single buttons where no menu is given", () => {
  const t = mount();
  expect(t.add()).toBeNull();
  expect(t.host.querySelector(".composer-wide")).toBeNull();
  expect(t.host.querySelector('.composer-bar [aria-label="Attach"]')).toBeTruthy();
});

it("lists everything that goes into the message, with the caller's own entries last", () => {
  const schedule = vi.fn();
  const t = mount({ addMenu: () => [{ label: "Schedule…", icon: "calendar", run: schedule }] });
  t.open();
  expect(document.querySelector("[role=menu]")!.getAttribute("aria-label")).toBe("Add");
  expect(t.add()!.getAttribute("aria-expanded")).toBe("true");
  expect(entries().map((e) => e.textContent)).toEqual(["Mention…", "Attach files…", "Schedule…"]);
  choose("Schedule…");
  expect(schedule).toHaveBeenCalledOnce();
  expect(t.add()!.getAttribute("aria-expanded")).toBe("false");
});

it("opens the one file chooser of the field", () => {
  const t = mount({ addMenu: () => [] });
  const input = t.host.querySelector<HTMLInputElement>('.composer-bar input[type="file"]')!;
  const click = vi.spyOn(input, "click").mockImplementation(() => {});
  t.open();
  choose("Attach files…");
  expect(click).toHaveBeenCalledOnce();
});

it("does not attach while the recipient is still unknown", () => {
  const t = mount({ addMenu: () => [], recipientPending: true });
  const click = vi.spyOn(t.host.querySelector<HTMLInputElement>('.composer-bar input[type="file"]')!, "click").mockImplementation(() => {});
  t.open();
  const attach = entries().find((e) => e.textContent!.includes("Attach files…"))!;
  expect(attach.getAttribute("aria-disabled")).toBe("true");
  flushSync(() => attach.click());
  expect(click).not.toHaveBeenCalled();
});

it("offers active projects only, in a second menu", () => {
  const store = new AgentStore(new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() }));
  const choice = vi.fn();
  expect(projectEntries(undefined, choice, document.body)).toEqual([]);
  expect(projectEntries(store.snapshot(), choice, document.body)).toEqual([]);
  const atlas = store.createProject("Atlas");
  const [project] = projectEntries(store.snapshot(), choice, document.body);
  if (!project || !("run" in project)) throw new Error("No project entry");
  expect(project.label).toBe("Project…");
  flushSync(() => project.run());
  choose("Atlas");
  expect(choice).toHaveBeenCalledWith(atlas.id);
});
