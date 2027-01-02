// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht der Einstellungen (E14, 27.12.2026): Es zählt die jüngste Antwort, und Einmaliges geht nicht verloren.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountInfo } from "../../shell/account.js";
import type { Retention } from "../../shell/activityLog.js";
import type { BackupReport } from "../../shell/backupStatus.js";
import { diagnosticsLog } from "../../shell/diagnostics.js";
import { later, mount, settle } from "../../shell/testDom.js";
import type { ShellState } from "../../worker/client.js";
import { AccountGroup } from "./AccountGroup.js";
import { ActivityLogSection } from "./ActivityLog.js";
import { ActivityRetention } from "./ActivityRetention.js";
import { BackupStatusRow } from "./BackupStatusRow.js";
import { LogSection, ReportsSection } from "./diagnostics.js";
import type { SettingsSectionProps } from "./registry.js";

const h = vi.hoisted(() => ({ backups: vi.fn(), retention: vi.fn(), save: vi.fn(), activity: vi.fn(), exported: vi.fn(), info: vi.fn(), codes: vi.fn(), list: vi.fn(), copy: vi.fn(), changed: [] as (() => void)[] }));
const server = { url: "https://based.example.org", token: "t" };
vi.mock("../../shell/backupStatus.js", async (load) => ({ ...(await load<object>()), readBackupStatus: h.backups }));
vi.mock("../../shell/activityLog.js", async (load) => ({ ...(await load<object>()), readRetention: h.retention, saveRetention: h.save, readActivity: h.activity, exportActivity: h.exported }));
vi.mock("../../shell/download.js", () => ({ download: () => undefined }));
vi.mock("../../shell/copyText.js", () => ({ copyText: h.copy }));
vi.mock("../../shell/account.js", async (load) => ({ ...(await load<object>()), accountInfo: h.info, accountConfigured: async () => true, newRecoveryCodes: h.codes }));
vi.mock("../../shell/storage.js", async (load) => ({ ...(await load<object>()), syncConfig: { subscribe: () => () => undefined, get: () => server, load: async () => server } }));
vi.mock("../../shell/reportStore.js", async (load) => ({ ...(await load<object>()), reportStore: async () => ({ kind: "browser", list: h.list }), onReportsChanged: (f: () => void) => { h.changed.push(f); return () => undefined; } }));

let ui: ReturnType<typeof mount>;
const props = { client: {}, state: { titles: new Map() } as unknown as ShellState, navigate: () => {}, appearance: {} } as unknown as SettingsSectionProps;
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 404 }))));
afterEach(() => { ui.unmount(); vi.unstubAllGlobals(); for (const f of Object.values(h)) if (typeof f === "function") f.mockReset(); h.changed.length = 0; });

it("E14-031: eine späte alte Antwort räumt die Warnung über das Backup nicht wieder weg", async () => {
  const old = later<BackupReport[]>();
  h.backups.mockReturnValueOnce(old.promise).mockResolvedValue([{ source: "folder", state: "failed" }]);
  ui = mount(<BackupStatusRow server={server} />);
  window.dispatchEvent(new Event("focus"));
  await settle();
  const warning = ui.text();
  expect(warning).toContain("Backups");
  old.resolve([{ source: "folder", state: "ok", ageMs: 1000 }]);
  await settle();
  expect(ui.text()).toBe(warning);
});

it("E14-006: „Save and delete“ nennt die jüngste Zählung, nicht eine frühere", async () => {
  const state = (expired?: Record<string, number>): Retention => ({ years: 0, canChange: true, hasAccount: true, ...(expired ? { expired } : {}) });
  const first = later<Retention>(), second = later<Retention>();
  h.retention.mockResolvedValueOnce(state()).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  ui = mount(<ActivityRetention server={server} onChanged={() => undefined} />);
  await settle();
  ui.press("Change how long entries are kept");
  ui.press("Cancel");
  ui.press("Change how long entries are kept");
  flushSync(() => document.querySelector<HTMLElement>("[data-testid=retention-years]")!.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=option], [role=menuitemradio]")].find((e) => e.textContent?.includes("1 year"))!.click());
  first.resolve(state({ 1: 3 }));
  await settle();
  expect(ui.text()).not.toMatch(/\b3 (older )?entries/);
  second.resolve(state({ 1: 41 }));
  await settle();
  expect(ui.text()).toContain("41");
  expect(ui.button("Save and delete")).toBeDefined();
});

it("E14-019: nach einem Export gilt der Filter von jetzt, nicht der von vorher", async () => {
  const saving = later<unknown>();
  h.activity.mockImplementation(async (_s: unknown, o: { category?: string } = {}) => ({ state: "ok", entries: [{ seq: 1, at: 0, action: o.category ? "device.removed" : "account.signIn", actor: { kind: "owner", label: o.category || "alles" } }], more: false }));
  h.exported.mockReturnValue(saving.promise);
  h.retention.mockResolvedValue(undefined);
  ui = mount(<ActivityLogSection {...props} />);
  await settle();
  expect(h.activity).toHaveBeenCalledTimes(1);
  const menu = document.querySelector<HTMLElement>("[data-testid=activity-export] button")!;
  flushSync(() => menu.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => /CSV/i.test(e.textContent ?? ""))!.click());
  await settle();
  flushSync(() => document.querySelector<HTMLElement>("[data-testid=activity-filter]")!.click());
  await settle();
  const options = [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=option], [role=menuitemradio]")].filter((e) => !/CSV|JSON/i.test(e.textContent ?? ""));
  flushSync(() => options[1]!.click());
  await settle();
  const chosen = h.activity.mock.calls.at(-1)![1].category as string;
  expect(chosen).toBeTruthy();
  saving.resolve({ name: "x.csv", data: new Uint8Array(), mime: "text/csv" });
  await settle();
  expect(h.activity.mock.calls.at(-1)![1].category).toBe(chosen);
  expect(ui.text()).toContain(chosen);
});

it("E14-007: neue Wiederherstellungs-Codes bleiben stehen, auch wenn der Zugang danach weg ist", async () => {
  const info = { configured: true, manage: true, session: "s", login: "me@example.org", recoveryCodes: 8, tokenAccess: true } as unknown as AccountInfo;
  h.info.mockResolvedValue(info);
  h.codes.mockResolvedValue({ recoveryCodes: ["aaaa-bbbb-cccc", "dddd-eeee-ffff"] });
  const draw = (denied: boolean) => <AccountGroup server={server} denied={denied} onSession={async () => undefined} onSignedOut={() => undefined} />;
  ui = mount(draw(false));
  await settle();
  const more = [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-haspopup") === "menu")!;
  flushSync(() => more.click());
  await settle();
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("New recovery codes"))!.click());
  ui.type("Password", "a long enough password");
  ui.press("Create codes");
  await settle();
  expect(ui.text()).toContain("aaaa-bbbb-cccc");
  ui.render(draw(true));
  await settle();
  expect(ui.text()).toContain("aaaa-bbbb-cccc");
});

it("E14-032: lädt die Liste der Berichte nicht, bleiben die bekannten stehen, statt „No reports yet“", async () => {
  h.list.mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce([{ id: "a", note: "Menü hing", createdAt: "2026-12-27T10:00:00Z", events: 1, issues: 0 }]).mockRejectedValueOnce(new Error("busy"));
  ui = mount(<ReportsSection {...props} />);
  await settle();
  expect(ui.text()).not.toContain("No reports yet");
  ui.press("Try again");
  await settle();
  expect(ui.text()).toContain("Menü hing");
  h.changed.at(-1)!();
  await settle();
  expect(ui.text()).toContain("Menü hing");
  expect(ui.button("Try again")).toBeDefined();
});

it("E14-033: „Copied“ steht nur beim Ausschnitt, der kopiert wurde", async () => {
  diagnosticsLog.add("warning", "erste Zeile");
  h.copy.mockResolvedValue(true);
  ui = mount(<LogSection {...props} />);
  flushSync(() => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.startsWith("Copy log"))!.click());
  await settle();
  expect(ui.text()).toContain("Copied");
  ui.type("Search the log", "erste");
  expect(ui.text()).not.toContain("Copied");
});

it("groups repeated notices once and clears them on losing access", async () => {
  h.activity.mockResolvedValue({ state: "ok", entries: [], more: false });
  h.retention.mockResolvedValue(undefined);
  const event = { id: "n1", rule: "success_after_failures" };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ status: "ok", notices: [event, event] }))
    .mockResolvedValueOnce(Response.json({}, { status: 403 })));
  ui = mount(<ActivityLogSection {...props} />);
  await settle();
  await settle();
  expect(ui.text()).toContain("Groups in the last 24 hours: 1");
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(ui.text()).not.toContain("Successful sign-in");
});

const declined = (values: object = {}) => ({ id: "d1", rule: "repeated_denial", first: 1000, last: 2000, count: 3, tool: "create_page", ...values });
const noticesOnly = () => {
  h.activity.mockResolvedValue({ state: "ok", entries: [], more: false });
  h.retention.mockResolvedValue(undefined);
};

it("#855: opens the run of a notice, and offers nothing where the server names none", async () => {
  noticesOnly();
  const navigate = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", notices: [
    declined({ runID: "run-1" }), declined({ id: "d2", tool: "send_mail", rule: "repeated_policy_block" }),
  ] })));
  ui = mount(<ActivityLogSection {...props} navigate={navigate} />);
  await settle();
  expect(ui.text()).toContain("create page · 3 requests declined");
  expect(ui.text()).toContain("send mail · 3 requests blocked by rules");
  expect(ui.button("Open run: send mail")).toBeUndefined();
  ui.press("Open run: create page");
  await settle();
  expect(navigate.mock.calls).toEqual([[{ name: "agent", id: "run-1" }]]);
});

it("#854: shows notices while entries are still loading and after they failed to load", async () => {
  const loading = later<unknown>();
  h.activity.mockReturnValue(loading.promise);
  h.retention.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "ok", notices: [declined()] })));
  ui = mount(<ActivityLogSection {...props} />);
  await settle();
  expect(ui.text()).toContain("create page · 3 requests declined");
  loading.reject(new Error("Could not load the activity log."));
  await settle();
  expect(ui.text()).toContain("Could not load the activity log.");
  expect(ui.text()).toContain("create page · 3 requests declined");
});

it("#854: keeps known notices through a failed check and removes them when access ends", async () => {
  noticesOnly();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ status: "ok", notices: [declined({ runID: "run-1" })] }))
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({}, { status: 403 })));
  ui = mount(<ActivityLogSection {...props} />);
  await settle();
  expect(ui.text()).not.toContain("could not be checked");
  expect(ui.button("Open run: create page")).toBeDefined();
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(ui.text()).toContain("create page · 3 requests declined");
  expect(ui.text()).toContain("Some recent activity could not be checked.");
  expect(ui.button("Open run: create page")).toBeUndefined();
  window.dispatchEvent(new Event("online"));
  await settle();
  expect(ui.text()).not.toContain("create page");
  expect(ui.button("Open run: create page")).toBeUndefined();
});
