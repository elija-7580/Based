// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Skills: Nur die jüngste Abfrage zählt, ein Schalter läuft einmal, und nur lesbar wird nichts importiert (26.12.2026).
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";

vi.mock("../shell/AreaActions.js", () => ({ AreaActions: () => null }));
const { SkillsView } = await import("./SkillsView.js");

type Call = { op: string; resolve: (v: unknown) => void; reject: (e: Error) => void };
let calls: Call[];
let host: HTMLElement, root: Root;
const client = { request: ({ action }: { action: { op: string } }) => action.op === "status" ? Promise.resolve({ exists: true })
  : new Promise((resolve, reject) => { calls.push({ op: action.op, resolve, reject }); }) } as unknown as StoreClient;
const skill = (enabled: boolean, name = "tidy") => ({ id: name, name, description: "Tidy up", enabled });
const settle = () => new Promise((r) => setTimeout(r, 0));
const draw = (outline: number, readOnly = false) => flushSync(() => root.render(<SkillsView client={client} state={{ outline } as unknown as ShellState} readOnly={readOnly} onNavigate={() => undefined} />));
const button = (name: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  calls = [];
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { root.unmount(); host.remove(); vi.unstubAllGlobals(); });

it("eine ältere Antwort überschreibt die jüngere nicht", async () => {
  draw(1); await settle();
  draw(2); await settle();
  calls[1]!.resolve([skill(true, "newer")]); await settle();
  calls[0]!.resolve([skill(true, "older")]); await settle();
  expect(host.textContent).toContain("newer");
  expect(host.textContent).not.toContain("older");
});

it("ein laufender Schalter nimmt keinen zweiten Klick und geht bei einem Fehler zurück", async () => {
  draw(1); await settle();
  calls[0]!.resolve([skill(true)]); await settle();
  flushSync(() => button("Turn off tidy").click());
  button("Turn on tidy").click(); await settle();
  const writes = calls.filter((c) => c.op === "setSkillEnabled");
  expect(writes).toHaveLength(1);
  writes[0]!.reject(new Error("no")); await settle();
  expect(button("Turn off tidy")).toBeTruthy();
  expect(host.textContent).toContain("Could not change “tidy”.");
});

it("wird der Workspace nur lesbar, während der Dateidialog offen ist, importiert nichts", async () => {
  draw(1); await settle();
  draw(1, true);
  const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [new File(["x"], "SKILL.md")], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true })); await settle();
  expect(calls.some((c) => c.op === "importSkills")).toBe(false);
});
