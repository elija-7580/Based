// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Einstellungen: was gewählt, kopiert, abgemeldet oder zurückgesetzt wird, gilt genau dafür und sagt, wenn es nicht ging.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { askableAddress } from "../../shell/join.js";
import { currentLayout, updateLayout } from "../../shell/layoutOptions.js";
import { lastStep, redoNext, undoNext } from "../../shell/pageUndo.js";
import { secretVault, sidebarNavPrefs, syncConfig } from "../../shell/storage.js";
import { later, mount, settle } from "../../shell/testDom.js";
import type { ShellState } from "../../worker/client.js";
import type { SyncConfig } from "../../worker/protocol.js";
import { signedOutHere, signOutMember } from "../../shell/members.js";
import { AccountGroup } from "./AccountGroup.js";
import { MemberAccount } from "./MemberAccount.js";
import { MembersGroup } from "./MembersGroup.js";
import { settingsRegistry, type SettingsSectionProps } from "./registry.js";
import { registerBuiltinSettings } from "./sections.js";
import { RecoveryCodes, useSignInSecurity } from "./SignInSecurity.js";

registerBuiltinSettings();
let ui: ReturnType<typeof mount> | undefined;
let saved: SyncConfig | undefined;
beforeEach(() => {
  saved = undefined;
  vi.spyOn(syncConfig, "get").mockImplementation(() => saved);
  vi.spyOn(syncConfig, "load").mockImplementation(async () => saved);
  vi.spyOn(syncConfig, "save").mockImplementation(async (next) => { saved = next; });
});
afterEach(() => { ui?.unmount(); ui = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Sent = { url: string; body: string };
const serve = (answer: (url: string) => Response | Promise<Response> | undefined) => {
  const all: Sent[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    all.push({ url, body: String(init.body ?? "") });
    return await answer(url) ?? Response.json({}, { status: 404 });
  }));
  return all;
};
const offline = () => Promise.reject(new TypeError("offline"));
function open(page: string, id: string, client: object, outline?: object, more: object = {}) {
  const Section = settingsRegistry.sectionsFor(page).find((s) => s.id === id)!.component;
  const draw = (o?: object) => {
    const state = { agents: { trashedProjects: [] }, ready: true, status: { state: "local", persistent: true }, outline: o, ...more } as unknown as ShellState;
    return <Section {...{ client: { getState: () => state, setSync: async () => true, agentSnapshot: async () => ({}), ...client }, state, navigate: () => {}, appearance: {} } as unknown as SettingsSectionProps} />;
  };
  ui = mount(draw(outline));
  return { ...ui, update: (o: object) => ui!.render(draw(o)) };
}
/** Knopf im offenen Dialog. */
const inDialog = (label: string) => flushSync(() => [...document.querySelectorAll<HTMLElement>("dialog[open] button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(label))!.click());
const dialogText = () => document.querySelector("dialog[open]")?.textContent ?? "";

// MARK: Verbinden

const withAccount = (url: string) => url.endsWith("/account/v1/status") ? Response.json({ configured: true }) : undefined;

it("each way to sign in starts with its own empty fields", async () => {
  serve(withAccount);
  const page = open("sync", "sync-server", {});
  page.type("Server URL", "https://a.example");
  await vi.waitFor(() => expect(page.button("Forgot password?")).toBeDefined());
  page.type("Email", "me@example.org");
  page.press("Forgot password?");
  page.type("Recovery code", "aaaa-bbbb-cccc");
  page.type("New password", "a brand new password");
  page.press("Use a code or token");
  page.type("Token", "main-token");
  page.press("Sign in with email");
  expect(page.field("Password")!.value).toBe("");
  expect(page.field("Email")!.value).toBe("me@example.org");
  page.press("Forgot password?");
  expect(page.field("Recovery code")!.value).toBe("");
  page.press("Use a code or token");
  expect(page.field("Token")!.value).toBe("");
});

it("a pairing ticket is not used up when another tab has connected already", async () => {
  const all = serve(() => undefined);
  const page = open("sync", "sync-server", {});
  page.type("Server URL", "https://app.example/#pair?url=https%3A%2F%2Fb.example&token=bdp_mock");
  page.press("Connect");
  vi.mocked(syncConfig.load).mockResolvedValue({ url: "https://c.example", token: "bdo_c" });
  page.press("Review pairing code");
  await vi.waitFor(() => expect(page.text()).toContain("Another tab connected this workspace"));
  expect(all.filter((r) => r.url.includes("/pairing/"))).toEqual([]);
});

it("the token field stays while a ticket is typed into it", () => {
  serve(() => undefined);
  const page = open("sync", "sync-server", {});
  page.type("Server URL", "https://a.example");
  const field = page.field("Token");
  page.type("Token", "bdp_");
  expect(page.field("Token")).toBe(field);
  page.type("Token", "bdp_abc");
  expect(page.field("Token")!.value).toBe("bdp_abc");
  // Ein Link bringt sein Ticket selbst mit, dort gibt es nichts zu tippen.
  page.type("Server URL", "https://app.example/#pair?url=https%3A%2F%2Fb.example&token=bdp_mock");
  expect(page.field("Token")).toBeUndefined();
});

it("servers without a dot in their name are asked for an account too", async () => {
  expect(["http://localhost:8787", "https://nas", "http://[::1]:8787", "https://a.example"].filter(askableAddress)).toHaveLength(4);
  expect(["", "https://", "nas", "http://nas"].filter(askableAddress)).toEqual([]);
  serve(withAccount);
  const page = open("sync", "sync-server", {});
  page.type("Server URL", "http://localhost:8787");
  await vi.waitFor(() => expect(page.field("Email")).toBeDefined());
});

it("a member session that cannot be kept on this device says so", async () => {
  serve((url) => withAccount(url) ?? (url.endsWith("/login") ? Response.json({ token: "bdu_a" }, { status: 201 }) : undefined));
  const vault = secretVault() as unknown as Record<string, () => Promise<unknown>>;
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(vault))) {
    if (key !== "constructor" && typeof vault[key] === "function") vi.spyOn(vault, key).mockRejectedValue(new Error("full"));
  }
  const page = open("sync", "sync-server", {});
  page.type("Server URL", "https://a.example");
  await vi.waitFor(() => expect(page.field("Email")).toBeDefined());
  page.type("Email", "me@example.org");
  page.type("Password", "a long enough password");
  page.press("Sign in");
  await vi.waitFor(() => expect(page.text()).toContain("Could not open the shared pages"));
});

// MARK: Workspace

it("emptying the Trash deletes the pages the question was about", async () => {
  const command = vi.fn(async () => undefined);
  const outline = (...ids: string[]) => ({ nodes: {}, trash: ids.map((id) => ({ id })) });
  const page = open("workspace", "workspace", { command }, outline("a", "b"));
  page.press("Empty Trash…");
  page.update(outline("a", "b", "later"));
  expect(dialogText()).toContain("2 pages will be deleted");
  inDialog("Empty Trash");
  await settle();
  expect(command).toHaveBeenCalledWith({ op: "emptyTrash", ids: ["a", "b"] });
});

it("E14-022: projects in the Trash count, and are deleted with it", async () => {
  const command = vi.fn(async () => undefined), agents = vi.fn(async () => undefined);
  const page = open("workspace", "workspace", { command, agents }, { nodes: {}, trash: [{ id: "a", trashedAt: 1 }, { id: "home-of-p", trashedAt: 2 }] },
    { agents: { trashedProjects: [{ id: "p", name: "Launch", trashedAt: 2, pageID: "home-of-p" }] } });
  expect(page.text()).toContain("2 items waiting in the Trash");
  page.press("Empty Trash…");
  expect(dialogText()).toContain("2 items will be deleted");
  inDialog("Empty Trash");
  await settle();
  expect(agents).toHaveBeenCalledWith({ op: "deleteProjectForever", id: "p" });
  expect(command).toHaveBeenCalledWith({ op: "emptyTrash", ids: ["a"] });
});

it("a name being typed survives a rename from another device", async () => {
  const command = vi.fn(async () => undefined);
  const page = open("workspace", "workspace", { command }, { nodes: {}, trash: [], workspaceName: "Old" });
  page.type("Workspace name", "My draft");
  page.update({ nodes: {}, trash: [], workspaceName: "Remote" });
  expect(page.field("Workspace name")!.value).toBe("My draft");
  page.type("Workspace name", "Remote");
  page.update({ nodes: {}, trash: [], workspaceName: "Remote 2" });
  expect(page.field("Workspace name")!.value).toBe("Remote 2");
});

const named = (workspaceName: string) => ({ nodes: {}, trash: [], workspaceName });

it("a name on its way survives a rename from another device until it is saved", async () => {
  let saving = later<void>();
  const page = open("workspace", "workspace", { command: () => saving.promise }, named("Old"));
  const name = () => page.field("Workspace name")!;
  const submit = (text: string) => { name().focus(); page.type("Workspace name", text); name().blur(); };
  submit("Mine");
  page.update(named("Remote"));
  expect(name().value).toBe("Mine");
  saving.reject(new Error("busy"));
  await vi.waitFor(() => expect(page.text()).toContain("Couldn’t save the name"));
  expect(name().value).toBe("Mine");
  // Gespeichert, und danach kommt wieder ein anderer Name: Der gilt.
  saving = later<void>();
  submit("Mine ");
  page.update(named("Mine"));
  expect(name().value).toBe("Mine");
  saving.resolve();
  await settle();
  page.update(named("Remote 2"));
  expect(name().value).toBe("Remote 2");
  // Unterwegs überholt: Das Feld zeigt, was gilt, und schickt den eigenen Namen nicht noch einmal.
  saving = later<void>();
  submit("Mine again");
  page.update(named("Remote 3"));
  saving.resolve();
  await vi.waitFor(() => expect(name().value).toBe("Remote 3"));
});

it("Enter and leaving the field save a name once", async () => {
  const saving = later<void>(), command = vi.fn(() => saving.promise);
  const page = open("workspace", "workspace", { command }, named("Old"));
  const field = page.field("Workspace name")!;
  field.focus();
  page.type("Workspace name", "Mine");
  flushSync(() => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(command).toHaveBeenCalledTimes(1);
  flushSync(() => field.blur());
  expect(command).toHaveBeenCalledTimes(1);
  // Gescheitert: Derselbe Name lässt sich wieder abschicken.
  saving.reject(new Error("busy"));
  await vi.waitFor(() => expect(page.host.textContent).toContain("Couldn’t save the name"));
  field.focus();
  flushSync(() => field.blur());
  expect(command).toHaveBeenCalledTimes(2);
});

it("an older name that fails late says nothing about the newer one", async () => {
  const older = later<void>(), newer = later<void>(), waiting = [older, newer];
  const page = open("workspace", "workspace", { command: () => waiting.shift()!.promise }, named("Old"));
  const field = page.field("Workspace name")!;
  for (const text of ["First", "Second"]) { field.focus(); page.type("Workspace name", text); flushSync(() => field.blur()); }
  newer.resolve();
  await settle();
  page.update(named("Second"));
  older.reject(new Error("busy"));
  await settle();
  expect(page.host.textContent).not.toContain("Couldn’t save the name");
  expect(field.value).toBe("Second");
});

it("a name that could not be saved after leaving the page is still reported", async () => {
  const saving = later<void>(), showNotice = vi.fn();
  const page = open("workspace", "workspace", { command: () => saving.promise, showNotice }, named("Old"));
  page.field("Workspace name")!.focus();
  page.type("Workspace name", "Mine");
  page.field("Workspace name")!.blur();
  page.render(null);
  saving.reject(new Error("busy"));
  await vi.waitFor(() => expect(showNotice).toHaveBeenCalledWith("Couldn’t rename the workspace to “Mine”. Try again."));
});

it("a name or icon that could not be saved says so and keeps the typed name", async () => {
  const command = vi.fn(async () => { throw new Error("busy"); }), showNotice = vi.fn();
  const page = open("workspace", "workspace", { command, showNotice }, { nodes: {}, trash: [], workspaceName: "Old", workspaceIcon: "🌱" });
  const field = page.field("Workspace name")!;
  field.focus();
  page.type("Workspace name", "New name");
  field.blur();
  await vi.waitFor(() => expect(page.text()).toContain("Couldn’t save the name"));
  expect(page.field("Workspace name")!.value).toBe("New name");
  page.press("Workspace icon 🌱, change");
  await vi.waitFor(() => expect(page.button("No icon")).toBeDefined());
  page.press("No icon");
  await vi.waitFor(() => expect(showNotice).toHaveBeenCalledWith("Couldn’t change the icon. Try again."));
});

it("resetting the sidebar can be undone completely, and not over a newer arrangement", async () => {
  const mine = { pinned: ["graph"], hidden: ["mail"], order: ["tasks", "home"] };
  const back = () => undoNext(async (s) => { await (s.undo as () => Promise<unknown>)(); return true; });
  sidebarNavPrefs.set(mine);
  updateLayout({ actions: "large", create: false, railLabels: true });
  const page = open("sidebar", "areas", {});
  page.press("Reset sidebar");
  expect(sidebarNavPrefs.get()).toEqual({ pinned: [], hidden: [] });
  expect(lastStep()?.text).toBe("Sidebar reset");
  await back();
  expect(sidebarNavPrefs.get()).toEqual(mine);
  expect(currentLayout()).toMatchObject({ actions: "large", create: false, railLabels: true });
  await settle();
  page.press("Reset sidebar");
  sidebarNavPrefs.set({ pinned: ["drive"], hidden: [] });
  expect(lastStep()).toBeUndefined();
});

it("repeating the reset keeps the way back to what was arranged in between", async () => {
  const back = () => undoNext(async (s) => { await (s.undo as () => Promise<unknown>)(); return true; });
  const newer = { pinned: ["drive"], hidden: ["mail"] };
  sidebarNavPrefs.set({ pinned: ["graph"], hidden: [] });
  open("sidebar", "areas", {}).press("Reset sidebar");
  await back();
  sidebarNavPrefs.set(newer);
  await redoNext();
  expect(sidebarNavPrefs.get()).toEqual({ pinned: [], hidden: [] });
  await back();
  expect(sidebarNavPrefs.get()).toEqual(newer);
});

// MARK: Konto

const member = { url: "https://a.example", token: "bdu_a" };
const me = (url: string) => url.endsWith("/members/v1/me") ? Response.json({ role: "member", login: "anna@a" }) : undefined;

it("signing out that did not reach the server keeps the member signed in and offers another try", async () => {
  let answer: () => Promise<Response> | Response = offline;
  serve((url) => url.endsWith("/me/logout") ? answer() : me(url));
  const left = vi.fn();
  ui = mount(<MemberAccount server={member} onSignedOut={left} />);
  await vi.waitFor(() => expect(ui!.button("anna@a")).toBeDefined());
  ui.press("anna@a");
  await vi.waitFor(() => expect(ui!.button("Sign out")).toBeDefined());
  ui.press("Sign out");
  inDialog("Sign out");
  await vi.waitFor(() => expect(dialogText()).toContain("You are still signed in"));
  expect(left).not.toHaveBeenCalled();
  // Kennt der Server die Anmeldung nicht mehr, ist sie zu Ende.
  answer = () => Response.json({ error: "Access revoked" }, { status: 401 });
  inDialog("Try again");
  await vi.waitFor(() => expect(left).toHaveBeenCalledOnce());
});

it("a member with text the server does not have yet reads it before signing out, and can copy it", async () => {
  const asked = vi.fn(() => Response.json({}));
  serve((url) => url.endsWith("/me/logout") ? asked() : me(url));
  const copied = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
  const left = vi.fn();
  let unsent: string | undefined = "an hour of work";
  ui = mount(<MemberAccount server={member} unsent={async () => unsent} onSignedOut={left} />);
  const ask = async () => {
    await vi.waitFor(() => expect(ui!.button("anna@a")).toBeDefined());
    ui!.press("anna@a");
    await vi.waitFor(() => expect(ui!.button("Sign out")).toBeDefined());
    ui!.press("Sign out");
  };
  await ask();
  await vi.waitFor(() => expect(dialogText()).toContain("Some of your text isn’t on the server yet"));
  expect(asked).not.toHaveBeenCalled();
  inDialog("Copy text");
  await vi.waitFor(() => expect(copied).toHaveBeenCalledWith("an hour of work"));
  inDialog("Cancel");
  await vi.waitFor(() => expect(document.querySelector("[data-testid=sign-out-unsent]")).toBeNull());
  expect([asked.mock.calls.length, left.mock.calls.length]).toEqual([0, 0]);
  // Alles angekommen: die gewohnte Rückfrage
  unsent = undefined;
  await ask();
  await vi.waitFor(() => expect(dialogText()).toContain("You can sign in again any time."));
  inDialog("Sign out");
  await vi.waitFor(() => expect(left).toHaveBeenCalledOnce());
});

it("the owner reads it too when signing out did not work", async () => {
  saved = { url: "https://a.example", token: "bdo_a" };
  serve((url) => url.endsWith("/account/v1/logout") ? offline() : url.endsWith("/account/v1") ? Response.json({ configured: true, login: "me@a", session: true, manage: true, tokenRemote: false, recoveryCodes: 9 }) : undefined);
  open("sync", "sync-server", {});
  const menu = () => [...document.querySelectorAll<HTMLElement>("button[aria-haspopup=menu]")].find((b) => b.closest("form") === null)!;
  await vi.waitFor(() => expect(menu()).toBeDefined());
  flushSync(() => menu().click());
  const item = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Sign out"));
  await vi.waitFor(() => expect(item()).toBeDefined());
  flushSync(() => item()!.click());
  await vi.waitFor(() => expect(dialogText()).toContain("Sign out on this device?"));
  inDialog("Sign out");
  await vi.waitFor(() => expect(dialogText()).toContain("You are still signed in"));
  expect(saved).toBeDefined();
});

it("a late answer to an earlier sign-out changes nothing for the sign-in that is current now", async () => {
  const outs = [later<Response>(), later<Response>()], left = vi.fn();
  let n = 0;
  serve((url) => url.endsWith("/account/v1/logout") ? outs[n++]!.promise : url.endsWith("/account/v1") ? Response.json({ configured: true, login: "me@a", session: true, manage: true, tokenRemote: false, recoveryCodes: 9 }) : undefined);
  const draw = (token: string) => <AccountGroup server={{ url: "https://a.example", token }} onSession={async () => {}} onSignedOut={left} />;
  ui = mount(draw("bdo_a"));
  const signOut = async () => {
    const item = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Sign out"));
    await vi.waitFor(() => expect(ui!.button("Manage")).toBeDefined());
    ui!.press("Manage");
    await vi.waitFor(() => expect(item()).toBeDefined());
    flushSync(() => item()!.click());
    await vi.waitFor(() => expect(dialogText()).toContain("Sign out on this device?"));
    inDialog("Sign out");
  };
  // Solange das Abmelden läuft, nimmt die Zeile darunter nichts an.
  const waiting = () => ui!.button("Allow…")!.disabled || ui!.button("Allow…")!.getAttribute("aria-disabled") === "true";
  await signOut();
  ui.render(draw("bdo_b"));
  await signOut();
  expect(waiting()).toBe(true);
  outs[0]!.resolve(Response.json({ ok: true }));
  await settle();
  expect(left).not.toHaveBeenCalled();
  expect(waiting()).toBe(true);
  outs[1]!.resolve(Response.json({ ok: true }));
  await vi.waitFor(() => expect(left).toHaveBeenCalledOnce());
});

it("a member can sign out and load the account again while the server does not answer", async () => {
  let down = true;
  serve((url) => down ? offline() : me(url));
  ui = mount(<MemberAccount server={member} onSignedOut={() => {}} />);
  await vi.waitFor(() => expect(ui!.button("Your account")).toBeDefined());
  ui.press("Your account");
  await vi.waitFor(() => expect(ui!.button("Sign out")).toBeDefined());
  down = false;
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Reload account"))!.click());
  await vi.waitFor(() => expect(ui!.button("anna@a")).toBeDefined());
});

function Security({ onChanged }: { onChanged?: () => void }) {
  const { items, dialogs } = useSignInSecurity(member, onChanged ? { onChanged } : {});
  return <>{items.map((i) => i.label ? <button key={i.label} type="button" onClick={() => i.onSelect?.()}>{i.label}</button> : null)}{dialogs}</>;
}

it("sign-in options that could not be loaded can be loaded again", async () => {
  let down = true;
  serve((url) => url.endsWith("/two-factor/v1") ? down ? Response.json({}, { status: 503 }) : Response.json({ available: true, enabled: false }) : undefined);
  ui = mount(<Security />);
  await vi.waitFor(() => expect(ui!.button("Reload sign-in options")).toBeDefined());
  down = false;
  ui.press("Reload sign-in options");
  await vi.waitFor(() => expect(ui!.button("Turn on two-step sign-in…")).toBeDefined());
  expect(ui.button("Reload sign-in options")).toBeUndefined();
});

it("a change that worked counts even when the new state cannot be loaded", async () => {
  let down = false;
  serve((url) => {
    if (url.endsWith("/two-factor/v1/off")) { down = true; return Response.json({ ok: true }); }
    return url.endsWith("/two-factor/v1") ? down ? offline() : Response.json({ available: true, enabled: true, recoveryCodes: 9 }) : undefined;
  });
  const changed = vi.fn();
  ui = mount(<Security onChanged={changed} />);
  await vi.waitFor(() => expect(ui!.button("Turn off two-step sign-in…")).toBeDefined());
  ui.press("Turn off two-step sign-in…");
  ui.type("Password", "a long enough password");
  inDialog("Turn off");
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(ui.button("Turn off two-step sign-in…")).toBeUndefined();
  expect(ui.button("Reload sign-in options")).toBeDefined();
});

it("recovery codes that could not be copied say how to keep them", async () => {
  vi.stubGlobal("navigator", { userAgent: "", clipboard: { writeText: offline } });
  ui = mount(<RecoveryCodes codes={["aaaa-bbbb"]} twoFactor onClose={() => {}} />);
  ui.press("Copy codes");
  await vi.waitFor(() => expect(dialogText()).toContain("Couldn’t copy"));
  expect(ui.text()).toContain("aaaa-bbbb");
});

// MARK: Mitglieder

it("member questions name the account, and a reset code comes alone and says when copying failed", async () => {
  vi.stubGlobal("navigator", { userAgent: "", clipboard: { writeText: offline } });
  const reload = later<Response>();
  let lists = 0;
  const list = () => Response.json({ members: [{ id: "1", login: "alex@one", name: "Alex", role: "member", twoFactor: true }], invites: [] });
  serve((url) => url.endsWith("/members/v1") ? lists++ ? reload.promise : list() : url.endsWith("/reset") ? Response.json({ id: "c", code: "bdi_abc", expiresAt: 0 }) : undefined);
  ui = mount(<MembersGroup server={{ url: "https://a.example", token: "bdo_a" }} />);
  await vi.waitFor(() => expect(ui!.button("Manage")).toBeDefined());
  const ask = async (label: string) => {
    const item = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith(label));
    ui!.press("Manage");
    await vi.waitFor(() => expect(item()).toBeDefined());
    flushSync(() => item()!.click());
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")).not.toBeNull());
    return dialogText();
  };
  for (const label of ["Make admin", "Turn off two-step"]) {
    expect(await ask(label)).toContain("alex@one");
    inDialog("Cancel");
    await vi.waitFor(() => expect(document.querySelector("dialog[open]")).toBeNull());
  }
  expect(await ask("Reset password")).toContain("alex@one");
  inDialog("Create code");
  // Die Liste lädt noch: nur der Code steht da, die Rückfrage ist zu.
  await vi.waitFor(() => expect(dialogText()).toContain("bdi_abc"));
  expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
  inDialog("Copy");
  await vi.waitFor(() => expect(dialogText()).toContain("Couldn’t copy"));
  reload.resolve(list());
  await settle();
});

it("a session that ends because of our own sign-out is not taken for access that was removed", async () => {
  const answer = later<Response>(), server = { url: "https://race.example", token: "bdu_race" };
  vi.stubGlobal("fetch", vi.fn(() => answer.promise));
  expect(signedOutHere(server.token)).toBe(false);
  const out = signOutMember(server);
  expect(signedOutHere(server.token)).toBe(true);
  answer.resolve(Response.json({ error: "busy" }, { status: 500 }));
  await expect(out).rejects.toThrow();
  expect(signedOutHere(server.token)).toBe(false);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  await signOutMember(server);
  expect(signedOutHere(server.token)).toBe(true);
});

it("can undo the daily layout without losing saved pins", async () => {
  const personal = { pinned: ["drive", "graph"], hidden: ["mail"] };
  sidebarNavPrefs.set(personal);
  open("sidebar", "areas", {}).press("Use daily sidebar");
  expect(sidebarNavPrefs.get()).toMatchObject({ pinned: [], hidden: ["mail"], lowered: ["team"] });
  await undoNext(async step => { await (step.undo as () => Promise<unknown>)(); return true; });
  expect(sidebarNavPrefs.get()).toEqual(personal);
});
