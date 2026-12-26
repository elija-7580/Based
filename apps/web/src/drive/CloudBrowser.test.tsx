// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Der gezeigte Ordner gehört dem Konto, das ihn geliefert hat: wer währenddessen umgemeldet wird, lädt nichts zum neuen hoch.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";

const cloud = vi.hoisted(() => ({ account: "A", cloudAccount: vi.fn(), listCloudFiles: vi.fn(), readCloudFile: vi.fn(), kDriveStatus: vi.fn(), uploadCloudFile: vi.fn() }));
vi.mock("./cloud.js", () => cloud);
vi.mock("./DriveSidebar.js", () => ({ DriveSidebar: () => null, StoragePicker: () => null }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: () => null }));
const { CloudBrowser } = await import("./CloudBrowser.js");

const state = { ready: true, status: { state: "idle" } } as unknown as ShellState;
let view: ReturnType<typeof mountView> | undefined;
const show = () => { view = mountView(<CloudBrowser client={{} as StoreClient} state={state} source="kdrive" route={{ name: "drive", source: "kdrive" }} onNavigate={() => undefined} />); };
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  cloud.account = "A";
  cloud.cloudAccount.mockImplementation(async () => cloud.account);
  cloud.kDriveStatus.mockImplementation(async () => ({ driveID: "1", email: cloud.account, allowChat: false, server: false, agents: false }));
  cloud.readCloudFile.mockReset().mockRejectedValue(new Error("Drive access changed."));
  cloud.listCloudFiles.mockReset().mockResolvedValue({ entries: [{ id: "Notes.txt", name: "Notes.txt", folder: false }], more: "next" });
});
afterEach(() => { view?.close(); view = undefined; vi.unstubAllGlobals(); });

it("wechselt das Konto, während der Ordner lädt, gibt es darin kein Upload", async () => {
  cloud.listCloudFiles.mockImplementation(async () => { cloud.account = "B"; return { entries: [] }; });
  show();
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent ?? "").toContain("account changed"));
  expect(button("Upload")).toBeUndefined();
});

it("„Load more“ und „Import a copy“ fragen nur das Konto, dessen Ordner zu sehen ist", async () => {
  show();
  await vi.waitFor(() => expect(button("Load more")).toBeTruthy());
  view!.press("Load more");
  await vi.waitFor(() => expect(cloud.listCloudFiles).toHaveBeenCalledTimes(2));
  expect(cloud.listCloudFiles.mock.calls[1]!.slice(1)).toEqual(["kdrive", undefined, "next", { account: "A" }]);
  await vi.waitFor(() => expect(button("Load more")?.disabled).toBe(false));
  document.querySelector<HTMLElement>('[data-testid="cloud-entry"]')!.click();
  await vi.waitFor(() => expect(button("Import a copy")).toBeTruthy());
  view!.press("Import a copy");
  await vi.waitFor(() => expect(cloud.readCloudFile).toHaveBeenCalledOnce());
  expect(cloud.readCloudFile.mock.calls[0]![3]).toEqual({ account: "A" });
});
