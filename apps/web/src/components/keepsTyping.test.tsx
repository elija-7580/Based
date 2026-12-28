// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Angefangene Formulare überstehen einen gescheiterten Abruf, kurzen Schreibschutz und späte Antworten.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Outline } from "@based/core";
import type { ShellState, StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { AssignSource } from "./AssignSource.js";
import { Connected } from "./Connected.js";
import { moveTargets } from "./MoveDialog.js";
import { TeamspaceDialog } from "./TeamspaceDialog.js";

vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));

let view: ReturnType<typeof mountView>;
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
/** Ein Client, dessen Zustand der Test ändert. */
const store = (more: Record<string, unknown>) => {
  let state = { ready: true, status: { state: "ready" }, titles: new Map([["P", "Plan"]]), agents: undefined } as unknown as ShellState;
  const heard = new Set<() => void>();
  return {
    client: { subscribe: (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; }, getState: () => state, agentSnapshot: () => new Promise(() => undefined), agents: async () => ({}), ...more } as unknown as StoreClient,
    set: (next: object) => flushSync(() => { state = { ...state, ...next } as ShellState; for (const f of [...heard]) f(); }),
  };
};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); });

it("Connected: ein späterer Abruf scheitert, die neue Aufgabe behält ihren Titel und danach ihre Bestätigung", async () => {
  let down = false;
  const s = store({ connected: async () => { if (down) throw new Error("down"); return []; }, command: async () => "row1" });
  view = mountView(<Connected client={s.client} id="P" />);
  await settle();
  flushSync(() => document.querySelector<HTMLButtonElement>('button[aria-label="Link options"]')!.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((x) => x.textContent?.includes("Create linked task"))!.click());
  view.type("Task title", "Kunde anrufen");
  down = true;
  s.set({ titles: new Map([["P", "Plan 2"]]) });
  await settle(900);
  expect(document.body.textContent).toContain("Couldn’t load");
  expect(view.field("Task title").value).toBe("Kunde anrufen");
  view.press("Retry");
  await settle();
  expect(view.field("Task title").value).toBe("Kunde anrufen");
  view.press(/^Create/);
  await settle(900);
  expect(document.body.textContent).toContain("Task linked");
});

it("Assign to agent: Schreibschutz sperrt nur, Text und Formular bleiben und nichts geht von selbst hinaus", async () => {
  const asked: { op: string }[] = [];
  const s = store({ agents: async (q: { op: string }) => { asked.push(q); return {}; } });
  view = mountView(<AssignSource client={s.client} source={{ type: "person", id: "P" }} />);
  view.press(/^Assign to agent/);
  view.type("Instructions", "Vertrag prüfen");
  s.set({ status: { state: "readonly" } });
  expect(view.field("Instructions").value).toBe("Vertrag prüfen");
  expect(document.body.textContent).toContain("read-only right now");
  s.set({ status: { state: "ready" } });
  expect(view.field("Instructions").value).toBe("Vertrag prüfen");
  expect(document.body.textContent).not.toContain("read-only right now");
  expect(asked.filter((q) => q.op === "delegate")).toEqual([]);
});

it("Teamspace: nach halbem Speichern schreibt „Save“ den alten Namen wirklich zurück", async () => {
  const done: unknown[] = [];
  let fail = true;
  const s = store({ command: async (c: { op: string }) => { if (c.op === "setTeamspaceIcon" && fail) throw new Error("Icon failed"); done.push(c); } });
  const closed = vi.fn();
  view = mountView(<TeamspaceDialog client={s.client} teamspace={{ id: "t", name: "A" }} onClose={closed} />);
  view.type("Name", "B");
  view.press(/🎨/);
  view.press("Save");
  await settle();
  expect(document.body.textContent).toContain("Icon failed");
  fail = false;
  view.type("Name", "A");
  flushSync(() => document.querySelector<HTMLButtonElement>('button[aria-label="No icon"]')!.click());
  view.press("Save");
  await settle();
  expect(done).toEqual([{ op: "renameTeamspace", id: "t", name: "B" }, { op: "renameTeamspace", id: "t", name: "A" }]);
  expect(closed).toHaveBeenCalledOnce();
});

it("Teamspace: solange gespeichert wird, geht das Fenster nicht zu, und eine späte Antwort schließt kein anderes", async () => {
  let answer = () => undefined as void;
  const s = store({ command: () => new Promise<void>((r) => { answer = r; }) }), closed = vi.fn();
  view = mountView(<TeamspaceDialog key="a" client={s.client} teamspace={{ id: "a", name: "A" }} onClose={closed} />);
  view.type("Name", "A2");
  view.press("Save");
  view.press("Cancel");
  expect(closed).not.toHaveBeenCalled();
  view.render(<TeamspaceDialog key="b" client={s.client} teamspace={{ id: "b", name: "B" }} onClose={closed} />);
  view.type("Name", "Entwurf");
  answer();
  await settle();
  expect(closed).not.toHaveBeenCalled();
  expect(view.field("Name").value).toBe("Entwurf");
});

it("Move to: gleichnamige Seiten findet man über ihren Ordner", () => {
  view = mountView(null);
  const nodes: Record<string, object> = {}, children: Record<string, string[]> = {}, titles = new Map<string, string>();
  for (let i = 1; i <= 60; i++) {
    nodes["f" + i] = { kind: "page", section: "private" }; titles.set("f" + i, "Projekt " + i);
    nodes["p" + i] = { kind: "page", section: "private", parent: "f" + i }; titles.set("p" + i, "Protokoll");
    children["f" + i] = ["p" + i];
  }
  const outline = { sections: [{ id: "private", name: "Private" }], nodes, children, trash: [], favorites: [] } as unknown as Outline;
  const ids = (q: string) => moveTargets(outline, titles, [], q).pages.map((p) => p.id);
  expect(ids("Projekt 41")).toEqual(["f41", "p41"]);
  expect(ids("protokoll 41")).toEqual(["p41"]);
  expect(moveTargets(outline, titles, [], "Protokoll")).toMatchObject({ more: 20 });
});
