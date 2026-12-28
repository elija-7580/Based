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
import { mountView } from "../test/dom.js";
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

it("forgets password, code and second factor when the server address changes", async () => {
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => ({ async *keys() { yield "based-diagnostics"; } }) }, userAgent: "Safari" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/account/v1/login")
    ? Response.json({ error: "Enter the code", secondFactor: true }, { status: 401 }) : Response.json({ configured: true })));
  const view = mountView(<WorkspaceStart begin={() => undefined} />);
  try {
    view.press("Open an existing workspace");
    view.type("Server address", "https://one.example");
    await vi.waitFor(() => expect(view.maybeButton("Sign in")).toBeTruthy());
    view.type("Email", "me@example.org");
    view.type("Password", "synthetic password");
    view.press("Sign in");
    await vi.waitFor(() => expect(view.maybeField("Code from your authenticator app")).toBeTruthy());
    view.type("Code from your authenticator app", "123456");
    view.type("Server address", "https://two.example");
    expect(view.field("Password").value).toBe("");
    expect(view.maybeField("Code from your authenticator app")).toBeNull();
    view.press("Forgot password?");
    view.type("Recovery code", "aaaa-bbbb-cccc");
    view.type("Server address", "https://three.example");
    expect(view.field("Recovery code").value).toBe("");
    expect(view.field("Email").value).toBe("me@example.org");
  } finally { view.close(); }
});

it("a company sign-in started at one address does not open the workspace after the address changed", async () => {
  const begin = vi.fn(), save = vi.spyOn(syncConfig, "save").mockResolvedValue(undefined);
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => ({ async *keys() { yield "based-diagnostics"; } }) }, userAgent: "Safari" });
  vi.stubGlobal("open", () => ({ opener: null, location: { replace() {} }, close() {} }));
  const channels: { onmessage?: (e: unknown) => void }[] = [];
  vi.stubGlobal("BroadcastChannel", class { onmessage?: (e: unknown) => void; constructor() { channels.push(this); } close() {} postMessage() {} });
  const request = vi.fn(async (url: string) => url.endsWith("/account/v1/status") ? Response.json({ configured: true })
    : url.endsWith("/company/v1/start") ? Response.json({ url: "https://idp.example", state: "s", ticket: "t", returns: true })
      : url.endsWith("/company/v1/finish") ? Response.json({ token: "bdo_one" }, { status: 201 }) : Response.json({ configured: true, label: "Demo SSO", protocol: 3, seq: 4 }));
  vi.stubGlobal("fetch", request);
  const view = mountView(<WorkspaceStart begin={begin} />);
  try {
    view.press("Open an existing workspace");
    view.type("Server address", "https://one.example");
    await vi.waitFor(() => view.press("Sign in with Demo SSO"), 3000);
    await vi.waitFor(() => expect(view.host.textContent).toContain("Finish signing in in the other window"));
    view.type("Server address", "https://two.example");
    expect(view.host.textContent).not.toContain("Finish signing in in the other window");
    channels.at(-1)!.onmessage?.({ data: { state: "s", code: "c" } });
    await new Promise((r) => setTimeout(r, 20));
    expect(request.mock.calls.some(([url]) => url.endsWith("/company/v1/finish"))).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(view.field("Server address").value).toBe("https://two.example");
  } finally { view.close(); }
});

it("ein getippter Link fragt nichts nach Zugangsdaten, bis er gelesen ist", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ configured: true })));
  const view = mountView(<WorkspaceStart begin={vi.fn()} />);
  const label = "Server address or pairing link", link = "based://pair?url=https%3A%2F%2Fb.example&token=bdp_moc";
  try {
    view.press("Open an existing workspace");
    view.type(label, "https://a.example");
    await vi.waitFor(() => expect(view.maybeButton("Sign in")).toBeDefined());
    // Zeichen für Zeichen: Der Link steht als Text da.
    for (let n = 1; n <= link.length; n++) view.type(label, link.slice(0, n));
    expect(view.field(label).value).toBe(link);
    expect(view.maybeField("Password")).toBeNull();
    expect(view.maybeButton("Sign in")).toBeUndefined();
    expect(view.maybeButton("Use a code")).toBeUndefined();
    // Ein Zeichen ersetzt, ein Stück dazu: immer noch derselbe Entwurf.
    view.type(label, link.replace("b.example", "c.example"));
    expect(view.field(label).value).toContain("c.example");
    view.press("Connect");
    expect(view.field(label).value).toBe("https://c.example");
    expect(view.host.textContent).toContain("Check the server address.");
  } finally { view.close(); }
});

it("iPhone-App: derselbe Fehler noch einmal zählt neu, und ein Tipp auf dem vorigen Schritt gilt nicht mehr", async () => {
  type Sent = { part: string; model: { at: string; steps: { id: string; error?: string; tries?: number }[] } | null };
  const sent: Sent[] = [];
  const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { from(part: string, seat: string, name: string, ...values: unknown[]): unknown } };
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (body: Sent) => { sent.push(body); return true; } } } };
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
  const begin = vi.fn(), view = mountView(<WorkspaceStart begin={begin} />);
  const step = () => { const m = sent.at(-1)!.model!; return m.steps.find((s) => s.id === m.at)!; };
  const act = (seat: string, name: string, ...values: unknown[]) => flushSync(() => { shell.basedScreens.from("start", seat, name, ...values); });
  try {
    await vi.waitFor(() => expect(step().id).toBe("question"));
    act("question", "press", "join");
    await vi.waitFor(() => expect(step().id).toBe("join"));
    act("question", "press", "begin");
    expect(begin).not.toHaveBeenCalled();
    act("join", "link", "");
    await vi.waitFor(() => expect(step().tries).toBe(1));
    act("join", "link", "https://example.org");
    await vi.waitFor(() => expect(step().tries).toBe(2));
    expect(step().error).toContain("Copy a single-use pairing link");
    act("join", "link", null);
    await vi.waitFor(() => expect(step().error).toBe("Paste the link into the address field."));
  } finally {
    view.close();
    delete shell.basedShell;
    delete shell.webkit;
  }
});

it("keeps the code field while a pairing code is typed, clears codes between ways, and takes an older device link", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ configured: true })));
  const view = mountView(<WorkspaceStart begin={() => undefined} />);
  try {
    view.press("Open an existing workspace");
    view.type("Code or device token", "bdp_");
    expect(view.field("Code or device token").value).toBe("bdp_");
    // S8-009: Der Knopf wechselt auch, während „bdp_“ noch im Feld steht.
    view.press("Sign in with email");
    expect(view.field("Password").value).toBe("");
    view.press("Have a code?");
    view.type("Invite or reset code", "bdi_demo");
    view.press("Use a code");
    view.press("Sign in with email");
    view.press("Forgot password?");
    expect(view.field("Recovery code").value).toBe("");
    view.type("Server address", "based://pair?url=https%3A%2F%2Fone.example&token=bdo_demo");
    expect(view.field("Server address").value).toBe("https://one.example");
    expect(view.maybeButton("Connect")?.disabled).toBe(false);
  } finally { view.close(); }
});
