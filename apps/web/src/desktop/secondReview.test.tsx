// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astra Runde 2, Teil 9 (Mac-Teile): was der Server nicht bestätigt hat, steht nie als erledigt da.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SettingsSectionProps } from "../screens/settings/registry.js";
import { syncConfig } from "../shell/storage.js";
import { later, mount, settle } from "../shell/testDom.js";
import { AddDevice } from "./AddDevice.js";
import { ConnectAIAppsDialog } from "./AIAppsSection.js";
import { AIRequestsSection } from "./AIRequestsSection.js";
import { BackupsGroup } from "./BackupsGroup.js";
import { ICloudGroup } from "./ICloudGroup.js";
import { backupEnv, localServer } from "./localServer.js";
import { SemanticSearchSetup } from "./SemanticSearchSetup.js";
import { WebDevices } from "./TailnetGroup.js";

const ls = localServer();
const local = "http://127.0.0.1:1";
let ui: ReturnType<typeof mount> | undefined;
const text = () => document.body.textContent ?? "";
// React zeichnet über setImmediate: das bleibt echt, nur die Uhren des Codes stehen.
const freeze = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
const tick = async (ms: number) => {
  for (let left = ms; left > 0; left -= 500) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 500));
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  }
};
/** Der lokale Server und jeder andere: eine Funktion antwortet auf „METHODE /pfad“. */
const serve = (answer: (route: string, init: RequestInit) => Response | Promise<Response>) => {
  const request = vi.fn(async (url: string, init: RequestInit = {}) => answer(`${init.method ?? "GET"} ${new URL(url).pathname}`, init));
  vi.stubGlobal("fetch", request);
  return request;
};
const cut = () => new Response('{"pages":{"added', { status: 200 });
const running = () => ls.testPatch({ status: "running", enabled: true, url: local, token: "t", backupDir: undefined, icloud: false });

beforeEach(running);
afterEach(() => {
  ui?.unmount(); ui = undefined;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  syncConfig.set(undefined);
  ls.testPatch({ status: "off", enabled: false, url: undefined, icloud: false, backupDir: undefined });
});

const change = { pages: { added: 1, changed: 0, removed: 0 } };
const list = { dir: "/b", snapshots: [{ name: "a", at: 1_000_000 }] };

it("E9-007: eine abgeschnittene Antwort ist weder „restored“ noch „nothing changed“", async () => {
  let broken = "";
  serve((route) => route === broken ? cut() : Response.json(route === "GET /backups" ? list : route === "POST /backups" ? { snapshot: null } : change));
  ui = mount(<BackupsGroup />);
  await vi.waitFor(() => expect(ui!.button("Restore…")).toBeDefined());
  broken = "POST /backups/a/restore";
  ui.press("Restore…");
  await vi.waitFor(() => expect(text()).toContain("1 page comes back"));
  ui.press("Restore");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="backup-message"]')?.textContent).toContain("it isn't clear whether the backup was restored"));
  expect(text()).not.toContain("Restored the backup");
  broken = "POST /backups";
  await vi.waitFor(() => expect(ui!.button("Back up now")?.disabled).toBe(false));
  ui.press("Back up now");
  await vi.waitFor(() => expect(text()).toContain("it isn't clear whether a backup was made"));
  expect(text()).not.toContain("Nothing changed");
});

it("E9-007: eine abgeschnittene Liste oder Vorschau lässt die Seite stehen", async () => {
  serve(() => cut());
  ui = mount(<BackupsGroup />);
  await vi.waitFor(() => expect(text()).toContain("answer was incomplete"));
  expect(ui.button("Back up now")).toBeDefined();
  await expect(ls.backupPreview("a")).rejects.toThrow("incomplete");
  serve(() => Response.json({}));
  await expect(ls.backups()).rejects.toThrow("incomplete");
});

it("E9-008: der gewählte Ordner gilt genau so, wie er heißt; ein ganzes Laufwerk wird abgelehnt", async () => {
  expect(backupEnv("/Users/e/Documents", "/Users/e/Archiv ").BASED_BACKUP_DIR).toBe("/Users/e/Archiv ");
  expect(backupEnv("/Users/e/Documents", "/Users/e/Archiv/").BASED_BACKUP_DIR).toBe("/Users/e/Archiv");
  serve(() => Response.json(list));
  vi.spyOn(ls, "pickBackupDir").mockResolvedValue("/");
  ui = mount(<BackupsGroup />);
  ui.press("Change folder…");
  await vi.waitFor(() => expect(text()).toContain("not the whole drive"));
  expect(text()).not.toContain("Backups now go to");
  expect(ls.getState().backupDir).toBeUndefined();
});

const remote = { url: "https://work.example", token: "bdo_me" };
const dialog = () => <ConnectAIAppsDialog open onClose={() => undefined} onOpenSync={() => undefined} />;
const appServer = (issued: string[] = ["a1", "a2"]) => {
  const devices: { id: string; name: string; scope: string; createdAt: number }[] = [];
  return serve((route) => {
    if (route === "GET /devices") return Response.json({ devices, current: "me" });
    if (route === "GET /devices/mcp/commands") return Response.json({ commands: [] });
    if (route === "POST /devices/mcp") {
      const id = issued.shift()!;
      devices.push({ id, name: id, scope: "mcp", createdAt: 1 });
      return Response.json({ token: "bdm_" + id, device: { id } });
    }
    devices.splice(devices.findIndex((d) => route.endsWith(d.id)), 1);
    return Response.json({ ok: true });
  });
};

it("E9-009: vorgewählt ist der Server, mit dem dieser Workspace abgleicht, auch wenn der lokale läuft", async () => {
  await syncConfig.save(remote);
  appServer();
  ui = mount(dialog());
  await vi.waitFor(() => expect(document.querySelector('[data-testid="ai-apps-server-url"]')?.textContent).toBe(remote.url));
  ui.press("This Mac");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="ai-apps-mac-elsewhere"]')?.textContent).toContain("work.example"));
});

it("E9-034: wird ein Zugang widerrufen, verschwindet nur seine Einrichtung", async () => {
  await syncConfig.save(remote);
  appServer();
  ui = mount(dialog());
  await vi.waitFor(() => expect(ui!.button("Copy setup for Cursor")?.disabled).toBe(false));
  ui.press("Copy setup for Cursor");
  await vi.waitFor(() => expect(text()).toContain("bdm_a1"));
  await vi.waitFor(() => expect(ui!.button("Copy setup for Codex")?.disabled).toBe(false));
  ui.press("Copy setup for Codex");
  await vi.waitFor(() => expect(text()).toContain("bdm_a2"));
  for (const id of ["a1", "a2"]) {
    expect(text()).toContain("bdm_a2");
    await vi.waitFor(() => expect(ui!.button("Revoke " + id)).toBeDefined());
    ui.press("Revoke " + id);
    ui.press("Revoke");
    await vi.waitFor(() => expect(ui!.button("Revoke " + id)).toBeUndefined());
  }
  expect(text()).not.toContain("bdm_a2");
});

it("E9-031: im Browser fehlt der Pfad des Befehls, darum entsteht kein Zugang für Claude Desktop", async () => {
  ls.testPatch({ status: "unavailable", url: undefined });
  await syncConfig.save(remote);
  const request = appServer();
  ui = mount(dialog());
  await vi.waitFor(() => expect(ui!.button("Copy setup for Claude Desktop")?.disabled).toBe(false));
  ui.press("Copy setup for Claude Desktop");
  await vi.waitFor(() => expect(text()).toContain("Open the Based app there"));
  expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toEqual([]);
});

/** Kopplung bis zur Zahl; `approve` und `status` bestimmt der Test. */
async function pair(status: () => Response | Promise<Response>, approve: () => Promise<Response>) {
  freeze();
  let claimed = false;
  serve((route) => route.endsWith("/start") ? Response.json({ ticket: "bdp_x" })
    : route.endsWith("/approve") ? approve()
      : !claimed ? (claimed = true, Response.json({ state: "claimed", name: "Phone", choices: ["111111", "222222", "333333"] })) : status());
  const changed = vi.fn();
  ui = mount(<AddDevice address="https://work.example" access={async () => remote} onChange={changed} />);
  ui.press("Add device");
  await tick(2600);
  expect(ui.button("111111")).toBeDefined();
  return changed;
}

it("E9-010: kommt die Bestätigung erst nach dem Ablauf, entscheidet der Server und nicht die Uhr", async () => {
  const answer = later<Response>();
  let state = "claimed";
  const changed = await pair(() => Response.json({ state }), () => answer.promise);
  await tick(116_500);
  ui!.press("111111");
  await tick(3000);
  expect(text()).not.toContain("Nothing was connected");
  answer.resolve(Response.json({ ok: true }));
  await tick(1100);
  expect(text()).not.toContain("did not finish");
  state = "connected";
  await tick(1600);
  expect(text()).toContain("Phone is connected.");
  // E9-035: ein Zustandswechsel lädt die Liste einmal.
  expect(changed).toHaveBeenCalledOnce();
});

it("E9-010: bleibt die Antwort ganz aus, verweist die App auf die Liste", async () => {
  const changed = await pair(() => new Response("{}", { status: 502 }), async () => { throw new TypeError("offline"); });
  ui!.press("111111");
  await tick(120_000);
  expect(text()).toContain("Check the list below to see whether it is connected");
  expect(text()).not.toContain("Nothing was connected");
  expect(changed).toHaveBeenCalledOnce();
});

it("E9-035: eine alte Liste bringt ein widerrufenes Gerät nicht zurück", async () => {
  const phone = { id: "p", name: "Phone", createdAt: 1 };
  const slow = later<Response>();
  let answer = () => Promise.resolve(Response.json({ devices: [phone] }));
  serve((route) => route.startsWith("DELETE") ? Response.json({ ok: true }) : answer());
  ui = mount(<WebDevices server={remote} />);
  await vi.waitFor(() => expect(ui!.button("Revoke Phone")).toBeDefined());
  answer = () => slow.promise;
  ui.press("Refresh");
  await settle();
  answer = () => Promise.resolve(Response.json({ devices: [] }));
  ui.press("Revoke Phone");
  ui.press("Revoke");
  await vi.waitFor(() => expect(ui!.button("Revoke Phone")).toBeUndefined());
  slow.resolve(Response.json({ devices: [phone] }));
  await settle();
  expect(ui.button("Revoke Phone")).toBeUndefined();
});

it("E9-036: nicht geladene Anfragen sehen nicht aus wie keine", async () => {
  const agentSnapshot = vi.fn(async () => { throw new Error("no"); });
  const props = (agents?: object) => ({ client, state: { ready: true, agents } }) as unknown as SettingsSectionProps;
  const client = { agentSnapshot };
  ui = mount(<AIRequestsSection {...props()} />);
  expect(document.querySelector('[data-testid="ai-requests-empty"]')).toBeNull();
  await vi.waitFor(() => expect(ui!.button("Try again")).toBeDefined());
  ui.press("Try again");
  await vi.waitFor(() => expect(agentSnapshot).toHaveBeenCalledTimes(2));
  ui.render(<AIRequestsSection {...props({ agents: [], runs: [] })} />);
  expect(document.querySelector('[data-testid="ai-requests-empty"]')).not.toBeNull();
});

it("E9-037: nimmt der Server den Start an und schweigt danach kurz, kommt der Fortschritt ohne zweiten Start", async () => {
  ls.testPatch({ status: "off", url: undefined });
  await syncConfig.save(remote);
  freeze();
  const model = { id: "m", name: "M", license: "MIT", size: 100 };
  const answers = [Response.json({ model }), new Response("{}", { status: 503 }), new Response("{}", { status: 503 })];
  const request = serve((route) => route.startsWith("POST") ? Response.json({ ok: true }) : answers.shift() ?? Response.json({ model, downloading: true, loaded: 40 }));
  ui = mount(<SemanticSearchSetup />);
  await tick(10);
  ui.press("Turn on");
  await tick(10);
  expect(text()).toContain("Waiting for its status");
  expect(ui.button("Turn on")).toBeUndefined();
  await tick(2100);
  expect(text()).toContain("40 %");
  expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it("E9-038: scheitert die Abfrage von iCloud, steht es da, bis wieder eine gelingt", async () => {
  ls.testPatch({ icloud: true });
  freeze();
  const answers = [new Response("{}", { status: 500 }), new Response("{}", { status: 500 })];
  serve(() => answers.shift() ?? Response.json({ dir: "/i", device: "m", lastRound: Date.now(), error: null }));
  ui = mount(<ICloudGroup />);
  await tick(10);
  expect(text()).toContain("Couldn’t check");
  await tick(10_000);
  expect(text()).toContain("Couldn’t check");
  await tick(10_000);
  expect(text()).toContain("Last checked");
  expect(text()).not.toContain("Couldn’t check");
});
