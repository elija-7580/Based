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
  vi.stubGlobal("navigator", Object.create(navigator, { storage: { value: storage } }));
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
