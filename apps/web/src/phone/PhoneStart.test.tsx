// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { AgentSnapshot } from "@based/brain";
import { expect, it } from "vitest";
import { answers } from "./PhoneStart.js";

const HOUR = 3_600_000, now = Date.UTC(2026, 11, 26, 12);
const task = (id: string, asked: number, answered: number) => ({ id, title: id, data: { v: 1, state: "done", input: id, answer: "Yes.", createdAt: swift(now - asked * HOUR), updatedAt: swift(now - answered * HOUR), attempts: 1, log: [] } });
/** Zeiten der Aufträge sind Swift-Sekunden (seit 2001). */
const swift = (ms: number) => ms / 1000 - 978_307_200;

it("Antworten zählen ab der Antwort, nicht ab der Frage (Astra Pro P7-038)", () => {
  const snap = { tasks: [task("quick", 1, 1), task("slow", 25, 0.1), task("old", 26, 25)], runs: [] } as unknown as AgentSnapshot;
  const found = answers(snap, now, new Set());
  expect(found.map((a) => a.id)).toEqual(["slow", "quick"]);
  expect(Math.round((now - found[0]!.at) / 60_000)).toBe(6);
});
