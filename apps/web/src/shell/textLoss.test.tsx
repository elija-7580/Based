// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Durchsicht vom 26.12.2026, mittlere Befunde: Getipptes und Einstellungen gehen nicht still verloren, und nichts wird
// doppelt oder unbemerkt gelöscht. Die Nummern stehen im Entwicklungslog.
import type React from "react";
import type { AgentSnapshot } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";

const server = vi.hoisted(() => ({ url: "https://test.invalid", token: "example" }));
const api = vi.hoisted(() => ({ rules: [] as object[], retention: vi.fn(), save: vi.fn() }));
vi.mock("./storage.js", async (original) => ({ ...(await original<object>()), syncConfig: { get: () => server, subscribe: () => () => {} } }));
vi.mock("../home/BackgroundWork.js", () => ({ workspaceAPI: async (_: unknown, route: string) => (route.endsWith("roots") ? { roots: [] } : { rules: api.rules }) }));
vi.mock("./activityLog.js", async (original) => ({ ...(await original<object>()), readRetention: api.retention, saveRetention: api.save }));
vi.mock("../components/ModelState.js", () => ({ ModelState: () => null }));
vi.mock("../chat/AiSettingsSection.js", async (original) => ({ ...(await original<object>()), AiSettingsSection: () => null }));
vi.mock("../team/DevicePicker.js", () => ({ DevicePicker: () => null }));
const { TriageSettings } = await import("../inbox/TriageSettings.js");
const { pastedFile } = await import("../inbox/pastedFile.js");
const { ActivityRetention } = await import("../screens/settings/ActivityRetention.js");
const { MemoryView } = await import("../team/MemoryView.js");
const { RoutineEditor } = await import("../team/RoutineEditor.js");
const { AgentSettingsSection } = await import("../tasks/AgentSettingsSection.js");
const { PrivacySection } = await import("../brain/BrainSettings.js");
const { brainSettings } = await import("../brain/settings.js");
const { AddEntryDialog } = await import("../customers/parts.js");
const { AiConfig } = await import("../chat/aiConfig.js");

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let host: HTMLElement, root: Root;
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = () => {};
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); Object.assign(proto, { showModal, close }); vi.unstubAllGlobals(); });
const render = (el: React.ReactElement) => flushSync(() => root.render(el));
const settle = () => new Promise((r) => setTimeout(r, 10));
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim().startsWith(label) && !b.closest("dialog:not([open])")).at(-1);
const press = (label: string) => flushSync(() => button(label)!.click());
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (label: string) => {
  const named = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label));
  return (document.querySelector(`[aria-label="${label}"]`) ?? (named && document.getElementById(named.htmlFor))) as HTMLInputElement | HTMLTextAreaElement;
};

it("C01-2: aus einer Tabelle eingefügt zählt der Text, eine kopierte Datei und ein Bildschirmfoto bleiben Dateien", () => {
  const pasted = (name: string, mime: string, text: string) => pastedFile({ files: [new File(["x"], name, { type: mime })] as unknown as FileList, getData: () => text })?.name;
  expect(pasted("image.png", "image/png", "Name\tSum\nAnn\t3")).toBeUndefined();
  expect(pasted("image.png", "image/png", "")).toBe("image.png");
  expect(pasted("trip.png", "image/png", "trip.png")).toBe("trip.png");
  expect(pasted("offer.pdf", "application/pdf", "something")).toBe("offer.pdf");
  expect(pasted("trip.png", "image/png", "/Users/ann/My trips/trip.png")).toBe("trip.png");
  // Ein Satz, der den Namen nur nennt, ist Text (E1-006)
  expect(pasted("image.png", "image/png", "Bitte prüfen: image.png\nFrist Freitag")).toBeUndefined();
  expect(pasted("image.png", "image/png", "Bitte prüfen: image.png")).toBeUndefined();
});

it("C01-7: Zusammenfassungen ausschalten fragt nach, wenn dabei Ablage-Regeln gelöscht würden", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (init.method === "POST") sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ available: true, enabled: init.method !== "POST", model: "m" }));
  });
  api.rules = [{ category: "Invoice", folder: "A", active: true }, { category: "Contract", folder: "B", active: true }];
  const state = { status: { state: "synced" } } as unknown as ShellState;
  render(<TriageSettings client={{} as StoreClient} state={state} />);
  await vi.waitFor(() => expect(host.textContent).toContain("Contract"));
  const off = () => flushSync(() => host.querySelector<HTMLButtonElement>('[aria-label="Turn off capture summaries"]')!.click());
  off();
  expect(document.body.textContent).toContain("also removes your 2 automatic filing rules");
  press("Cancel");
  await settle();
  expect(sent).toEqual([]);
  off();
  flushSync(() => [...document.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find((b) => b.textContent?.trim().startsWith("Turn off"))!.click());
  await vi.waitFor(() => expect(sent).toEqual([{ enabled: false, model: "m" }]));
});

it("C02-14: „Saved“ steht nur neben gespeicherten Regeln", async () => {
  const main = { permissions: { rules: "", mode: "ask" }, writeScope: undefined };
  const snap = { main, schedules: [], agents: [], squads: [], runs: [], projects: [], plans: [], tasks: [], spentEUR: 0 };
  const agents = vi.fn(async () => undefined);
  const client = { agents, subscribe: () => () => {}, getState: () => ({ agents: snap }) } as unknown as StoreClient;
  render(<AgentSettingsSection {...({ client, state: { ready: true, agents: snap, status: { state: "readonly" }, titles: new Map() }, navigate: () => {} } as unknown as React.ComponentProps<typeof AgentSettingsSection>)} />);
  await settle();
  const status = () => host.querySelector('[data-testid="agent-settings-status"]')?.textContent;
  press("Save");
  await vi.waitFor(() => expect(status()).toBe("Saved"));
  type(field("Rules"), "deny based.create_page");
  expect(status()).toBeUndefined();
});

it("C03-9: zwei Fenster überschreiben einander die KI-Einstellungen nicht", async () => {
  const secrets = () => ({ hasSecret: async () => false }) as never;
  const a = new AiConfig({ storage: localStorage, secrets }), b = new AiConfig({ storage: localStorage, secrets });
  a.setPermission("ask");
  const [key, newValue] = Object.entries({ ...localStorage }).find(([, v]) => String(v).includes('"permission":"ask"'))!;
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: String(newValue), storageArea: localStorage }));
  expect(b.getState().settings.permission).toBe("ask");
  b.setCompute("low" as never);
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ permission: "ask", compute: "low" });
});

it("C04-4: ein Name zum Schwärzen gilt, ohne das Feld zu verlassen", () => {
  render(<PrivacySection {...({ client: { request: async () => [], brain: async () => [] } } as unknown as React.ComponentProps<typeof PrivacySection>)} />);
  type(field("Names to redact"), "Ann Lee\n");
  expect(brainSettings().getState().redact.names).toEqual(["Ann Lee"]);
  expect(field("Names to redact").value).toBe("Ann Lee\n");
});

it("C05-6: zweimal kurz hintereinander speichern legt eine Routine an", async () => {
  const agents = vi.fn(() => new Promise(() => {}));
  const state = { outline: { nodes: {} }, titles: new Map(), agents: undefined };
  const client = { subscribe: () => () => {}, getState: () => state, agents } as unknown as StoreClient;
  const snap = { plans: [], runs: [], agents: [], squads: [], projects: [], schedules: [], tasks: [] } as unknown as AgentSnapshot;
  render(<RoutineEditor client={client} snap={snap} onClose={() => {}} onNavigate={() => {}} preset={{ name: "Brief", prompt: "Write it", when: "daily 07:00" } as never} />);
  await settle();
  const save = button("Create routine")!;
  agents.mockClear();
  save.click();
  save.click();
  await settle();
  expect(agents).toHaveBeenCalledTimes(1);
});

it("C05-8: eine andere Erinnerung anheften schließt die angefangene Änderung nicht", async () => {
  const entry = (id: string, title: string) => ({ id, title, kind: "fact", by: "main", body: "", pinned: false, updatedAt: 0, createdAt: 0, edit: { id, title, paragraphs: [] } });
  const second = entry("b", "Second");
  const command = vi.fn(async () => { second.pinned = true; });
  const request = async (q: { type: string }) => q.type === "brain" ? [entry("a", "First"), { ...second }] : { allowed: false, model: "unavailable" };
  const client = { command, request, modelProgress: new Set() } as unknown as StoreClient;
  render(<MemoryView client={client} snap={undefined} onShowAll={() => {}} onNavigate={() => {}} />);
  await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="team-memory-row"]')).toHaveLength(2));
  const row = (title: string) => host.querySelector<HTMLElement>(`[data-testid="team-memory-row"][aria-label="${title}"]`)!;
  const inside = (title: string, label: string) => flushSync(() => [...row(title).querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label))!.click());
  inside("First", "Edit");
  type(field("Memory title"), "First, better");
  inside("Second", "Pin");
  expect(command).toHaveBeenCalledExactlyOnceWith({ op: "favorite", ids: ["b"], on: true });
  await vi.waitFor(() => expect(row("Second").textContent).toContain("Unpin"));
  expect(host.querySelector('[data-testid="team-memory-row"]')).toBe(row("Second"));
  expect(field("Memory title").value).toBe("First, better");
});

it("C08-7: eine Person aus der eigenen Datenbank bekommt den wahren Grund genannt", async () => {
  const customers = vi.fn();
  const data = { companies: [], people: [{ id: "p", name: "Ann", archived: false, source: "My people" }], pipelines: [] };
  render(<AddEntryDialog {...({ client: { customers }, onClose: () => {}, onDone: () => {}, data, pipeline: { id: "x", name: "Sales", tracks: "contact", stages: [] } } as unknown as React.ComponentProps<typeof AddEntryDialog>)} />);
  type(field("Person"), "Ann");
  press("Add person");
  await settle();
  expect(host.textContent).toContain("Ann comes from your own database “My people”. Add them to Customers first.");
  expect(customers).not.toHaveBeenCalled();
});

it("C14-3: solange nicht gezählt ist, lässt sich nicht löschen, und eine gescheiterte Zählung heißt nicht „keine“", async () => {
  let counted!: (v: unknown) => void;
  const now = { years: 0, canChange: true, hasAccount: true };
  api.retention.mockImplementation((_: unknown, count: boolean) => (count ? new Promise((r) => { counted = r; }) : Promise.resolve(now)));
  render(<ActivityRetention server={server as never} onChanged={() => {}} />);
  await vi.waitFor(() => expect(button("Change…")).toBeTruthy());
  press("Change…");
  flushSync(() => document.querySelector<HTMLButtonElement>('[data-testid="retention-years"] button, button[data-testid="retention-years"]')!.click());
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role^=menuitem], [role=option]")].find((o) => o.textContent?.includes("1 year"))!.click());
  const effect = () => document.querySelector('[data-testid="retention-effect"]')!.textContent;
  type(field("Your password"), "secret");
  expect(effect()).toContain("Counting");
  press("Save");
  expect(api.save).not.toHaveBeenCalled();
  counted(undefined);
  await vi.waitFor(() => expect(effect()).toContain("couldn't count"));
  expect(effect()).not.toContain("No entry is that old");
  expect(button("Save and delete")).toBeTruthy();
});
