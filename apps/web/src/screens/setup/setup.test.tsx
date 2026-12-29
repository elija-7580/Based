// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht des Einstiegs (E14, 27.12.2026): späte Antworten treffen nur ihr eigenes Formular, nichts geht still verloren.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../../test/dom.js";
import type { StoreClient } from "../../worker/client.js";
import type { SetupProps } from "../AiSetup.js";
import { AppsStep } from "./AppsStep.js";
import { ContextStep } from "./ContextStep.js";
import { ModelsStep } from "./ModelsStep.js";
import { TeamStep } from "./TeamStep.js";

const later = <T,>() => { let done!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((a, b) => { done = a; fail = b; }); return { p, done, fail }; };
const h = vi.hoisted(() => ({
  importMemories: vi.fn(), memories: vi.fn(async () => [] as unknown[]), call: vi.fn(), copy: vi.fn(async () => true), ai: vi.fn(), hire: vi.fn(),
  state: { loaded: true, settings: { providers: { claude: { models: [] }, chatgpt: { models: [] } } } } as Record<string, unknown>, models: [] as { ref: string; kind: string; usable: boolean }[], first: { step: "team" },
}));
vi.mock("../../brain/client.js", () => ({ BrainClient: class { memories = h.memories; importMemories = h.importMemories; } }));
vi.mock("../../shell/copyText.js", () => ({ copyText: h.copy }));
vi.mock("../../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => false, set: h.ai, subscribe: () => () => undefined } }));
vi.mock("../../shell/firstRun.js", () => ({ firstRun: { get: () => h.first } }));
vi.mock("../../shell/pageUndo.js", async (load) => ({ ...(await load<object>()), runUndoableResult: h.hire }));
vi.mock("../../shell/storage.js", async (load) => ({ ...(await load<object>()), syncConfig: { subscribe: () => () => undefined, get: () => h.state.sync } }));
vi.mock("../../desktop/AIAppsSection.js", async (load) => ({ ...(await load<object>()), serverCall: h.call }));
vi.mock("./useMacServer.js", () => ({ useMacServer: () => ({ offered: false, syncsHere: false, busy: false }) }));
vi.mock("../../chat/ModelPicker.js", () => ({ ModelPicker: () => null }));
vi.mock("../../chat/ProviderEditor.js", () => ({ ProviderEditor: (p: { onDone: () => void; onCancel: () => void }) => <><button onClick={p.onDone}>Saved key</button><button onClick={p.onCancel}>Dismiss</button></> }));
vi.mock("../../chat/aiConfig.js", async (load) => ({ ...(await load<object>()), aiConfig: () => ({
  subscribe: () => () => undefined, getState: () => h.state, load: async () => undefined, refreshProviders: async () => undefined, codingClient: () => undefined,
  models: () => h.models, taskModel: () => undefined, activeModel: () => h.models[0],
}) }));

const base = () => {
  const client = { subscribe: () => () => undefined, getState: () => STATE, agentSnapshot: async () => ({}), agents: vi.fn(async () => undefined) };
  return { client: client as unknown as StoreClient, steps: ["models", "team", "context", "apps", "start"], next: vi.fn(), back: vi.fn(), skip: vi.fn(), onNavigate: vi.fn(), onImport: vi.fn() } as unknown as SetupProps & { next: ReturnType<typeof vi.fn>; back: ReturnType<typeof vi.fn> };
};
const STATE = { agents: { agents: [], squads: [], projects: [], main: {} } };
const settle = () => new Promise((r) => setTimeout(r, 15));
const click = (el: HTMLElement) => flushSync(() => el.click());
let view: ReturnType<typeof mountView>;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  sessionStorage.clear();
  h.models = [];
  delete h.state.sync;
  h.memories.mockResolvedValue([]);
});
afterEach(() => { view.close(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
const list = (...facts: string[]) => "Name: ChatGPT\n" + facts.map((f) => `- ${f}`).join("\n");
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);

it("E14-001: solange die Liste gespeichert wird, führt nichts zurück; danach ist das Feld leer", async () => {
  const p = base(), saving = later<number>();
  h.importMemories.mockReturnValue(saving.p);
  view = mountView(<ContextStep {...p} />);
  await settle();
  view.type("Answer", list("Likes tea", "Plans on Sunday"));
  view.press(/^Look at/);
  view.press(/^Save/);
  expect(button("Back")!.disabled).toBe(true);
  view.key(document.querySelector(".tour-next button")!, { key: "ArrowLeft" });
  expect(document.querySelector("[data-testid=setup-facts]")).not.toBeNull();
  saving.done(2);
  await settle();
  expect(view.field("Answer").value).toBe("");
});

it("E14-013: Weggelassenes bleibt weggelassen, wenn man nur eine andere Zeile berichtigt", async () => {
  view = mountView(<ContextStep {...base()} />);
  await settle();
  view.type("Answer", list("Likes tee", "Plans on Sunday"));
  view.press(/^Look at/);
  click(button("Leave out: Plans on Sunday")!);
  view.press("Back");
  view.type("Answer", list("Likes tea", "Plans on Sunday"));
  view.press(/^Look at/);
  expect(button("Keep: Plans on Sunday")).toBeDefined();
  expect(button("Leave out: Likes tea")).toBeDefined();
});

it("E14-009, E14-034: „Hire this team“ blättert nur in dem Formular weiter, das gespeichert hat; ← auf „Ask“ tut nichts", async () => {
  h.models = [{ ref: "m/1", kind: "mistral", usable: true }];
  const p = base(), saving = later<{ value: unknown }>();
  h.hire.mockReturnValue(saving.p);
  view = mountView(<TeamStep key="a" {...p} />);
  await settle();
  view.type("Tell your main agent", "Kundentermine");
  view.key(button("Ask the main agent")!, { key: "ArrowLeft" });
  expect(p.back).not.toHaveBeenCalled();
  view.press("Hire this team");
  expect(button("Back")!.disabled).toBe(true);
  view.render(<TeamStep key="b" {...p} />);
  view.type("Tell your main agent", "Kundentermine");
  saving.done({ value: { agentIDs: ["1", "2", "3", "4"] } });
  await settle();
  expect(p.next).not.toHaveBeenCalled();
  expect(view.field("Tell your main agent").value).toBe("Kundentermine");
  view.key(button("Back")!, { key: "ArrowLeft" });
  expect(p.back).toHaveBeenCalledOnce();
});

it("E14-010: ein geöffnetes und wieder geschlossenes Formular schaltet AI nicht ein, ein gesichertes schon", async () => {
  h.models = [{ ref: "openai/1", kind: "openai", usable: true }];
  view = mountView(<ModelsStep {...base()} />);
  await settle();
  click(button("Add key for Mistral")!);
  click(button("Dismiss")!);
  await settle();
  expect(h.ai).not.toHaveBeenCalled();
  click(button("Add key for Mistral")!);
  h.models = [...h.models, { ref: "mistral/1", kind: "mistral", usable: true }];
  click(button("Saved key")!);
  await settle();
  expect(h.ai).toHaveBeenCalledWith(true);
});

/** Server mit Geräteliste; `made` zählt die ausgestellten Zugänge. */
function server() {
  h.state.sync = { url: "https://sync.example", token: "bdo_x" };
  const devices: { id: string; name: string; scope: string; lastSeenAt?: number }[] = [], log: string[] = [];
  let fail = false, made = 0;
  h.call.mockImplementation(async (_t: unknown, method: string, path: string, body?: { name: string }) => {
    log.push(`${method} ${path}`);
    if (path === "/devices/mcp/commands") return { commands: [] };
    if (method === "GET") return { devices: devices.map((d) => ({ ...d })) };
    if (method === "DELETE") { devices.splice(devices.findIndex((d) => path.endsWith(d.id)), 1); return {}; }
    if (fail) throw new Error("offline");
    const id = `d${++made}`;
    devices.push({ id, name: body!.name, scope: "mcp" });
    return { token: `bdm_${id}`, device: { id } };
  });
  return { devices, log, fail: (on: boolean) => { fail = on; } };
}
const row = () => document.querySelector("[data-testid=setup-app-claude-code]")!;

it("E14-011: „New setup“ nimmt den alten Zugang erst weg, wenn der neue steht, und einen benutzten nie", async () => {
  const s = server();
  view = mountView(<AppsStep {...base()} />);
  await settle();
  click(button("Connect Claude Code")!);
  await settle();
  expect(row().textContent).toContain("bdm_d1");
  s.fail(true);
  click(button("New setup for Claude Code")!);
  await settle();
  expect(s.devices.map((d) => d.id)).toEqual(["d1"]);
  s.fail(false);
  click(button("New setup for Claude Code")!);
  await settle();
  expect(s.devices.map((d) => d.id)).toEqual(["d2"]);
  expect(row().textContent).toContain("bdm_d2");
  s.devices[0]!.lastSeenAt = 5;
  click(button("New setup for Claude Code")!);
  await settle();
  expect(s.devices.map((d) => d.id)).toEqual(["d2"]);
  expect(row().textContent).toContain("Connected");
});

it("E14-020: eine alte Erinnerung heißt nicht „Connected“: der Knopf zum Verbinden bleibt", async () => {
  server();
  h.memories.mockResolvedValue([{ id: "m", title: "Likes tea", app: "Claude Code", createdAt: 1 }]);
  view = mountView(<AppsStep {...base()} />);
  await settle();
  expect(row().textContent).toContain("Likes tea");
  expect(row().textContent).not.toContain("Connected");
  expect(button("Connect Claude Code")).toBeDefined();
});

it("E14-036: eine späte Kopierbestätigung setzt keine alte Anleitung wieder ein", async () => {
  server();
  view = mountView(<AppsStep {...base()} />);
  await settle();
  h.copy.mockResolvedValue(false);
  click(button("Connect Claude Code")!);
  await settle();
  const slow = later<boolean>();
  h.copy.mockReturnValueOnce(slow.p);
  click(button("Copy the setup for Claude Code")!);
  click(button("New setup for Claude Code")!);
  await settle();
  slow.done(true);
  await settle();
  expect(row().textContent).toContain("bdm_d2");
  expect(button("Copy the setup for Claude Code")!.textContent).toBe("Copy");
});
