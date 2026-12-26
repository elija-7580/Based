// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { noteDraft } from "./noteDraft.js";

const device = (node: string) => localStorage.setItem("based.device", JSON.stringify(node));
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); device("one"); });

it("behält den Entwurf in der App über deren Ende, im Browser nur im Tab", () => {
  noteDraft(true).write("one");
  sessionStorage.clear();
  expect(noteDraft(true).read()).toBe("one");
  localStorage.clear();
  noteDraft(false).write("two");
  expect(noteDraft(false).read()).toBe("two");
  sessionStorage.clear();
  expect(noteDraft(false).read()).toBe("");
});

it("vergisst nur, was wirklich gespeichert wurde", () => {
  const draft = noteDraft(true);
  draft.write("newer");
  draft.acknowledge("older");
  expect(draft.read()).toBe("newer");
  draft.acknowledge("newer");
  sessionStorage.clear();
  expect(noteDraft(true).read()).toBe("");
});

it("zeigt einem neu angelegten Workspace nichts vom alten", () => {
  noteDraft(true).write("private");
  sessionStorage.clear();
  device("two");
  expect(noteDraft(true).read()).toBe("");
  device("one");
  expect(noteDraft(true).read()).toBe("private");
});
