// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { driveRouteFromHash, driveRouteToHash, type DriveRoute } from "./route.js";
import { syncConfig } from "../shell/storage.js";
import { localServer } from "../desktop/localServer.js";
import { CloudBrowser } from "./CloudBrowser.js";

const remote = { url: "https://sync.example/private", token: "remote-fixture" };
const mac = { url: "http://127.0.0.1:1234", token: "local-fixture" };
const flags = vi.hoisted(() => ({ desktop: true, guest: false }));
vi.mock("../desktop.js", async original => ({ ...await original<typeof import("../desktop.js")>(), isTauri: () => flags.desktop }));
vi.mock("../shell/guest.js", async original => ({ ...await original<typeof import("../shell/guest.js")>(), isGuest: () => flags.guest }));
vi.mock("../connections/shared.js", () => {
  const state = { available: false, manage: false };
  const service = { subscribe: () => () => {}, getState: () => state };
  return { sharedAccounts: () => service };
});
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: () => null }));
vi.mock("./ComputerAccessPanel.js", () => ({ ComputerAccessPanel: () => <div>AI access</div> }));
const state = { ready: true, status: { state: "idle" } } as unknown as ShellState;
const navigate = vi.fn();
const screen = (route: DriveRoute) => <CloudBrowser client={{} as StoreClient} state={state} source="computer" route={route} onNavigate={navigate}/>;
const home: DriveRoute = { name: "drive", source: "computer" };
const here = { ...home, thisMac: true };
let view: ReturnType<typeof mountView>;
const request = vi.fn<typeof fetch>();
const roots = [{ id: "1".repeat(24), name: "Studio", provider: "other" }, { id: "2".repeat(24), name: "Atlas", provider: "icloud" }];
const see = (text: string) => vi.waitFor(() => expect(view.host.textContent).toContain(text));

beforeEach(() => {
  flags.desktop = true;
  flags.guest = false;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", request.mockReset().mockImplementation(async url => Response.json(String(url).startsWith(mac.url) ? { roots } : { roots: [] })));
  vi.spyOn(syncConfig, "get").mockReturnValue(remote as ReturnType<typeof syncConfig.get>);
  vi.spyOn(localServer(), "syncConfig").mockResolvedValue(mac);
});
afterEach(() => { view?.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); navigate.mockClear(); });

it("keeps local browsing separate from the active sync server through child navigation and reload", async () => {
  view = mountView(screen(home));
  await see("No folders shared on this server");
  await see("sync.example");
  expect(view.host.textContent).not.toMatch(/private|fixture/);
  view.press("Browse this Mac");
  expect(navigate).toHaveBeenCalledWith(here);
  view.render(screen(here));
  await see("Studio");
  await see("Atlas");
  expect(view.host.textContent).not.toContain("AI access");
  view.press("Choose folders");
  await see("Connected folders");
  view.host.querySelector<HTMLElement>('[data-testid="cloud-entry"]')!.click();
  await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ ...here, cloudFolder: roots[0]!.id }));
  const child = { ...here, cloudFolder: roots[0]!.id + "/Folder" };
  const restored = driveRouteFromHash(driveRouteToHash(child));
  expect(restored).toEqual(child);
  request.mockImplementation(async url => Response.json(String(url).includes("/list?") ? { entries: [] } : { roots }));
  view.close();
  view = mountView(screen(restored!));
  await see("This folder is empty.");
  await see("Studio");
  for (const [url, options] of request.mock.calls) {
    const token = String(url).startsWith(mac.url) ? mac.token : remote.token;
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer " + token);
  }
  expect(request.mock.calls.filter(([url]) => String(url).includes("/cloud/v1/")).slice(1).every(([url]) => String(url).startsWith(mac.url))).toBe(true);
  expect(syncConfig.get()).toBe(remote);
});

it("does not fall back to the sync server if this Mac is off or the viewer is a guest", async () => {
  vi.mocked(localServer().syncConfig).mockResolvedValue(undefined);
  view = mountView(screen(here));
  await see("local server is off");
  flags.guest = true;
  view.render(screen(here));
  await see("This Mac is unavailable");
  expect(request).not.toHaveBeenCalled();
});

it("distinguishes permissions, offline, and a revoked folder from an empty folder", async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 403 })).mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  view = mountView(screen(here));
  await see("access denied");
  view.press("Try again");
  await see("Cannot reach");
  view.press("Try again");
  await see("Update this server");
  request.mockImplementation(async url => String(url).includes("/list?") ? new Response(null, { status: 404 }) : Response.json({ roots: [] }));
  view.render(screen({ ...here, cloudFolder: roots[0]!.id }));
  await see("item is unavailable");
  expect(view.host.textContent).not.toContain("This folder is empty");
});

it("refreshes the default Mac list after adding and removing a share without changing navigation", async () => {
  vi.mocked(syncConfig.get).mockReturnValue(undefined);
  let snapshot = localServer().getState();
  const refresh = new Set<() => void>();
  vi.spyOn(localServer(), "getState").mockImplementation(() => snapshot);
  vi.spyOn(localServer(), "subscribe").mockImplementation(fn => { refresh.add(fn); return () => { refresh.delete(fn); }; });
  request.mockImplementation(async () => Response.json({ roots: snapshot.cloudFolders.length ? roots : [] }));
  view = mountView(screen(home));
  await see("No folders shared yet");
  snapshot = { ...snapshot, cloudFolders: [{ path: "/Documents/Studio", provider: "other" }] };
  refresh.forEach(fn => fn());
  await see("Studio");
  await see("AI access");
  snapshot = { ...snapshot, cloudFolders: [] };
  refresh.forEach(fn => fn());
  await see("No folders shared yet");
  expect(view.host.textContent).not.toContain("Studio");
});
