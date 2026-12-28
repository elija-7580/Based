// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Ein Knopf im Chat gilt dem, was gerade dasteht: nichts Überholtem, nichts Nachgerücktem, und Getipptes geht nicht verloren.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { mountView } from "../test/dom.js";
import type { RequestState } from "../inbox/approval.js";
import type { StoreClient } from "../worker/client.js";
import { AiConfig } from "./aiConfig.js";
import { ArtifactPanel, type Mode } from "./ArtifactPanel.js";
import { SaveSkillDialog } from "./ChatTools.js";
import { ChatRequests } from "./ChatRequests.js";
import { CompareDialog } from "./CompareDialog.js";
import { Controls } from "./ConnectedDevices.js";
import type { ChatController } from "./controller.js";
import { PrivateActions } from "./PrivateActions.js";
import { ProviderEditor } from "./ProviderEditor.js";
import { useState } from "react";

const actions = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("./privateActionsClient.js", () => ({ connectPrivateActions: actions.connect }));

let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  sessionStorage.clear();
});
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });
// React zeichnet über `setImmediate`, das hier echt bleibt: erst zeichnen lassen, dann die Uhr stellen.
const drawn = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const tick = async (ms = 0) => { await drawn(); await vi.advanceTimersByTimeAsync(ms); await drawn(); };
const off = (label: string) => { const b = view!.maybeButton(label); if (!b) throw new Error("No button " + label); return b.disabled || b.getAttribute("aria-disabled") === "true"; };

function store(agents: (msg: { op: string; ids?: string[] }) => Promise<unknown>) {
  let state = { agents: 0, status: { state: "live" }, outline: 0 };
  const listeners = new Set<() => void>();
  return {
    client: { subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); }, getState: () => state, agents } as unknown as StoreClient,
    change: () => flushSync(() => { state = { ...state, agents: state.agents + 1 }; for (const f of listeners) f(); }),
  };
}
const request = (id: string, revision = "1"): RequestState => ({ id, title: id, status: "open", review: { id, revision, tool: "delete_page", input: {}, app: "Agent", question: "delete " + id + "?", effect: "" } as unknown as NonNullable<RequestState["review"]> });

it("Rückfragen: schlägt das Laden fehl, steht das da, und Altes nimmt keine Antwort an", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  let fail = true;
  const { client, change } = store(async () => { if (fail) throw new Error("offline"); return [request("a")]; });
  view = mountView(<ChatRequests client={client} ids={["a"]} live={false} />);
  await tick();
  expect(document.body.textContent).toContain("Couldn’t load the requests");
  fail = false;
  view.press("Try again");
  await tick(1100);
  expect(document.body.textContent).not.toContain("Couldn’t load");
  expect(off("Deny")).toBe(false);
  fail = true;
  change();
  await tick(1100);
  expect(off("Deny")).toBe(true);
});

it("Rückfragen: auch der Wechsel zurück auf eine frühere Fassung sperrt eine Sekunde", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  let revision = "1";
  const { client, change } = store(async () => [request("a", revision)]);
  view = mountView(<ChatRequests client={client} ids={["a"]} live={false} />);
  await tick(1100);
  expect(off("Deny")).toBe(false);
  revision = "2"; change(); await tick(100);
  revision = "1"; change(); await tick(100);
  expect(off("Deny")).toBe(true);
  await tick(1100);
  expect(off("Deny")).toBe(false);
});

it("Rückfragen: gehören die geladenen Zeilen zu einer anderen Antwort, stehen sie nicht da", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const { client } = store((msg) => msg.ids![0] === "a" ? Promise.resolve([request("a")]) : new Promise(() => undefined));
  view = mountView(<ChatRequests client={client} ids={["a"]} live={false} />);
  await tick(1100);
  expect(document.body.textContent).toContain("delete a?");
  view.render(<ChatRequests client={client} ids={["b"]} live={false} />);
  expect(document.body.textContent).not.toContain("delete a?");
});

it("Geräte: die private Eingabe bleibt nach einem Fehler, und ohne Verbindung nimmt nichts einen Klick an", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  let broken = false, offline = false;
  const act = vi.fn(async (_d: string, _a: string, action: { op: string }) => {
    if (offline) throw new Error("offline");
    if (action.op === "status") return { text: JSON.stringify({ stopped: false, platform: "test", sessions: [{ id: "s", origin: "https://one.example", manual: true }], origins: [], apps: [], folders: [], commands: [], vision: false, history: [] }) };
    if (action.op === "manualText" && broken) throw new Error("Action failed.");
    return { text: "" };
  });
  view = mountView(<Controls device="d" agent="chat" connection={{ devices: [], act } as never} />);
  await tick();
  view.type("Private input", "synthetic-secret");
  view.press("Tab");
  await tick();
  expect(view.field("Private input").value).toBe("synthetic-secret");
  broken = true;
  view.press("Insert");
  await tick();
  expect(view.field("Private input").value).toBe("synthetic-secret");
  broken = false;
  view.press("Insert");
  await tick();
  expect(view.field("Private input").value).toBe("");
  offline = true;
  await tick(1100);
  expect(off("Tab")).toBe(true);
  expect(off("Stop access")).toBe(false);
  offline = false;
  await tick(1100);
  expect(off("Tab")).toBe(false);
  expect(document.body.textContent).not.toContain("Could not refresh");
});

const still = { subscribe: () => () => undefined, getState: () => IDLE } as unknown as StoreClient, IDLE = { status: { state: "synced" } };

it("Private Aktionen: verschwindet die gewählte, rückt keine andere unter den Knopf", async () => {
  const action = (id: string) => ({ id, title: id, fields: ["x"], destination: "POST https://api.example/" + id });
  const send = vi.fn();
  let list = [action("one"), action("two")];
  actions.connect.mockImplementation(async () => ({ ownerOrigin: "https://approval.example", catalog: { actions: list }, send }));
  view = mountView(<PrivateActions client={still} />);
  await vi.waitFor(() => expect(view!.maybeButton("Private actions")).toBeTruthy());
  view.press("Private actions");
  await vi.waitFor(() => expect(off("Request action")).toBe(false));
  await drawn();
  list = [action("two")];
  view.press("Refresh");
  expect(off("Request action")).toBe(true);
  await vi.waitFor(() => expect(document.body.textContent).toContain("no longer available"));
  expect(view.maybeButton("Request action")).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it("Skill speichern: zweimal ⌘↵ speichert einmal, und währenddessen gibt es kein Cancel", () => {
  const save = vi.fn(() => new Promise<void>(() => undefined));
  const draft = { name: "Rates", description: "", body: "Do it" };
  view = mountView(<SaveSkillDialog draft={draft} onClose={() => undefined} onSave={save} />);
  const key = () => flushSync(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })); });
  key(); key();
  expect(save).toHaveBeenCalledOnce();
  expect(off("Cancel")).toBe(true);
});

it("Modelle vergleichen: was je Aufruf kostet, ist nicht vorausgewählt", () => {
  const config = new AiConfig({ storage: undefined });
  config.setProvider("ollama", { baseURL: "http://localhost:11434/v1", models: ["local"] });
  config.setProvider("compatible", { baseURL: "https://paid.example/v1", models: ["paid"] });
  view = mountView(<CompareDialog config={config} controller={{ getState: () => ({ chatID: undefined }) } as unknown as ChatController} close={() => undefined} settings={() => undefined} />);
  expect(view.field("ollama/local").checked).toBe(true);
  expect(view.field("compatible/paid").checked).toBe(false);
  expect(document.body.textContent).toContain("Billed separately.");
});

it("Anbieter: gespeicherte Angaben kommen nach, Getipptes bleibt", async () => {
  const config = new AiConfig({ storage: undefined });
  view = mountView(<ProviderEditor config={config} kind="compatible" />);
  flushSync(() => config.setProvider("compatible", { baseURL: "https://one.example/v1", models: ["m"] }));
  await vi.waitFor(() => expect(view!.field("Server").value).toBe("https://one.example/v1"));
  view.type("Server", "https://typed.example/v1");
  flushSync(() => config.setProvider("compatible", { baseURL: "https://two.example/v1", models: ["m"] }));
  await drawn();
  expect(view.field("Server").value).toBe("https://typed.example/v1");
});

function Panel({ client, revise }: { client: StoreClient; revise?: () => boolean }) {
  const [mode, setMode] = useState<Mode>("source");
  return <ArtifactPanel items={[{ source: "<p>one</p>", format: "html", title: "Page" }]} index={0} mode={mode} setMode={setMode} client={client} scope="chat"
    project={false} history={undefined} markdown={(t) => t} choose={() => undefined} close={() => undefined} revise={revise} />;
}

it("Artefakt: ein verworfener Entwurf kommt mit einem Klick zurück, und erneut geöffnet steht die letzte Fassung da", async () => {
  const client = store(async () => undefined).client;
  view = mountView(<Panel client={client} />);
  const edit = () => flushSync(() => document.querySelector<HTMLElement>('[aria-label="Edit source"], [aria-label="Resume draft"]')!.click());
  edit();
  view.type("Edit", "<p>two</p>");
  view.press("Discard edit");
  expect(document.querySelector("code")?.textContent).toBe("<p>one</p>");
  view.press("Undo discard");
  expect(view.field("Edit").value).toBe("<p>two</p>");
  view.press("Save version");
  view.close();
  view = mountView(<Panel client={client} />);
  expect(document.querySelector("code")?.textContent).toBe("<p>two</p>");
  expect(document.body.textContent).toContain("v2 / 2");
});

it("Artefakt: „Ask for changes“ sagt, wenn im Feld schon etwas steht", () => {
  view = mountView(<Panel client={store(async () => undefined).client} revise={() => false} />);
  view.press("Ask for changes");
  expect(document.body.textContent).toContain("already has text");
});
