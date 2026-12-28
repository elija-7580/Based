// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { TranscriptItem } from "@based/brain";
import { expect, it } from "vitest";
import { routeFromHash, routeToHash } from "../shell/router.js";
import { lastAnswer } from "./SessionTask.js";

it("Adressen: Coding, eine Sitzung, der Start an einer Aufgabe", () => {
  for (const r of [{ name: "coding" }, { name: "coding", session: "s/1" }, { name: "coding", task: "row-1" }] as const) expect(routeFromHash(routeToHash(r))).toEqual(r);
});

it("Vorschlag für das Ergebnis: der letzte Text des Agenten seit der letzten Nachricht", () => {
  const user = { kind: "user", text: "go" }, turn = (...parts: unknown[]) => ({ kind: "assistant", turn: { parts } });
  const text = (t: string) => ({ kind: "text", text: t }), last = (...items: unknown[]) => lastAnswer(items as TranscriptItem[]);
  expect(last(user, turn(text("Looking…"), { kind: "tool" }, text(" Fixed. ")))).toBe("Fixed.");
  expect(last(user, turn(text("Fixed.")), user)).toBe("");
  expect(last()).toBe("");
});
