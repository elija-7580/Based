// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { StoreClient } from "../worker/client.js";
import { CloudFoldersGroup } from "./CloudFoldersGroup.js";

const setup = vi.hoisted(() => {
  const folders = [
    { provider: "icloud", path: "/Documents/Studio", approval: "a" },
    { provider: "google", path: "/Documents/Sync", approval: "b", backgroundAgents: ["design"] },
    { provider: "other", path: "/Documents/Personal", approval: "c" },
  ];
  let state = { status: "off", cloudFolders: folders };
  const save = vi.fn();
  const listeners = new Set<() => void>();
  /** Wie nach einem Serverneustart: dieselben Ordner, neu eingelesen. */
  const reread = () => { state = { ...state, cloudFolders: folders.map((f) => ({ ...f })) }; listeners.forEach((fn) => fn()); };
  return { folders, save, reread, server: { getState: () => state, subscribe: (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); }, setCloudFolders: save } };
});
vi.mock("./localServer.js", () => ({ localServer: () => setup.server }));

test("server agents are separately opted into each iCloud and Google folder, only after saving", async () => {
  const client = { agentSnapshot: async () => ({ agents: [{ id: "design", name: "Designer" }] }) } as unknown as StoreClient;
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const click = (label: string) => flushSync(() =>
    [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!.click());
  try {
    flushSync(() => root.render(<CloudFoldersGroup client={client} />));
    expect([...host.querySelectorAll("button")].filter(b => b.textContent?.includes("Server agents"))).toHaveLength(2);
    expect([...host.querySelectorAll("button")].map(b => b.getAttribute("aria-label")).filter(l => l?.startsWith("Disconnect"))).toEqual(setup.folders.map(f => "Disconnect " + f.path));
    click("Server agents · 0");
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")?.textContent).toContain("Designer"));
    const boxes = [...document.querySelectorAll<HTMLInputElement>('dialog [role="checkbox"],dialog input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    flushSync(() => boxes[1]!.click());
    expect(setup.save).not.toHaveBeenCalled();
    flushSync(() => setup.reread());
    click("Save and restart");
    await vi.waitFor(() => expect(setup.save).toHaveBeenCalledWith([{ ...setup.folders[0], backgroundAgents: ["design"] }, ...setup.folders.slice(1)]));
  } finally {
    root.unmount();
    host.remove();
    Object.assign(proto, { showModal, close });
  }
});
