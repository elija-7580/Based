// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, test, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { GoogleAccessPanel } from "./GoogleAccessPanel.js";
import { googleAccess, setGoogleAccess } from "./googleAccess.js";

vi.mock("../chat/mcp.js", () => ({
  mcpRuntime: () => ({
    subscribe: () => () => undefined, getState: () => 0,
    serverDrive: () => undefined,
    googleDrive: () => ({ id: "drive-a", data: { exposeToAgents: false } }),
  }),
}));

test("selecting an approved Drive folder is explicit, scoped and cannot overwrite a concurrent revocation", () => {
  const proto = HTMLDialogElement.prototype;
  const { showModal, close } = proto;
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  const host = document.createElement("section");
  document.body.append(host);
  const root = createRoot(host);
  const click = (label: string) => flushSync(() => {
    [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!.click();
  });
  try {
    flushSync(() => root.render(<GoogleAccessPanel client={{} as StoreClient} folderID="orbit" folderName="Orbit Labs" />));
    click("AI access · Read");
    expect(document.querySelector("dialog[open]")?.textContent).toContain("Chat only");
    flushSync(() => document.querySelector<HTMLElement>('dialog [role="checkbox"],dialog input[type="checkbox"]')!.click());
    expect(googleAccess("drive-a").folders).toBeNull();
    click("Save access");
    expect(googleAccess("drive-a").folders).toEqual([{ id: "orbit", name: "Orbit Labs" }]);
    expect(googleAccess("drive-b").folders).toBeNull();
    click("AI access · Read");
    flushSync(() => setGoogleAccess("drive-a", { mode: "off", folders: [] }));
    click("Save access");
    expect(document.querySelector("dialog [role=alert]")?.textContent).toContain("Access changed");
    expect(googleAccess("drive-a").mode).toBe("off");
  } finally {
    root.unmount();
    host.remove();
    localStorage.clear();
    Object.assign(proto, { showModal, close });
  }
});
