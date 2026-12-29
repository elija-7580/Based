// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Erledigt im Kalender heißt nicht für immer ausgeblendet: wird die Aufgabe woanders wieder geöffnet, steht sie da.
import { afterEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import type { DayTask } from "./dayTasks.js";
import { useFinishTasks } from "./finishTasks.js";

let answer: () => Promise<unknown>;
const client = { command: vi.fn(() => answer()), showNotice() {}, getState: () => ({}), subscribe: () => () => {} } as unknown as StoreClient;
const task = { rowID: "t1", title: "Pay" } as unknown as DayTask;
let tasks: ReturnType<typeof useFinishTasks>;
const Probe = () => { tasks = useFinishTasks(client, () => {}, () => {}); return null; };
let view: ReturnType<typeof mountView> | undefined;
afterEach(() => { view?.close(); view = undefined; });

it("nach der Bestätigung gilt die nächste Abfrage, die vorige noch nicht (E6-006)", async () => {
  let confirm: (r: unknown) => void = () => {};
  answer = () => new Promise((r) => { confirm = r; });
  view = mountView(<Probe />);
  const before = tasks.asking();
  tasks.finish([task]);
  await vi.waitFor(() => expect(tasks.finished.has("t1")).toBe(true));
  // Vor der Bestätigung begonnen: ihre Antwort kennt das Erledigte vielleicht noch nicht.
  await vi.waitFor(() => expect(client.command).toHaveBeenCalled());
  before();
  expect(tasks.finished.has("t1")).toBe(true);
  confirm({ value: { marked: 1 }, step: "w:1" });
  await new Promise((r) => setTimeout(r, 5));
  before();
  expect(tasks.finished.has("t1")).toBe(true);
  tasks.asking()();
  await vi.waitFor(() => expect(tasks.finished.has("t1")).toBe(false));
});
