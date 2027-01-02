// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Wer das Angebot an einen Agenten sieht (#1048): nur die erste Aufgabe, nie in der Beta, als Gast, beim Lesen oder mit ausgeschalteter AI.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import type { GoalOrder } from "../worker/firstGoalList.js";
import { connectGoalAgent, GoalAgent } from "./GoalAgent.js";

const ai = vi.hoisted(() => ({ option: true, on: true, stored: true as unknown, guest: false }));
vi.mock("../shell/ai.js", async (original) => ({
  ...(await original<typeof import("../shell/ai.js")>()),
  get AI_OPTION() { return ai.option; },
  aiSetting: { get: () => ai.on, subscribe: () => () => undefined },
  readStored: () => ai.stored,
}));
vi.mock("../shell/guest.js", async (original) => ({ ...(await original<typeof import("../shell/guest.js")>()), isGuest: () => ai.guest }));
vi.mock("./GoalAgentBody.js", () => ({ GoalAgentBody: ({ order }: { order: GoalOrder }) => <p>Body for {order.pageTitle}</p> }));

const ORDER: GoalOrder = { pageID: "p", pageTitle: "Plan", note: "n", brief: "b" };
let ui: ReturnType<typeof mount> | undefined;
const connect = (answer: () => Promise<GoalOrder | undefined>) => {
  const command = vi.fn(answer);
  connectGoalAgent({ command } as unknown as StoreClient);
  return command;
};

beforeEach(() => { Object.assign(ai, { option: true, on: true, stored: true, guest: false }); location.hash = ""; });
afterEach(() => { ui?.unmount(); ui = undefined; vi.useRealTimers(); });

it("mit eingeschalteter AI kommt der Schritt zur ersten Aufgabe, zu jeder anderen nichts", async () => {
  const command = connect(async () => ORDER);
  ui = mount(<GoalAgent rowID="row" readOnly={false} />);
  await vi.waitFor(() => expect(ui!.text()).toContain("Body for Plan"));
  expect(command.mock.calls).toEqual([[{ op: "goalOrder", id: "row" }]]);
  connect(async () => undefined);
  ui.render(<GoalAgent rowID="other" readOnly={false} />);
  await settle();
  expect(ui.text()).toBe("");
});

it("nie gewählt: sagt, was fehlt, und führt zu den Einstellungen, ohne etwas einzuschalten", async () => {
  Object.assign(ai, { on: false, stored: undefined });
  connect(async () => ORDER);
  ui = mount(<GoalAgent rowID="row" readOnly={false} />);
  await settle();
  expect(ui.text()).toContain("The task works without it.");
  expect(ui.text()).not.toContain("Body for");
  ui.press("Set up a model");
  expect(location.hash).toContain("settings");
  expect(ai.on).toBe(false);
});

it.each([
  ["AI ausgeschaltet", { on: false, stored: false }, false],
  ["Beta ohne AI", { option: false, on: false, stored: undefined }, false],
  ["Gast", { guest: true, on: false }, false],
  ["nur lesen", {}, true],
])("%s: kein Angebot und keine Frage an den Store", async (_, state, readOnly) => {
  Object.assign(ai, state);
  const command = connect(async () => ORDER);
  ui = mount(<GoalAgent rowID="row" readOnly={readOnly} />);
  await settle();
  expect(ui.text()).toBe("");
  expect(command).not.toHaveBeenCalled();
});

it("scheitert die Frage, kommt sie still noch einmal; danach steht kein Fehler unter der Aufgabe", async () => {
  vi.useFakeTimers();
  const command = connect(async () => { throw new Error("worker gone"); });
  ui = mount(<GoalAgent rowID="row" readOnly={false} />);
  await vi.advanceTimersByTimeAsync(5000);
  expect(command).toHaveBeenCalledTimes(2);
  expect(ui.text()).toBe("");
});
