// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „File a copy“ gilt dem Konto, dessen Ordner zu sehen waren. Wird bei offenem Dialog ein anderes verbunden, landet nichts dort.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";

const cloud = vi.hoisted(() => ({ account: "google-1" as string | undefined, cloudAccount: vi.fn(), listCloudFolders: vi.fn(), uploadCloudFile: vi.fn() }));
vi.mock("../drive/cloud.js", () => cloud);
const computer = vi.hoisted(() => ({ listComputer: vi.fn(), saveComputer: vi.fn() }));
vi.mock("../drive/computer.js", () => computer);
const access = vi.hoisted(() => ({ server: { url: "https://one.invalid", token: "synthetic" } }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => access.server }));
const { FileCapture } = await import("./FileCapture.js");

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
const client = {
  driveSnapshot: async () => ({ folders: [], files: [] }),
  assetGet: async () => ({ ok: true, bytes: new ArrayBuffer(1) }),
} as unknown as StoreClient;
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  cloud.account = "google-1";
  cloud.cloudAccount.mockReset().mockImplementation(async () => cloud.account);
  cloud.listCloudFolders.mockReset().mockImplementation(async (_c: unknown, _s: unknown, folder?: string) => folder ? [] : [{ id: "f1", name: "Invoices" }]);
  cloud.uploadCloudFile.mockReset().mockResolvedValue({ id: "up", name: "a.pdf" });
  computer.listComputer.mockReset().mockImplementation(async (folder: string) => ({ entries: folder ? [] : [{ id: "root", name: "Documents", folder: true }] }));
  computer.saveComputer.mockReset().mockResolvedValue(undefined);
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(<FileCapture client={client} file={{ id: "hash", name: "a.pdf" } as never} suggestion={{ folder: "Invoices" } as never} />));
  press("File a copy");
});
afterEach(() => { root.unmount(); host.remove(); Object.assign(proto, { showModal, close }); vi.unstubAllGlobals(); });

const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(label));
const press = (label: string) => flushSync(() => button(label)!.click());
const pick = async (picker: string, item: string) => {
  press(picker);
  const entry = () => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((x) => x.textContent?.trim().startsWith(item));
  await vi.waitFor(() => expect(entry()).toBeTruthy());
  flushSync(() => entry()!.click());
};
const ready = (label: string) => vi.waitFor(() => { const b = button(label)!; expect(b && !b.disabled && b.getAttribute("aria-disabled") !== "true").toBe(true); });

it("lädt nur in das Konto hoch, dessen Ordner zu sehen waren", async () => {
  await pick("Destination", "Google Drive");
  await ready("Upload copy");
  cloud.account = "google-2";
  press("Upload copy");
  await vi.waitFor(() => expect(cloud.uploadCloudFile).toHaveBeenCalledOnce());
  expect(cloud.uploadCloudFile.mock.calls[0]!.slice(3)).toEqual([undefined, { account: "google-1" }]);
});

it("ein Unterordner gilt nur in dem Konto, in dem der Weg begann", async () => {
  await pick("Destination", "Google Drive");
  await vi.waitFor(() => expect(button("Open suggested folder")).toBeTruthy());
  cloud.account = "google-2";
  press("Open suggested folder");
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("The connected account changed."));
  press("Upload copy");
  expect(cloud.uploadCloudFile).not.toHaveBeenCalled();
});

it("ein Ordner am Rechner bleibt an seinen Server gebunden", async () => {
  await pick("Destination", "Computer folders");
  await vi.waitFor(() => expect(button("Approved folders")).toBeTruthy());
  await pick("Approved folders", "Documents");
  await ready("Upload copy");
  const shown = access.server;
  access.server = { url: "https://two.invalid", token: "synthetic" };
  press("Upload copy");
  await vi.waitFor(() => expect(computer.saveComputer).toHaveBeenCalledWith("root", "a.pdf", "hash", shown));
  access.server = shown;
});
