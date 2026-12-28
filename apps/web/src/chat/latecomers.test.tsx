// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Chat nach Astras Runde 2 (E3, 28.12.2026): Was spät kommt oder scheitert, verdrängt nichts und wird gesagt.
import type { AgentSnapshot, ChatInfo } from "@based/brain";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { AiConfig } from "./aiConfig.js";
import { ArtifactPanel, type Mode } from "./ArtifactPanel.js";
import { ChatSchedule, useScheduleForm } from "./ChatSchedule.js";
import { useSlashMenu } from "./ChatTools.js";
import { ChatHistoryList } from "./ChatView.js";
import { chatToMarkdown } from "./commands.js";
import { PrivateActions } from "./PrivateActions.js";
import { ProviderEditor } from "./ProviderEditor.js";

const actions = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("./privateActionsClient.js", () => ({ connectPrivateActions: actions.connect }));
const vault = vi.hoisted(() => new Map<string, string>());
vi.mock("./artifactStorage.js", async (real) => ({
  ...await real<object>(), artifactKey: async (_scope: string, item: { source: string }) => item.source,
  readArtifact: async (key: string) => vault.get(key), writeArtifact: async (key: string, value?: string) => { if (value === undefined) vault.delete(key); else vault.set(key, value); },
}));

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  sessionStorage.clear();
  vault.clear();
});
afterEach(() => { view?.close(); view = undefined; vi.unstubAllGlobals(); });
const IDLE = { status: { state: "synced" } };
const drawn = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const text = () => document.body.textContent ?? "";
const snap = { agents: [], projects: [], main: { model: "openai/gpt-5" } } as unknown as AgentSnapshot;

function Planner({ client, manage = () => undefined }: { client: StoreClient; manage?: () => void }) {
  const p = useScheduleForm();
  return <>
    {["Task A", "Task B"].map((t) => <button key={t} onClick={() => p.open(t)}>{t}</button>)}
    {p.form ? <ChatSchedule key={p.form.n} client={client} snap={snap} initial={p.form.text} held={p.held} close={p.close} manage={manage} /> : null}
    {p.confirm}
  </>;
}

it("S8-003: „All routines“ fragt, bevor es eine geänderte Aufgabe verwirft", async () => {
  const client = { subscribe: () => () => undefined, agents: vi.fn(), getState: () => IDLE } as unknown as StoreClient, manage = vi.fn();
  view = mountView(<Planner client={client} manage={manage} />);
  const asked = (label: string) => flushSync(() => [...document.querySelectorAll<HTMLElement>("dialog button, [role=alertdialog] button")].find((b) => b.textContent === label)!.click());
  view.press("Task A");
  await drawn();
  view.press("All routines");
  expect(manage).toHaveBeenCalledOnce();
  const area = document.querySelector("textarea")!;
  flushSync(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Compare the numbers"); area.dispatchEvent(new Event("input", { bubbles: true })); });
  view.press("All routines");
  await vi.waitFor(() => expect(text()).toContain("Leave without scheduling?"));
  expect(manage).toHaveBeenCalledOnce();
  asked("Cancel");
  await drawn();
  expect(document.querySelector("textarea")!.value).toBe("Compare the numbers");
  view.press("All routines");
  await vi.waitFor(() => expect(text()).toContain("Leave without scheduling?"));
  asked("Leave");
  expect(manage).toHaveBeenCalledTimes(2);
});

it("E3-016: eine zweite Nachricht planen fragt, bevor es Geändertes ersetzt", async () => {
  const client = { subscribe: () => () => undefined, agents: vi.fn(), getState: () => IDLE } as unknown as StoreClient;
  view = mountView(<Planner client={client} />);
  const task = () => document.querySelector("textarea")!.value;
  view.press("Task A");
  await drawn();
  // Unverändert ersetzt ohne Rückfrage.
  view.press("Task B");
  await drawn();
  expect(task()).toBe("Task B");
  const area = document.querySelector("textarea")!;
  flushSync(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Task B at eleven"); area.dispatchEvent(new Event("input", { bubbles: true })); });
  view.press("Task A");
  await vi.waitFor(() => expect(text()).toContain("Replace the task you’re scheduling?"));
  expect(task()).toBe("Task B at eleven");
  flushSync(() => [...document.querySelectorAll<HTMLElement>("dialog button, [role=alertdialog] button")].find((b) => b.textContent === "Cancel")!.click());
  await drawn();
  expect(task()).toBe("Task B at eleven");
  view.press("Task A");
  await vi.waitFor(() => expect(view!.maybeButton("Replace")).toBeTruthy());
  view.press("Replace");
  await vi.waitFor(() => expect(task()).toBe("Task A"));
});

it("E3-024: noch nicht geladene Chats sind nicht „No chats yet.“, und nach einem Fehler geht es noch einmal", () => {
  const client = { subscribe: () => () => undefined, getState: () => IDLE } as unknown as StoreClient, retry = vi.fn();
  const list = (chats: ChatInfo[], state?: { retry?: () => void }) => <ChatHistoryList client={client} chats={chats} list={state} current={undefined} onOpen={() => undefined} />;
  view = mountView(list([], {}));
  expect(text()).toContain("Loading chats…");
  expect(text()).not.toContain("No chats yet.");
  view.render(list([], { retry }));
  expect(text()).not.toContain("No chats yet.");
  view.press("Retry");
  expect(retry).toHaveBeenCalledOnce();
  view.render(list([]));
  expect(text()).toContain("No chats yet.");
});

it("E3-025: private Aktionen kommen nach, sobald die Verbindung wieder da ist", async () => {
  let state = { status: { state: "offline" } };
  const listeners = new Set<() => void>();
  const client = { subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); }, getState: () => state } as unknown as StoreClient;
  actions.connect.mockRejectedValue(new Error("offline"));
  view = mountView(<PrivateActions client={client} />);
  await drawn();
  expect(view.maybeButton("Private actions")).toBeUndefined();
  actions.connect.mockResolvedValue({ ownerOrigin: "https://approval.example", catalog: { actions: [{ id: "one", title: "one", fields: [], destination: "POST https://api.example" }] }, send: vi.fn() });
  flushSync(() => { state = { status: { state: "live" } }; for (const f of listeners) f(); });
  await vi.waitFor(() => expect(view!.maybeButton("Private actions")).toBeTruthy());
});

it("E3-027: Escape schließt das Befehlsmenü nur für den Text, der da steht", () => {
  let menu!: ReturnType<typeof useSlashMenu>;
  const Menu = ({ draft }: { draft: string }) => { menu = useSlashMenu(draft); return null; };
  view = mountView(<Menu draft="/" />);
  expect(menu.items.length).toBeGreaterThan(0);
  flushSync(() => menu.dismiss());
  expect(menu.items).toEqual([]);
  view.render(<Menu draft="" />);
  view.render(<Menu draft="/" />);
  expect(menu.items.length).toBeGreaterThan(0);
});

it("E3-031: der Export lässt Leerzeilen in Nachrichten und Code stehen", () => {
  const code = "```\nA\n\n\nB\n```";
  expect(chatToMarkdown("Chat", [{ type: "userMessage", text: code }, { type: "text", text: code }, { type: "result", text: "", isError: false }]).split(code)).toHaveLength(3);
});

it("E3-013: ein neu eingetragener Schlüssel behält die feste Wahl", async () => {
  const data = new Map<string, string>(), secrets = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } as unknown as Storage;
  const vaultOf = { getSecret: async (k: string) => secrets.get(k), setSecret: async (k: string, v?: string) => { if (v === undefined) secrets.delete(k); else secrets.set(k, v); } };
  const config = new AiConfig({ storage, secrets: () => vaultOf } as never);
  await config.saveProvider("anthropic", { baseURL: config.getState().settings.providers.anthropic.baseURL, models: ["claude-a"] }, "synthetic-a");
  await config.saveProvider("openai", { baseURL: config.getState().settings.providers.openai.baseURL, models: ["gpt-b"] }, "synthetic-b");
  config.setModel("openai/gpt-b");
  await config.setKey("openai", "");
  await config.saveProvider("openai", config.getState().settings.providers.openai, "synthetic-c");
  expect(config.getState().settings.model).toBe("openai/gpt-b");
});

function windows() {
  const data = new Map<string, string>();
  let full = false;
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error("QuotaExceededError"); data.set(k, v); } } as unknown as Storage;
  return { open: () => new AiConfig({ storage }), fill: () => { full = true; } };
}

it("E3-014: zwei Fenster überschreiben sich nur, was sie selbst geändert haben", () => {
  const w = windows(), a = w.open();
  a.setProvider("ollama", { models: ["one", "two"] });
  a.setPermission("free");
  const b = w.open();
  a.setPermission("askEdits");
  b.setModel("ollama/two");
  const now = w.open().getState().settings;
  expect(now).toMatchObject({ permission: "askEdits", model: "ollama/two" });
  expect(b.getState().settings.permission).toBe("askEdits");
});

it("E3-015: nur die Modelle zu ändern stellt keine alte Adresse wieder her", async () => {
  const w = windows(), config = w.open();
  config.setProvider("ollama", { baseURL: "http://localhost:11434/v1", models: ["m1"] });
  view = mountView(<ProviderEditor config={config} kind="ollama" />);
  view.press(/enter model IDs/i);
  view.type("Models", "m2");
  flushSync(() => config.setProvider("ollama", { baseURL: "http://localhost:11435/v1" }));
  await drawn();
  expect(view.field("Server").value).toBe("http://localhost:11435/v1");
  view.press("Save");
  await vi.waitFor(() => expect(w.open().getState().settings.providers.ollama).toEqual({ baseURL: "http://localhost:11435/v1", models: ["m2"] }));
});

it("E3-030: nimmt das Gerät nichts mehr auf, steht nicht „Saved“ da", async () => {
  const w = windows(), config = w.open();
  config.setProvider("ollama", { baseURL: "http://localhost:11434/v1", models: ["m1"] });
  view = mountView(<ProviderEditor config={config} kind="ollama" />);
  view.press(/enter model IDs/i);
  view.type("Models", "m2");
  w.fill();
  view.press("Save");
  await vi.waitFor(() => expect(text()).toContain("Used until you close Based."));
});

const ID = "11111111-1111-4111-8111-111111111111";
function Panel({ client }: { client: StoreClient }) {
  const [mode, setMode] = useState<Mode>("source");
  return <ArtifactPanel items={[{ source: "<p>one</p>", format: "html", title: "Page" }]} index={0} mode={mode} setMode={setMode} client={client} scope="chat"
    project={false} history={undefined} markdown={(t) => t} choose={() => undefined} close={() => undefined} revise={undefined} />;
}
const panelClient = (chatTool: (name: string, input: { markdown?: string }) => Promise<{ text: string }>) => ({
  subscribe: () => () => undefined, getState: () => IDLE, chatTool,
  pageInfo: async () => ({ [ID]: { kind: "page" } }),
}) as unknown as StoreClient;
const feedback = async () => {
  await vi.waitFor(() => expect(view!.maybeButton("Open page")).toBeTruthy());
  flushSync(() => document.querySelector<HTMLElement>('[aria-label="Artifact actions"]')!.click());
  const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent!.includes("Add feedback to page"))!;
  flushSync(() => { row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); row.click(); });
};

it("E3-004, E3-017: Rückmeldung zur Seite bleibt, bis genau sie dort steht, auch über das Schließen hinweg", async () => {
  vault.set("<p>one</p>:page", ID);
  let done = (_: { text: string }) => {};
  const sent: string[] = [];
  const client = panelClient((_name, input) => { sent.push(JSON.stringify(input)); return new Promise((r) => { done = r; }); });
  view = mountView(<Panel client={client} />);
  await feedback();
  view.type("Feedback on the saved page", "Check the price");
  view.close();
  view = mountView(<Panel client={client} />);
  await vi.waitFor(() => expect(view!.maybeField("Feedback on the saved page")?.value).toBe("Check the price"));
  view.press("Add feedback");
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  view.type("Feedback on the saved page", "Check the price and the date");
  done({ text: "ok" });
  await vi.waitFor(() => expect(text()).toContain("Feedback added to the saved page."));
  expect(sent[0]).toContain("Check the price");
  expect(sent[0]).not.toContain("the date");
  expect(view.field("Feedback on the saved page").value).toBe("Check the price and the date");
});

it("E3-018: wer während des Speicherns schließt und wieder öffnet, legt keine zweite Seite an", async () => {
  let done = (_: { text: string }) => {};
  const tool = vi.fn(() => new Promise<{ text: string }>((r) => { done = r; })), client = panelClient(tool);
  const ready = () => vi.waitFor(() => { const b = view!.maybeButton("Save as page"); expect(b && !b.disabled && b.getAttribute("aria-disabled") !== "true").toBe(true); });
  view = mountView(<Panel client={client} />);
  await ready();
  view.press("Save as page");
  await vi.waitFor(() => expect(tool).toHaveBeenCalledOnce());
  view.close();
  view = mountView(<Panel client={client} />);
  await new Promise((r) => setTimeout(r, 30));
  view.maybeButton("Save as page")?.click();
  done({ text: "Created (id: " + ID + ")" });
  await vi.waitFor(() => expect(view!.maybeButton("Open page")).toBeTruthy());
  expect(tool).toHaveBeenCalledOnce();
});
