// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht (E14, 27.12.2026): Papierkorb, Willkommen, Koppeln, Library-Typen und Graph.
import { ASK_SETTLE_MS } from "@based/ui/astryx";
import type { LibraryItem } from "@based/core";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { firstRun } from "../shell/firstRun.js";
import { pairingInbox, type Invitation } from "../shell/pairing.js";
import { later, mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import type { GraphResult } from "../worker/protocol.js";
import { Graph } from "./Graph.js";
import { LibraryMatching } from "./LibraryMatching.js";
import { LibraryTypes } from "./LibraryTypes.js";
import { TitleField, TrashedBanner } from "./PageView.js";
import { ScanPairing, useInvitation } from "./Pairing.js";
import { Trash } from "./Trash.js";
import { Welcome } from "./Welcome.js";

vi.mock("../shell/AreaActions.js", () => ({ AreaActions: (p: { children?: unknown }) => p.children ?? null }));
vi.mock("../shell/AreaFootKeys.js", () => ({ AreaKeys: () => null }));

const fresh = vi.hoisted(() => ({ typed: undefined as { title: string; body?: string } | undefined }));
vi.mock("../shell/freshPage.js", async (load) => ({ ...(await load<object>()), takeFreshPage: () => !!fresh.typed, takeTypedAhead: () => fresh.typed }));

let ui: ReturnType<typeof mount>;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(() => { ui.unmount(); pairingInbox.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("Papierkorb trennt keine Treffer vom leeren Papierkorb und verwirft die alte Löschfrage", () => {
  const command = vi.fn(), client = { command } as unknown as StoreClient;
  const draw = (trash: string[]) => <Trash client={client} onOpenPage={() => undefined} state={{
    ready: true, titles: new Map([["a", "Alpha"]]), outline: { nodes: {}, trash: trash.map(id => ({ id, trashedAt: 1 })) },
    agents: { trashedProjects: [] },
  } as unknown as ShellState} />;
  ui = mount(draw([]));
  expect(ui.text()).toContain("The Trash is empty");
  ui.render(draw(["a"]));
  ui.press("Delete forever");
  expect(ui.text()).toContain("Cancel");
  ui.type("Search Trash", "Z".repeat(150));
  expect(ui.text()).toContain("No results in Trash");
  expect(ui.text()).not.toContain("The Trash is empty");
  ui.press("Clear search");
  expect(document.activeElement).toBe(ui.field("Search Trash"));
  expect(ui.text()).toContain("Alpha");
  expect(ui.text()).not.toContain("Cancel");
  expect(command).not.toHaveBeenCalled();
});

it("E14-005: „Undo“ nimmt nur zurück, was wirklich wiederhergestellt wurde", async () => {
  const sent: unknown[] = [];
  const client = {
    command: async (c: { op: string }) => { sent.push(c); },
    agents: async (c: { op: string }) => { sent.push(c); if (c.op === "restoreProject") throw new Error("busy"); },
  } as unknown as StoreClient;
  const state = { ready: true, titles: new Map([["a", "Alpha"]]), outline: { nodes: {}, trash: [{ id: "a", trashedAt: 2 }] }, agents: { trashedProjects: [{ id: "p", name: "Launch", trashedAt: 1, pageID: "x" }] } } as unknown as ShellState;
  ui = mount(<Trash client={client} state={state} onOpenPage={() => undefined} />);
  ui.press("Select Alpha");
  ui.press("Select Launch");
  ui.press("Restore selected");
  await settle();
  expect(ui.text()).toContain("Couldn’t update Trash");
  expect(ui.text()).toContain("Restored 1");
  sent.length = 0;
  ui.press("Undo");
  await settle();
  expect(sent).toEqual([{ op: "trash", ids: ["a"] }]);
});

it("E14-029: scheitert „Delete forever“, bleibt die Seite stehen", async () => {
  const command = vi.fn(async () => { throw new Error("busy"); }), showNotice = vi.fn(), gone = vi.fn();
  ui = mount(<TrashedBanner client={{ command, showNotice } as unknown as StoreClient} pageID="a" trash={[{ id: "a" }]} onDeleted={gone} />);
  ui.press("Delete forever");
  await new Promise((r) => setTimeout(r, ASK_SETTLE_MS + 20));
  ui.press("Delete this page forever");
  await settle();
  expect(gone).not.toHaveBeenCalled();
  expect(showNotice).toHaveBeenCalledWith("Couldn’t delete this page. Try again.");
  command.mockResolvedValue(undefined as never);
  ui.press("Delete this page forever");
  await settle();
  expect(gone).toHaveBeenCalledOnce();
});

it("E14-002: ein später Zwischenstand nimmt dem Titel nach dem Verlassen des Feldes nichts weg", async () => {
  const first = later<boolean>(), second = later<boolean>(), answers = [first, second];
  const rename = () => answers.shift()!.promise;
  const draw = (title: string) => <TitleField loading={false} id="p" title={title} readOnly={false} onRename={rename} />;
  ui = mount(draw("Untitled"));
  const field = document.querySelector("textarea")!;
  const type = (v: string) => flushSync(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, v); field.dispatchEvent(new Event("input", { bubbles: true })); });
  field.focus();
  type("Reise");
  type("Reiseplan");
  field.blur();
  ui.render(draw("Reise"));
  expect(field.value).toBe("Reiseplan");
  first.resolve(true); second.resolve(true);
  ui.render(draw("Reiseplan"));
  await settle();
  expect(field.value).toBe("Reiseplan");
  ui.render(draw("Vom anderen Gerät"));
  expect(field.value).toBe("Vom anderen Gerät");
});

it("E14-012: kommt die Schreibmarke nicht in den Text, steht das Vorausgetippte trotzdem auf der Seite, genau einmal", async () => {
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "dialog");
  dialog.tabIndex = -1;
  dialog.focus();
  fresh.typed = { title: "Einkauf", body: "Milch" };
  const body = vi.fn(), rename = vi.fn(async () => true);
  ui = mount(<TitleField loading={false} id="p" title="Untitled" readOnly={false} onRename={rename} onBody={body} />);
  await settle();
  expect(rename).toHaveBeenCalledWith("Einkauf", "Untitled");
  expect(body.mock.calls).toEqual([["Milch"]]);
  fresh.typed = undefined;
  dialog.remove();
});

it("E14-021: kommt die Vorlage nicht, bleibt die Wahl offen; die Anleitungen gibt es nur einmal", async () => {
  const done = vi.spyOn(firstRun, "done").mockImplementation(() => undefined), opened = vi.fn(), showNotice = vi.fn(), ops: string[] = [];
  let works = false;
  const client = { showNotice, command: async (c: { op: string }) => { ops.push(c.op); if (c.op === "addStarterTemplate") { if (!works) throw new Error("busy"); return "journal"; } return []; } } as unknown as StoreClient;
  ui = mount(<Welcome client={client} pending={{ page: "w", step: "start" } as never} onOpenPage={opened} onNavigate={() => undefined} onImport={() => undefined} />);
  const pick = () => flushSync(() => [...document.querySelectorAll<HTMLButtonElement>(".welcome-template")].find((b) => b.textContent?.includes("Journal"))!.click());
  pick();
  await settle();
  expect(opened).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  expect(showNotice.mock.calls[0]![0]).toContain("Journal");
  works = true;
  pick();
  await settle();
  expect(opened).toHaveBeenCalledWith("journal");
  expect(ops.filter((o) => o === "addWelcomeGuides")).toHaveLength(1);
});

it("E14-023: eine Einladung wartet, bis der laufende Versuch zu Ende ist", () => {
  const got: Invitation[] = [];
  const onLink = (link: Invitation) => { got.push(link); };
  const Form = ({ busy }: { busy: boolean }) => { useInvitation(onLink, busy); return null; };
  ui = mount(<Form busy />);
  flushSync(() => pairingInbox.receive("https://a.example/#pair?url=https%3A%2F%2Fsync.example&token=bdp_mock"));
  expect(got).toHaveLength(0);
  expect(pairingInbox.get()).toBeDefined();
  ui.render(<Form busy={false} />);
  expect(got).toHaveLength(1);
});

it("E14-024: „Paste link“ überschreibt nichts, was man währenddessen getippt hat", async () => {
  const link = "https://a.example/#pair?url=https%3A%2F%2Fsync.example&token=bdp_mock", asked = later<string>(), got = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { readText: () => asked.promise }, userAgent: "x" });
  ui = mount(<ScanPairing disabled={false} form="" onLink={got} />);
  const paste = [...document.querySelectorAll<HTMLElement>("button")].find((b) => /paste/i.test(b.textContent ?? ""))!;
  flushSync(() => paste.click());
  ui.render(<ScanPairing disabled={false} form="https://b.example" onLink={got} />);
  asked.resolve(link);
  await settle();
  expect(got).not.toHaveBeenCalled();
  expect(ui.text()).toContain("wasn’t pasted");
});

const db = (id: string, fields: { id: string; label: string; domain?: boolean }[]) => ({ id, title: id, kind: "database", source: { databaseID: id, properties: [], relations: [], fields } }) as unknown as LibraryItem;

it("E14-025: fehlt das Feld für „Work domain“, steht da, welcher Datenbank, und „Use same value“ führt weiter", async () => {
  const people = db("People", [{ id: "n", label: "Name" }, { id: "m", label: "Email", domain: true }]), plants = db("Plants", [{ id: "n", label: "Name" }]);
  const preview = vi.fn(async () => ({ matched: 1, unmatched: 0, ambiguous: 0, manual: 0, examples: [] }));
  const client = new Proxy({}, { get: () => preview }) as unknown as StoreClient;
  ui = mount(<LibraryMatching client={client} sources={[people, plants]} item={people} busy={false} onBack={() => undefined} onSave={() => undefined} />);
  const open = [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes("Same value"))!;
  flushSync(() => open.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].find((e) => e.textContent?.includes("Work domain"))!.click());
  await settle();
  expect(ui.text()).toContain("Plants has no email, website or domain field.");
  ui.press("Use same value");
  await settle();
  expect(ui.text()).not.toContain("has no email");
});

it("E14-014: während ein Typ gespeichert wird, nimmt sein Formular nichts mehr an", async () => {
  const saving = later<void>();
  ui = mount(<LibraryTypes client={{ command: () => saving.promise } as unknown as StoreClient} sources={[]} readOnly={false} onClose={() => undefined} onOpen={() => undefined} onFilter={() => undefined} onChange={() => undefined} />);
  ui.press("New database");
  ui.type("Database name", "Pflanzen");
  ui.type("Type name", "Pflanze");
  flushSync(() => [...document.querySelectorAll<HTMLButtonElement>("dialog button, [role=dialog] button")].find((b) => /^(Create|Save)/.test(b.textContent ?? ""))!.click());
  expect(ui.field("Database name")!.readOnly).toBe(true);
  expect(ui.field("Type name")!.readOnly).toBe(true);
  saving.resolve();
  await settle();
});

it("E14-018: beim Wechsel des Teamspace zeigt die Suche keine Seite aus dem vorigen; scheitert er, geht „Try again“", async () => {
  const graph = (section: string): GraphResult => ({ graph: { nodes: [{ id: section, title: "Plan", kind: "page", top: true, section, edited: 0 }], edges: [] }, totalNodes: 1, totalEdges: 0, took: 0 }) as unknown as GraphResult;
  const answers: ReturnType<typeof later<GraphResult>>[] = [];
  const client = { graph: () => { const a = later<GraphResult>(); answers.push(a); return a.promise; } } as unknown as StoreClient;
  const state = { outline: { sections: [{ id: "s1", name: "Alpha" }, { id: "s2", name: "Beta" }] }, titles: new Map() } as unknown as ShellState;
  ui = mount(<Graph client={client} state={state} onOpenPage={() => undefined} />);
  await settle();
  answers[0]!.resolve(graph("s1"));
  await settle();
  ui.type("Find a page", "Plan");
  expect(document.querySelectorAll(".gx-result")).toHaveLength(1);
  const picker = [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes("All pages") && b.getAttribute("aria-haspopup"))!;
  flushSync(() => picker.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].find((e) => e.textContent?.includes("Beta"))!.click());
  expect(document.querySelectorAll(".gx-result")).toHaveLength(0);
  await vi.waitFor(() => expect(answers.length).toBeGreaterThan(1));
  answers.at(-1)!.reject(new Error("busy"));
  await settle();
  const asked = answers.length;
  ui.press("Try again");
  await vi.waitFor(() => expect(answers.length).toBeGreaterThan(asked));
  answers.at(-1)!.resolve(graph("s2"));
  await settle();
  expect(document.querySelectorAll(".gx-result")).toHaveLength(1);
});
