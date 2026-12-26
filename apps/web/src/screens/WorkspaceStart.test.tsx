// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Theme } from "@astryxdesign/core/theme";
import { astryxThemes } from "../astryxTheme.js";
import { syncConfig } from "../shell/storage.js";
import { capturePairingFragment, pairingInbox } from "../shell/pairing.js";
import { WorkspaceStart } from "./WorkspaceStart.js";

vi.mock("../components/LogoIntro.js", () => ({ LogoIntro: () => null }));

afterEach(() => {
  pairingInbox.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reviews a scanned ticket before any request and retries an interrupted save without a second pairing", async () => {
  const begin = vi.fn();
  const save = vi.spyOn(syncConfig, "save").mockRejectedValueOnce(new Error("storage")).mockResolvedValue(undefined);
  vi.spyOn(syncConfig, "load").mockResolvedValue(undefined);
  vi.stubGlobal("indexedDB", {});
  const storage = { getDirectory: async () => ({ async *keys() { yield "based-diagnostics"; } }) };
  vi.stubGlobal("navigator", { storage, userAgent: "Mozilla/5.0 (iPhone) Safari/605.1.15" });
  const request = vi.fn(async (url: string) => {
    if (url.endsWith("/pairing/claim")) return Response.json({ receipt: "bdr_mock", code: "123456" });
    if (url.endsWith("/pairing/redeem")) return Response.json({ token: "bdo_mock" }, { status: 201 });
    return Response.json({ protocol: 3, seq: 4 });
  });
  vi.stubGlobal("fetch", request);
  window.history.replaceState(null, "", "/#pair?url=https%3A%2F%2Fsync.example&token=bdp_mock");
  expect(capturePairingFragment()).toBe(true);
  expect(location.hash).toBe("");
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const connect = () => flushSync(() => [...host.querySelectorAll("button")].find((el) => el.textContent === "Connect")!.click());
  try {
    flushSync(() => root.render(
      <Theme theme={astryxThemes.comfortable} mode="light"><WorkspaceStart begin={begin} /></Theme>,
    ));
    await vi.waitFor(() => expect(host.querySelector("input")?.value).toBe("https://sync.example"));
    expect(host.innerHTML).not.toContain("bdp_mock");
    expect(request).not.toHaveBeenCalled();
    connect();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain("storage"));
    expect(begin).not.toHaveBeenCalled();
    connect();
    await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
    expect(save).toHaveBeenLastCalledWith({ url: "https://sync.example", token: "bdo_mock" });
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/pairing/claim", "/pairing/redeem", "/sync/v2/info", "/sync/v2/info",
    ]);
  } finally {
    root.unmount();
    host.remove();
  }
});

it("signs in with the account of the server and stores only the device token", async () => {
  const begin = vi.fn();
  const save = vi.spyOn(syncConfig, "save").mockResolvedValue(undefined);
  vi.spyOn(syncConfig, "load").mockResolvedValue(undefined);
  vi.stubGlobal("indexedDB", {});
  const storage = { getDirectory: async () => ({ async *keys() { yield "based-diagnostics"; } }) };
  vi.stubGlobal("navigator", { storage, userAgent: "Mozilla/5.0 (Macintosh) Safari/605.1.15" });
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/account/v1/status")) return Response.json({ configured: true });
    if (url.endsWith("/account/v1/login")) {
      const sent = JSON.parse(String(init?.body));
      return sent.password === "correct horse battery" ? Response.json({ token: "bdo_session" }, { status: 201 }) : Response.json({ error: "Wrong email or password" }, { status: 401 });
    }
    return Response.json({ protocol: 3, seq: 4 });
  });
  vi.stubGlobal("fetch", request);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const press = (label: string) => flushSync(() => [...host.querySelectorAll("button")].find((el) => el.textContent === label)!.click());
  const type = (label: string, value: string) => {
    const field = [...host.querySelectorAll("label")].find((el) => el.textContent?.trim().startsWith(label))!;
    const input = document.getElementById(field.htmlFor) as HTMLInputElement;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    flushSync(() => root.render(<Theme theme={astryxThemes.comfortable} mode="light"><WorkspaceStart begin={begin} /></Theme>));
    press("Open an existing workspace");
    type("Server address", "https://sync.example");
    // Der Server hat ein Konto: die Anmeldung erscheint von selbst.
    await vi.waitFor(() => expect([...host.querySelectorAll("button")].some((el) => el.textContent === "Sign in")).toBe(true));
    type("Email", "me@example.org");
    type("Password", "wrong password 1");
    press("Sign in");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe("Wrong email or password"));
    expect(save).not.toHaveBeenCalled();
    type("Password", "correct horse battery");
    press("Sign in");
    await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
    expect(save).toHaveBeenLastCalledWith({ url: "https://sync.example", token: "bdo_session" });
    expect(host.innerHTML).not.toContain("correct horse battery");
  } finally {
    root.unmount();
    host.remove();
  }
});
