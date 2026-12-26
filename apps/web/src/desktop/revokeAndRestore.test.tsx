// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Was sich nicht zurücknehmen lässt: Zugang widerrufen fragt genau einmal und meldet ein Scheitern, ein Backup kommt
// nur aus dem Ordner und dem Stand zurück, nach dem gefragt wurde.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { ConnectAIAppsDialog } from "./AIAppsSection.js";
import { AnywherePanel } from "./AnywherePanel.js";
import { BackupsGroup } from "./BackupsGroup.js";
import { CloudFoldersGroup } from "./CloudFoldersGroup.js";
import { localServer } from "./localServer.js";
import { TailnetGroup } from "./TailnetGroup.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";

const ls = localServer();
type State = ReturnType<typeof ls.getState>;
const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let view: ReturnType<typeof mountView>;
let state: State;
const update = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; update.forEach((f) => f()); };

beforeEach(() => {
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  state = { ...ls.getState(), status: "running", url: "http://127.0.0.1:1", tailnet: false };
  vi.spyOn(ls, "getState").mockImplementation(() => state);
  vi.spyOn(ls, "subscribe").mockImplementation((f) => { update.add(f); return () => { update.delete(f); }; });
});
afterEach(() => { view.close(); update.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Object.assign(proto, { showModal, close }); });

const byName = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name);
const dialog = () => document.querySelector<HTMLElement>("[role=alertdialog][open], dialog[open][role=alertdialog]");
const inDialog = (label: string) => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!.click();
const text = () => document.body.textContent ?? "";

test("lokales Gerät: Abbrechen schickt nichts, ein Fehler bleibt sichtbar und das Gerät in der Liste", async () => {
  vi.spyOn(ls, "devices").mockResolvedValue([{ id: "p1", name: "Old phone", createdAt: 1 }]);
  const remove = vi.spyOn(ls, "removeDevice").mockRejectedValue(new Error("403"));
  view = mountView(<TailnetGroup />);
  await vi.waitFor(() => expect(byName("Revoke Old phone")).toBeTruthy());
  byName("Revoke Old phone")!.click();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Old phone will lose server access"));
  inDialog("Cancel");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(remove).not.toHaveBeenCalled();
  byName("Revoke Old phone")!.click();
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  inDialog("Revoke");
  await vi.waitFor(() => expect(text()).toContain("Could not revoke access for Old phone"));
  expect(remove).toHaveBeenCalledExactlyOnceWith("p1");
  expect(byName("Revoke Old phone")).toBeTruthy();
});

test("lokaler Server: ein abgelehntes Widerrufen und eine abgelehnte Liste sind Fehler", async () => {
  vi.restoreAllMocks();
  view = mountView(null);
  const real = ls as unknown as { state: State; token: () => Promise<string> };
  const before = real.state;
  real.token = async () => "synthetic";
  try {
    real.state = { ...before, url: "" } as State;
    await expect(ls.removeDevice("x")).rejects.toThrow("isn't running");
    real.state = { ...before, url: "http://127.0.0.1:1" } as State;
    for (const status of [403, 500]) {
      vi.stubGlobal("fetch", async () => new Response("{}", { status }));
      await expect(ls.removeDevice("x")).rejects.toThrow(String(status));
      await expect(ls.devices()).rejects.toThrow(String(status));
    }
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    await expect(ls.removeDevice("x")).resolves.toBeUndefined();
  } finally { real.state = before; }
});

test("KI-Apps: dieses Gerät kann sich nicht selbst widerrufen, andere fragen vorher", async () => {
  const cfg = { url: "https://demo.example", token: "synthetic" };
  vi.spyOn(syncConfig, "get").mockReturnValue(cfg);
  const deleted: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "DELETE") { deleted.push(url); return Response.json({ ok: true }); }
    return Response.json(url.endsWith("/commands") ? { commands: [] } : { current: "me", devices: [
      { id: "me", name: "This laptop", createdAt: 1 }, { id: "owner2", name: "Other laptop", createdAt: 1 }, { id: "mcp-1", name: "Codex", scope: "mcp", createdAt: 1 }] });
  });
  view = mountView(<ConnectAIAppsDialog open initialTarget="server" onClose={() => undefined} onOpenSync={() => undefined} />);
  await vi.waitFor(() => expect(byName("Revoke Codex")).toBeTruthy());
  expect(byName("Revoke This laptop")).toBeUndefined();
  byName("Revoke Other laptop")!.click();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("owner access"));
  inDialog("Cancel");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(deleted).toEqual([]);
  byName("Revoke Codex")!.click();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("must be set up again"));
  inDialog("Revoke");
  await vi.waitFor(() => expect(deleted).toEqual(["https://demo.example/devices/mcp-1"]));
});

function backups() {
  const previews = new Map<string, () => void>();
  vi.spyOn(ls, "backups").mockResolvedValue({ dir: "/b", snapshots: [{ name: "a", at: 1_000_000 }, { name: "b", at: 900_000_000 }] });
  vi.spyOn(ls, "backupPreview").mockImplementation((name) => new Promise((done) => { previews.set(name, () => done({ pages: { added: name === "a" ? 1 : 7, changed: 0, removed: 0 } })); }));
  const restore = vi.spyOn(ls, "backupRestore").mockResolvedValue({ pages: { added: 0, changed: 0, removed: 0 } });
  view = mountView(<BackupsGroup />);
  const row = (n: number) => [...document.querySelectorAll<HTMLButtonElement>("[data-testid=backup-list] button")].filter((b) => b.textContent?.includes("Restore"))[n]!;
  return { previews, restore, row };
}

test("Backups: eine späte Vorschau ersetzt die zuletzt verlangte nicht", async () => {
  const { previews, restore, row } = backups();
  await vi.waitFor(() => expect(row(1)).toBeTruthy());
  row(0).click(); row(1).click();
  previews.get("b")!();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("7 pages come back"));
  previews.get("a")!();
  await new Promise((r) => setTimeout(r, 20));
  expect(dialog()?.textContent).toContain("7 pages come back");
  inDialog("Restore");
  // Vor dem Zurückholen wird die Vorschau noch einmal verglichen.
  await vi.waitFor(() => expect(ls.backupPreview).toHaveBeenCalledTimes(3));
  previews.get("b")!();
  await vi.waitFor(() => expect(restore).toHaveBeenCalledExactlyOnceWith("b"));
});

test("Backups: anderer Ordner nach der Frage – nichts wird zurückgeholt", async () => {
  const { previews, restore, row } = backups();
  await vi.waitFor(() => expect(row(0)).toBeTruthy());
  row(0).click();
  previews.get("a")!();
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  set({ backupDir: "/other" });
  // Die Frage galt dem alten Ordner und schließt sich; danach ist neu zu wählen.
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await new Promise((r) => setTimeout(r, 20));
  expect(restore).not.toHaveBeenCalled();
});

test("Verbundener Ordner: die Wahl der Agenten kommt an, auch wenn die Liste inzwischen neu gelesen wurde", async () => {
  const folders = () => [{ provider: "icloud" as const, path: "/Demo", approval: "x" }];
  state = { ...state, cloudFolders: folders() };
  const save = vi.spyOn(ls, "setCloudFolders").mockResolvedValue();
  vi.spyOn(ls, "availableCloudFolders").mockResolvedValue({ roots: [] });
  view = mountView(<CloudFoldersGroup client={{ agentSnapshot: async () => ({ agents: [] }) } as unknown as StoreClient} />);
  view.press("Server agents · 0");
  await vi.waitFor(() => document.querySelector<HTMLElement>('dialog [role="checkbox"], dialog input[type="checkbox"]')!.click());
  set({ cloudFolders: folders() });
  await vi.waitFor(() => view.press("Save and restart"));
  await vi.waitFor(() => expect(save.mock.calls[0]![0][0]!.backgroundAgents).toHaveLength(1));
});

test("Überall schreiben: Enter auf „Try again“ versucht es noch einmal und fügt nichts ein", async () => {
  let answer: (a: { id: string; text: string }) => void = () => undefined;
  const bridge = { context: async () => ({ app: "Demo", title: "", text: "", selection: "", secure: false, needs_access: false }), onOpen: async () => () => undefined, onAnswer: async (f: typeof answer) => { answer = f; return () => undefined; },
    ask: vi.fn(async (_: { id: string }) => undefined), insert: vi.fn(async () => true), hide: vi.fn(), cancel: vi.fn(), access: vi.fn() };
  view = mountView(<AnywherePanel bridge={bridge as never} />);
  await vi.waitFor(() => expect(document.querySelector("textarea, input")).toBeTruthy());
  const box = document.querySelector<HTMLTextAreaElement>("textarea, input")!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")!.set!.call(box, "Shorter");
  box.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  view.key(box, { key: "Enter" });
  await vi.waitFor(() => expect(bridge.ask).toHaveBeenCalledOnce());
  answer({ id: bridge.ask.mock.calls[0]![0].id, text: "Result" });
  await vi.waitFor(() => expect(view.maybeButton("Try again")).toBeTruthy());
  view.key(view.maybeButton("Try again")!, { key: "Enter" });
  expect(bridge.insert).not.toHaveBeenCalled();
  view.key(document.body, { key: "Enter" });
  expect(bridge.insert).toHaveBeenCalledExactlyOnceWith("Result");
});

test("Backups: wechselt der Server, während vor dem Zurückholen noch einmal gefragt wird, geschieht nichts", async () => {
  const { previews, restore, row } = backups();
  await vi.waitFor(() => expect(row(0)).toBeTruthy());
  row(0).click();
  previews.get("a")!();
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  inDialog("Restore");
  await vi.waitFor(() => expect(ls.backupPreview).toHaveBeenCalledTimes(2));
  set({ url: "http://127.0.0.1:2" });
  previews.get("a")!();
  await vi.waitFor(() => expect(text()).toContain("The local server changed. Nothing was restored."));
  expect(restore).not.toHaveBeenCalled();
});

test.each([["bdo_synthetic", false], ["main-token", true]])("KI-Apps: sagt der Server nicht, welches Gerät dieses ist, lassen sich mit %s Geräte widerrufen: %s", async (token, allowed) => {
  vi.spyOn(syncConfig, "get").mockReturnValue({ url: "https://demo.example", token });
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/commands") ? { commands: [] } : { devices: [
    { id: "me", name: "This laptop", createdAt: 1 }, { id: "mcp-1", name: "Codex", scope: "mcp", createdAt: 1 }] }));
  view = mountView(<ConnectAIAppsDialog open initialTarget="server" onClose={() => undefined} onOpenSync={() => undefined} />);
  await vi.waitFor(() => expect(byName("Revoke Codex")).toBeTruthy());
  expect(!!byName("Revoke This laptop")).toBe(allowed);
  expect(text().includes("does not say which device is this one")).toBe(!allowed);
});
