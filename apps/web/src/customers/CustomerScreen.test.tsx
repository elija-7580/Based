// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { CustomerScreen, rebase } from "./CustomerScreen.js";

vi.mock("../components/Embedded.js", () => ({ EmbeddedPage: () => null }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("../components/AssignSource.js", () => ({ AssignSource: () => null }));
vi.mock("./MeetingTasks.js", () => ({ MeetingTasks: () => null }));
vi.mock("./CustomersSidebar.js", () => ({ CustomersSidebar: () => null }));
vi.mock("./Network.js", () => ({ NetworkView: () => null }));
vi.mock("./PrivateNote.js", () => ({ PrivateNote: () => null }));
vi.mock("./parts.js", async (original) => ({ ...(await original<object>()), useCalendarEvents: () => [], useOverview: () => ({ data: undefined, failed: false, reload: () => {} }) }));

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let person: Record<string, unknown>;
let updates: object[];
let host: HTMLElement;
let root: Root;
const listeners = new Set<() => void>();
const client = {
  objectRevision: 0,
  subscribe: () => () => {}, getState: () => ({}),
  subscribeObjects: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
  calls: async () => [],
  agents: async () => [],
  customers: async (q: { op: string; patch?: object }) => {
    if (q.op === "record") return { kind: "person", person: { ...person }, entries: [] };
    if (q.op === "update") { updates.push(q.patch!); Object.assign(person, q.patch); return; }
    if (q.op === "extras") return { timeline: [], relations: [], duplicates: [], network: { nodes: [], edges: [] } };
    throw new Error("unexpected " + q.op);
  },
  command: async () => { throw new Error("Storage is full."); },
};
const navigate = vi.fn();
const state = { ready: true, titles: new Map() } as unknown as ShellState;

beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  person = { id: "p1", name: "Anna", email: "old@example.org", phone: "1", archived: false };
  updates = [];
  navigate.mockClear();
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(<CustomerScreen client={client as unknown as StoreClient} state={state} recordID="p1" onNavigate={navigate} onOpenPage={() => {}} />));
  await vi.waitFor(() => expect(field("Phone")).toBeTruthy());
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals();
});
const field = (label: string) => host.querySelector<HTMLInputElement>(`input[id="${[...host.querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label))?.htmlFor}"]`)!;
const type = (label: string, value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(label), value);
  field(label).dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (label: string) => flushSync(() => [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim().startsWith(label)).at(-1)!.click());

it("ein Feld lokal, ein anderes von außen geändert: „Save“ schreibt nur das eigene", async () => {
  type("Phone", "2");
  person.email = "new@example.org";
  client.objectRevision++;
  flushSync(() => { for (const fn of listeners) fn(); });
  await vi.waitFor(() => expect(field("Email").value).toBe("new@example.org"));
  expect(field("Phone").value).toBe("2");
  press("Save");
  await vi.waitFor(() => expect(updates).toEqual([{ phone: "2" }]));
});

it("scheitert das Löschen, bleiben die Eingaben und die Seite stehen", async () => {
  type("Phone", "2");
  document.body.focus();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Delete this person?"));
  const ask = [...document.querySelectorAll("dialog")].find((d) => d.open && d.textContent?.includes("Delete this person?"))!;
  flushSync(() => [...ask.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Delete")!.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("could not be deleted. Storage is full."));
  expect(field("Phone").value).toBe("2");
  expect(navigate).not.toHaveBeenCalled();
});

it("rebase: geänderte Felder bleiben, die übrigen folgen", () => {
  expect(rebase({ a: "mine", b: "old" }, { a: "old", b: "old" }, { a: "theirs", b: "new" })).toEqual({ a: "mine", b: "new" });
});

it("scheitern „Log contact“ und Archivieren, sagt es der Hinweis; die Seite bleibt stehen", async () => {
  press("Log contact");
  await vi.waitFor(() => expect(document.body.textContent).toContain("unexpected touch"));
  expect(document.body.textContent).not.toContain("Contact logged for today");
  document.body.focus();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Storage is full."));
  expect(field("Phone").value).toBe("1");
  expect(navigate).not.toHaveBeenCalled();
});

it("Zeile aus der eigenen Personen-Datenbank: das Menü bietet kein Archivieren an", async () => {
  const items = () => [...document.querySelectorAll("[role=menuitem]")].map((x) => x.textContent ?? "");
  press("More");
  await vi.waitFor(() => expect(items().some((t) => t.startsWith("Archive person"))).toBe(true));
  press("More");
  person.source = "Team list";
  client.objectRevision++;
  flushSync(() => { for (const fn of listeners) fn(); });
  await vi.waitFor(() => expect(host.querySelector("[data-testid=customer-source]")).toBeTruthy());
  if (!items().length) press("More");
  await vi.waitFor(() => expect(items().some((t) => t.startsWith("Open as page"))).toBe(true));
  expect(items().some((t) => t.startsWith("Archive person"))).toBe(false);
});
