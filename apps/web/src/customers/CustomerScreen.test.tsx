// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { CustomerScreen } from "./CustomerScreen.js";

vi.mock("../components/Embedded.js", () => ({ EmbeddedPage: () => null }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("../components/AssignSource.js", () => ({ AssignSource: () => null }));
vi.mock("./MeetingTasks.js", () => ({ MeetingTasks: () => null }));
vi.mock("./RecordLinked.js", () => ({ RecordLinked: () => null }));
vi.mock("./RecordEmails.js", () => ({ RecordEmails: () => null }));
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
  await vi.waitFor(() => expect(value("phone")).toBe("1"));
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals();
});
const row = (id: string) => host.querySelector<HTMLElement>(`[data-testid="customer-${id}"]`)!;
const value = (id: string) => row(id)?.querySelector(".based-editable")?.textContent;
const field = (id: string) => row(id).querySelector("input")!;
const edit = (id: string) => flushSync(() => row(id).querySelector<HTMLElement>(".based-editable")!.click());
const type = (id: string, text: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), text);
  field(id).dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (id: string, name: string) => flushSync(() => { field(id).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
const press = (label: string) => flushSync(() => [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim().startsWith(label)).at(-1)!.click());

it("Eigenschaft an der Stelle ändern: Enter schreibt nur sie, während eine andere von außen kommt", async () => {
  edit("phone");
  type("phone", "2");
  person.email = "new@example.org";
  client.objectRevision++;
  flushSync(() => { for (const fn of listeners) fn(); });
  await vi.waitFor(() => expect(value("email")).toBe("new@example.org"));
  expect(field("phone").value).toBe("2");
  key("phone", "Enter");
  await vi.waitFor(() => expect(value("phone")).toBe("2"));
  expect(updates).toEqual([{ phone: "2" }]);
});

it("eine falsche Adresse bleibt mit der Meldung stehen, Escape verwirft sie", async () => {
  edit("email");
  type("email", "nope");
  key("email", "Enter");
  await vi.waitFor(() => expect(row("email").textContent).toContain("Enter an address like"));
  key("email", "Escape");
  expect(value("email")).toBe("old@example.org");
  expect(updates).toEqual([]);
});

it("geht die Seite zu, während noch geschrieben wird, ist das Geschriebene gespeichert", async () => {
  edit("phone");
  type("phone", "3");
  root.render(null);
  await vi.waitFor(() => expect(updates).toEqual([{ phone: "3" }]));
});

it("scheitert das Löschen, bleibt die Seite stehen und sagt es", async () => {
  document.body.focus();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Delete this person?"));
  const ask = [...document.querySelectorAll("dialog")].find((d) => d.open && d.textContent?.includes("Delete this person?"))!;
  flushSync(() => [...ask.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Delete")!.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("could not be deleted. Storage is full."));
  expect(value("phone")).toBe("1");
  expect(navigate).not.toHaveBeenCalled();
});

it("scheitern „Log contact“ und Archivieren, sagt es der Hinweis; die Seite bleibt stehen", async () => {
  press("Log contact");
  await vi.waitFor(() => expect(document.body.textContent).toContain("unexpected touch"));
  expect(document.body.textContent).not.toContain("Contact logged for today");
  document.body.focus();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Storage is full."));
  expect(value("phone")).toBe("1");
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

it("leere Angaben stehen nicht als Zeilen da, sondern warten in „Add detail“; eine gewählte Zeile ist gleich offen", async () => {
  expect(row("email")).toBeTruthy();
  for (const id of ["title", "company", "linkedin", "rhythm"]) expect(row(id), id).toBeNull();
  expect(host.textContent).not.toMatch(/Not yet|Add a |No stage/);
  press("Add detail");
  const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  await vi.waitFor(() => expect(items().map((x) => x.textContent)).toEqual(expect.arrayContaining(["Job title", "Company", "LinkedIn", "Stay in touch"])));
  expect(items().some((x) => x.textContent === "Email")).toBe(false);
  flushSync(() => items().find((x) => x.textContent === "Job title")!.click());
  await vi.waitFor(() => expect(field("title")).toBeTruthy());
  type("title", "Owner");
  key("title", "Enter");
  await vi.waitFor(() => expect(value("title")).toBe("Owner"));
  expect(updates).toEqual([{ title: "Owner" }]);
});
