// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { anyDirtyDraft, confirmLeave, registerDraft } from "../../shell/draftGuard.js";
import { capturePairingFragment } from "../../shell/pairing.js";
import { prompts } from "../../shell/prompts.js";
import { installSafeReload } from "../../shell/safeReload.js";
import { propertyRecordsSetting, syncConfig } from "../../shell/storage.js";
import { later, mount, settle } from "../../shell/testDom.js";
import type { ShellState, StoreClient } from "../../worker/client.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { settingsRegistry, type SettingsSectionProps } from "./registry.js";
import { registerBuiltinSettings } from "./sections.js";

registerBuiltinSettings();
const section = (page: string, id: string) => settingsRegistry.sectionsFor(page).find((s) => s.id === id)!.component;

let ui: ReturnType<typeof mount> | undefined;
let saved: SyncConfig | undefined;
let order: string[];
const listeners = new Set<() => void>();
/** Die gespeicherte Verbindung wechselt, auch von außen (anderer Tab). */
const connectTo = (next: SyncConfig | undefined) => { saved = next; listeners.forEach((fn) => fn()); };
const status = { state: "local", persistent: true, canUndo: false, canRedo: false };

beforeEach(() => {
  saved = undefined;
  order = [];
  vi.spyOn(syncConfig, "get").mockImplementation(() => saved);
  vi.spyOn(syncConfig, "subscribe").mockImplementation((fn) => { listeners.add(fn); return () => void listeners.delete(fn); });
  vi.spyOn(syncConfig, "load").mockImplementation(async () => saved);
  vi.spyOn(syncConfig, "save").mockImplementation(async (next) => { order.push(next ? "save " + next.url : "forget"); connectTo(next); });
});
afterEach(() => { ui?.unmount(); ui = undefined; listeners.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

/** Wie main.tsx: Entwürfe in jeder Ansicht klären, dann auf den Speicher warten. */
const guardReload = (flush: () => Promise<unknown> = async () => undefined, unsaved = anyDirtyDraft) =>
  installSafeReload({ confirm: () => confirmLeave(undefined, undefined, ["beside"]), flush, onlyHere: () => false, unsaved });

const requests = (answer: (url: string, body: Record<string, unknown>) => Response | Promise<Response> | undefined) => {
  const all: { url: string; body: string; token: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? init.body : "";
    all.push({ url, body, token: new Headers(init.headers).get("Authorization") ?? "" });
    return await answer(url, body ? JSON.parse(body) : {}) ?? Response.json({}, { status: 404 });
  }));
  return all;
};
function open(page: string, id: string, more: Partial<StoreClient> = {}, state: object = status) {
  const Section = section(page, id);
  const shell = { ready: true, status: state } as unknown as ShellState;
  const client = { getState: () => shell, setSync: vi.fn(async (c?: SyncConfig) => { order.push(c ? "connect " + c.url : "disconnect"); return true; }), ...more } as unknown as StoreClient;
  const props = { client, state: shell, navigate: vi.fn() } as unknown as SettingsSectionProps;
  ui = mount(<Section {...props} />);
  return ui;
}

const accounts = (url: string) => url.endsWith("/account/v1/status") ? Response.json({ configured: true }) : undefined;
const signInForm = async () => {
  const page = open("sync", "sync-server");
  page.type("Server URL", "https://a.example");
  await vi.waitFor(() => expect(page.button("Sign in")).toBeDefined());
  return page;
};

it("a password stays with the server address it was typed for", async () => {
  const all = requests(accounts);
  const page = await signInForm();
  page.type("Email", "me@example.org");
  page.type("Password", "secret for a 1");
  const address = page.field("Server URL")!;
  address.focus();
  page.type("Server URL", "https://a.example/");
  expect(page.field("Password")!.value).toBe("secret for a 1");
  page.type("Server URL", "https://b.example");
  expect(page.field("Server URL")).toBe(address);
  expect(document.activeElement).toBe(address);
  expect(page.field("Password")!.value).toBe("");
  page.host.querySelector("form")!.requestSubmit();
  await settle();
  expect(all.filter((r) => r.body.includes("secret for a 1"))).toEqual([]);
});

it("the recovery code and the second factor stay with their server too", async () => {
  const all = requests((url) => accounts(url) ?? (url.endsWith("/login") ? Response.json({ error: "Code needed", secondFactor: true }, { status: 401 }) : undefined));
  const page = await signInForm();
  page.type("Email", "me@example.org");
  page.type("Password", "secret for a 1");
  page.press("Sign in");
  await vi.waitFor(() => expect(page.field("Code from your authenticator app")).toBeDefined());
  page.type("Code from your authenticator app", "123456");
  page.type("Server URL", "https://b.example");
  expect(page.field("Code from your authenticator app")).toBeUndefined();
  page.press("Forgot password?");
  page.type("Recovery code", "aaaa-bbbb-cccc");
  page.type("Server URL", "https://c.example");
  expect(page.field("Recovery code")).toBeUndefined();
  expect(all.some((r) => /123456|aaaa-bbbb/.test(r.body))).toBe(false);
});

it("a pairing link still fills in address and ticket together", async () => {
  const all = requests(accounts);
  const page = await signInForm();
  page.type("Password", "secret for a 1");
  page.type("Server URL", "https://app.example/#pair?url=https%3A%2F%2Fb.example&token=bdp_mock");
  expect(page.field("Server URL")!.value).toBe("https://b.example");
  expect(page.button("Discard link")).toBeDefined();
  page.press("Connect");
  expect(document.querySelector("dialog[open]")?.textContent).toContain("https://b.example");
  page.press("Review pairing code");
  await vi.waitFor(() => expect(all.some((r) => r.url === "https://b.example/pairing/claim" && r.body.includes("bdp_mock"))).toBe(true));
  expect(all.some((r) => r.body.includes("secret for a 1"))).toBe(false);
});

it("a link still being typed asks for no credentials and is read by Connect", async () => {
  requests(accounts);
  const page = await signInForm(), link = "based://pair?url=https%3A%2F%2Fb.example&token=bdp_moc";
  for (let n = 1; n <= link.length; n++) page.type("Server URL", link.slice(0, n));
  expect(page.field("Server URL")!.value).toBe(link);
  expect(page.field("Password")).toBeFalsy();
  expect(page.field("Token")).toBeFalsy();
  expect(page.button("Sign in")).toBeUndefined();
  page.press("Connect");
  expect(page.field("Server URL")!.value).toBe("https://b.example");
  expect(page.button("Discard link")).toBeDefined();
});

it("a company sign-in that finishes after the address was replaced by a link does not connect", async () => {
  const finish = later<Response>();
  vi.stubGlobal("open", () => ({ opener: null, location: { replace() {} }, close() {} }));
  const channels: { onmessage?: (e: unknown) => void }[] = [];
  vi.stubGlobal("BroadcastChannel", class { onmessage?: (e: unknown) => void; constructor() { channels.push(this); } close() {} postMessage() {} });
  const all = requests((url) => accounts(url)
    ?? (url.endsWith("/company/v1/start") ? Response.json({ url: "https://idp.example", state: "s", ticket: "t", returns: true })
      : url.endsWith("/company/v1/finish") ? finish.promise
        : url.includes("/company/v1") ? Response.json({ configured: true, label: "Firma" }) : undefined));
  const page = await signInForm();
  await vi.waitFor(() => expect(page.button("Sign in with Firma")).toBeDefined(), { timeout: 3000 });
  page.press("Sign in with Firma");
  await vi.waitFor(() => expect(page.text()).toContain("Finish signing in in the other window"));
  channels.at(-1)!.onmessage!({ data: { state: "s", code: "c" } });
  await vi.waitFor(() => expect(all.some((r) => r.url.endsWith("/company/v1/finish"))).toBe(true));
  // Während die Firma antwortet, kommt ein geöffneter Kopplungs-Link an.
  window.history.replaceState(null, "", "/#pair?url=https%3A%2F%2Fb.example&token=bdp_mock");
  flushSync(() => { capturePairingFragment(); });
  await vi.waitFor(() => expect(page.field("Server URL")!.value).toBe("https://b.example"));
  finish.resolve(Response.json({ token: "bdo_a" }, { status: 201 }));
  await settle();
  expect(order).toEqual([]);
  expect(page.field("Server URL")!.value).toBe("https://b.example");
});

it("rights of one sign-in do not show another one's controls", async () => {
  const slow = later<Response>();
  requests((url) => {
    if (url.endsWith("/members/v1/me")) return Response.json({}, { status: 404 });
    if (url.endsWith("/account/v1")) return url.startsWith("https://a.") && saved?.token === "bdo_one" ? Response.json({ configured: true, login: "me", session: true, manage: true, tokenRemote: false, recoveryCodes: 9 }) : slow.promise;
    return url.endsWith("/devices") ? Response.json({ devices: [] }) : undefined;
  });
  saved = { url: "https://a.example", token: "bdo_one" };
  const page = open("sync", "sync-server");
  await vi.waitFor(() => expect(page.button("Add device")).toBeDefined());
  connectTo({ url: "https://a.example", token: "bdo_two" });
  await settle();
  expect(page.button("Add device")).toBeUndefined();
});

it("a sign-in answered after a server switch does not lead back to the old server", async () => {
  const login = later<Response>();
  const all = requests((url) => {
    if (url.endsWith("/account/v1/login")) return login.promise;
    if (url.endsWith("/account/v1")) return Response.json({ configured: true, login: "me@a", session: false, manage: true, tokenRemote: true, recoveryCodes: 9 });
    return undefined;
  });
  saved = { url: "https://a.example", token: "main-token-a" };
  const page = open("sync", "sync-server");
  await vi.waitFor(() => expect(page.button("Sign in…")).toBeDefined());
  page.press("Sign in…");
  page.type("Password", "secret for a 1");
  page.press("Sign in");
  await vi.waitFor(() => expect(all.some((r) => r.url === "https://a.example/account/v1/login")).toBe(true));
  connectTo({ url: "https://b.example", token: "main-token-b" });
  login.resolve(Response.json({ token: "bdo_a" }, { status: 201 }));
  await settle();
  expect(order).toEqual([]);
  expect(saved?.url).toBe("https://b.example");
  expect(all.some((r) => r.url.startsWith("https://b.") && r.body.includes("secret for a 1"))).toBe(false);
});

it("a refused connection is only removed while it is still the current one", async () => {
  const check = later<Response>();
  requests((url) => url.endsWith("/sync/v2/info") ? check.promise : undefined);
  const page = open("sync", "sync-server");
  page.type("Server URL", "https://a.example");
  page.type("Token", "main-token-a");
  page.press("Connect");
  await vi.waitFor(() => expect(order).toContain("save https://a.example"));
  connectTo({ url: "https://b.example", token: "main-token-b" });
  check.resolve(Response.json({}, { status: 401 }));
  await settle();
  expect(order).not.toContain("forget");
  expect(saved?.url).toBe("https://b.example");
});

it("disconnecting stops the sync before it forgets the server, and a failure keeps the connection shown", async () => {
  requests(() => undefined);
  saved = { url: "https://a.example", token: "main-token" };
  let fail = true;
  const page = open("sync", "sync-server", { setSync: vi.fn(async () => { if (fail) throw new Error("busy"); order.push("disconnect"); return true; }) } as Partial<StoreClient>);
  page.press("Disconnect");
  await vi.waitFor(() => expect(page.text()).toContain("Could not apply sync settings"));
  expect(saved).toBeDefined();
  fail = false;
  await vi.waitFor(() => expect(page.button("Disconnect")!.getAttribute("aria-disabled")).not.toBe("true"));
  page.press("Disconnect");
  await vi.waitFor(() => expect(order).toEqual(["disconnect", "forget"]));
});

it("converting the columns waits for unsaved changes and is off while the workspace is only in memory", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload, hash: "", pathname: "/", href: "http://localhost/" });
  const page = open("sync-advanced", "sync-advanced", {}, { ...status, state: "memory", persistent: false });
  const off = page.button("Convert…")!;
  expect(off.disabled || off.getAttribute("aria-disabled") === "true").toBe(true);
  expect(page.text()).toContain("isn't saved on this device");
  off.click();
  await settle();
  expect(document.querySelector("dialog[open]")).toBeNull();
  page.unmount();

  const written = later<void>();
  guardReload(() => written.promise);
  const again = open("sync-advanced", "sync-advanced");
  again.press("Convert…");
  again.press("Convert and reload");
  await settle();
  expect(reload).not.toHaveBeenCalled();
  written.resolve();
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
});

it("a sign-in answered late does not replace a newer one at the same server, and its password is gone", async () => {
  const login = later<Response>();
  const all = requests((url) => url.endsWith("/account/v1/login") ? login.promise
    : url.endsWith("/account/v1") ? Response.json({ configured: true, login: "me@a", session: false, manage: true, tokenRemote: true, recoveryCodes: 9 }) : undefined);
  saved = { url: "https://a.example", token: "main-token-a" };
  const page = open("sync", "sync-server");
  await vi.waitFor(() => expect(page.button("Sign in…")).toBeDefined());
  page.press("Sign in…");
  page.type("Password", "secret for a 1");
  page.press("Sign in");
  await vi.waitFor(() => expect(all.some((r) => r.url.endsWith("/account/v1/login"))).toBe(true));
  connectTo({ url: "https://a.example", token: "bdo_newer" });
  await settle();
  expect(page.field("Password")).toBeUndefined();
  login.resolve(Response.json({ token: "bdo_late" }, { status: 201 }));
  await settle();
  expect(order).toEqual([]);
  expect(saved?.token).toBe("bdo_newer");
});

it("signing in on this device still switches to the new key and closes the dialog", async () => {
  requests((url) => url.endsWith("/account/v1/login") ? Response.json({ token: "bdo_new" }, { status: 201 })
    : url.endsWith("/account/v1") ? Response.json({ configured: true, login: "me@a", session: saved?.token === "bdo_new", manage: true, tokenRemote: true, recoveryCodes: 9 }) : undefined);
  saved = { url: "https://a.example", token: "main-token-a" };
  const page = open("sync", "sync-server");
  await vi.waitFor(() => expect(page.button("Sign in…")).toBeDefined());
  page.press("Sign in…");
  page.type("Password", "secret for a 1");
  page.press("Sign in");
  await vi.waitFor(() => expect(saved?.token).toBe("bdo_new"));
  await vi.waitFor(() => expect(page.field("Password")).toBeUndefined());
  // Normal ist still: das Konto steht mit seinem Login da, ohne Satz über die geglückte Anmeldung.
  await vi.waitFor(() => expect(page.text()).toContain("me@a"));
  expect(page.text()).not.toContain("signed in on this device");
});

it("a first sign-in answered after another window connected leaves that connection and its address alone", async () => {
  const login = later<Response>();
  const all = requests((url) => accounts(url) ?? (url.endsWith("/account/v1/login") ? login.promise : undefined));
  const page = await signInForm();
  page.type("Email", "me@example.org");
  page.type("Password", "secret for a 1");
  page.press("Sign in");
  await vi.waitFor(() => expect(all.some((r) => r.url.endsWith("/account/v1/login"))).toBe(true));
  connectTo({ url: "https://b.example", token: "main-token-b" });
  login.resolve(Response.json({ token: "bdo_a" }, { status: 201 }));
  await settle();
  expect(order).toEqual([]);
  expect(page.field("Server URL")!.value).toBe("https://b.example");
});

it("converting settles a draft that is still open in another view before it reloads", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload, hash: "", pathname: "/", href: "http://localhost/" });
  let dirty = true;
  const save = vi.fn(async () => { dirty = false; return true; });
  const off = registerDraft({ label: "notes.txt", dirty: () => dirty, save, discard: () => undefined, active: () => false, tab: () => "beside" });
  guardReload();
  try {
    const set = vi.spyOn(propertyRecordsSetting, "set");
    const page = open("sync-advanced", "sync-advanced");
    const convert = async () => {
      page.press("Convert…");
      page.press("Convert and reload");
      await vi.waitFor(() => expect(prompts.current()?.text).toContain("notes.txt"));
      // Eine Frage nach der anderen, nicht zwei übereinander.
      expect(document.querySelector("dialog[open]")).toBeNull();
      return prompts.current()!.id;
    };
    prompts.settle(await convert(), false);
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    prompts.settle(await convert(), true);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledExactlyOnceWith(true);
  } finally { off(); }
});

const pressConvert = () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload, hash: "", pathname: "/", href: "http://localhost/" });
  const page = open("sync-advanced", "sync-advanced");
  page.press("Convert…");
  page.press("Convert and reload");
  return reload;
};

it("the question about unsaved changes stands alone, not on top of the one about converting", async () => {
  guardReload(undefined, () => true);
  const reload = pressConvert();
  await vi.waitFor(() => expect(prompts.current()?.text).toContain("aren’t saved yet"));
  expect(document.querySelector("dialog[open]")).toBeNull();
  prompts.settle(prompts.current()!.id, false);
  await settle();
  expect(reload).not.toHaveBeenCalled();
  expect(propertyRecordsSetting.get()).toBe(false);
});

it("a browser that keeps no settings converts nothing and does not reload", async () => {
  guardReload();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("blocked", "QuotaExceededError"); });
  const reload = pressConvert();
  await vi.waitFor(() => expect(prompts.current()?.text).toContain("Nothing was converted"));
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(reload).not.toHaveBeenCalled();
  prompts.settle(prompts.current()!.id, true);
});
