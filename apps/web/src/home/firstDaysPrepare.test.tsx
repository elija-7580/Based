// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Prepare it“ stellt eine Frage im Chat (#624). An der Aufgabe selbst ändert die Checkliste dabei nichts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays } from "./firstDays.js";
import { FirstDays } from "./FirstDaysList.js";

const chat = vi.hoisted(() => ({ ready: true, asked: [] as string[] }));
vi.mock("../chat/load.js", async (load) => ({ ...await load<object>(),
  loadChatRuntime: async () => ({ askBased: (text: string) => { if (chat.ready) chat.asked.push(text); return chat.ready; } }) }));

const navigate = vi.fn(), openPage = vi.fn(), agents = vi.fn();
const client = { agents } as unknown as StoreClient;
const open = (props: { ai?: boolean; ready?: boolean } = {}) => mount(<FirstDays client={client} ai ready onOpenPage={openPage} onNavigate={navigate}
  state={{ ready: true, status: { state: "idle" } } as unknown as ShellState} {...props} />);
const step = (view: ReturnType<typeof open>) => view.host.querySelector<HTMLElement>("[data-step=prepare]");

beforeEach(() => {
  Object.assign(chat, { ready: true, asked: [] });
  vi.clearAllMocks();
  agents.mockImplementation(async () => ({ title: "Write the agenda", done: false, changedMs: 1 }));
  firstDays.set({ startedAt: Date.now(), task: { id: "ROW-1", at: Date.now() } });
});
afterEach(() => firstDays.set(undefined));

it("fragt genau einmal, mit Titel und ID, auch beim Doppelklick, und lässt die Aufgabe, wie sie ist", async () => {
  const view = open();
  await settle();
  view.press("Prepare it");
  view.press("Prepare it");
  await settle();
  expect(chat.asked).toHaveLength(1);
  expect(chat.asked[0]).toContain("“Write the agenda”");
  expect(chat.asked[0]).toContain("ROW-1");
  expect(step(view)?.dataset.done).toBe("");
  expect(new Set(agents.mock.calls.map(([q]) => q.op))).toEqual(new Set(["taskState"]));
  // Der zweite Klick eines Doppelklicks trifft schon „Open task“ an derselben Stelle
  view.press("Open task");
  expect(openPage).not.toHaveBeenCalled();
  firstDays.update({ preparedAt: Date.now() - 1000 });
  await settle();
  view.press("Open task");
  expect(openPage).toHaveBeenCalledWith("ROW-1");
  view.unmount();
});

it("ist der Chat noch nicht bereit, bleibt der Schritt offen, sagt es und geht beim nächsten Mal", async () => {
  chat.ready = false;
  const view = open();
  await settle();
  view.press("Prepare it");
  await settle();
  expect(step(view)?.dataset.done).toBeUndefined();
  expect(step(view)?.querySelector("[role=alert]")?.textContent).toBe("Chat isn’t ready yet. Try again in a moment.");
  expect(firstDays.get()?.preparedAt).toBeUndefined();
  chat.ready = true;
  view.press("Prepare it");
  await settle();
  expect(chat.asked).toHaveLength(1);
  expect(step(view)?.dataset.done).toBe("");
  view.unmount();
});

it("nach dem Neuladen bleibt der Schritt getan, auch mit einem Stand aus einem älteren Based", async () => {
  firstDays.update({ preparedAt: 1 });
  firstDays._reset();
  const view = open();
  await settle();
  expect(step(view)?.dataset.done).toBe("");
  expect(view.button("Prepare it")).toBeUndefined();
  view.unmount();
});

it("ohne KI gibt es den Schritt nicht, ohne Modell führt er zu den Einstellungen", async () => {
  let view = open({ ai: false });
  await settle();
  expect(step(view)).toBeNull();
  view.unmount();
  view = open({ ready: false });
  await settle();
  expect(view.button("Prepare it")).toBeUndefined();
  view.press("Set up a model");
  expect(navigate).toHaveBeenCalledWith({ name: "settings", page: "agents" });
  view.unmount();
});
