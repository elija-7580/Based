// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Abnahme 22.12.2026: Google Calendar mit der Google-Anmeldung, die der Server für Gmail schon hat. Eine erneute
// Zustimmung, kein zweites Konto; eine zurückgenommene Zustimmung ergibt einen Satz mit „Sign in again“.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { mergeAccounts } from "../connections/model.js";
import type { ConnectionItem } from "../connections/sources.js";

const SERVER = { url: "https://test.invalid", token: "example" };
const MAIL = { id: "a1", email: "Ann@Example.org", user: "Ann@Example.org", name: "Ann", auth: "google" };
const { mail, wait } = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { availability: "ready", accounts: [] as unknown[] };
  return {
    wait: vi.fn(async () => "code-example"),
    mail: {
      state, listeners, init: vi.fn(async () => undefined), refresh: vi.fn(async () => undefined), getState: () => state,
      subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, serverURL: () => "https://test.invalid",
    },
  };
});
vi.mock("../mail/store.js", () => ({ serverAccess: async () => SERVER, mailStore: () => mail }));
vi.mock("../desktop.js", async (original) => ({ ...(await original<typeof import("../desktop.js")>()), isTauri: () => false }));
vi.mock("../connections/oauth.js", () => ({ waitAtServer: wait, googleClientProblem: () => undefined }));

const { caldavConnectionSource, caldavStore } = await import("./caldav.js");
const { GoogleCalendarForm, addGoogleCalendar } = await import("./googleCalendar.js");

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); });

const GOOGLE = { id: "google-a1", name: "Google Calendar", server: "https://apidata.googleusercontent.com/caldav/v2/ann%40example.org/user", user: "ann@example.org", auth: "google", mailbox: "a1" };
const button = (name: string) => [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === name)!;

/** Der Based-Server als Fake: Konten, Termine und die Google-Anmeldung; `calls` hält, was gesendet wurde. */
function serve(now: { accounts: unknown[]; events?: () => Response }) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(SERVER.url, "").split("?")[0]!;
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path, body });
    if (path === "/calendar/v1/accounts") return Response.json({ accounts: now.accounts });
    if (path === "/calendar/v1/events") return now.events?.() ?? Response.json({ calendars: [], events: [] });
    if (path === "/mail/v1/gmail/config") return Response.json({ configured: true, calendarAvailable: true, includeCalendar: false });
    if (path === "/mail/v1/gmail/start") return Response.json({ state: "s1", url: "https://accounts.google.com/o/oauth2/v2/auth?state=s1" });
    if (path === "/mail/v1/gmail/finish") { now.accounts = [GOOGLE]; return Response.json({ account: MAIL }); }
    return Response.json({ error: "unexpected " + path }, { status: 500 });
  }));
  return calls;
}

it("eine bestehende Google-Anmeldung bekommt den Kalender mit genau einer erneuten Zustimmung, ohne zweites Konto", async () => {
  mail.state.accounts = [MAIL];
  const now = { accounts: [] as unknown[] };
  const calls = serve(now);
  const popup = { location: { replace: vi.fn() }, close: vi.fn(), opener: window, closed: false };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await caldavStore().load(true);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const done = vi.fn();
  try {
    flushSync(() => root.render(<GoogleCalendarForm onDone={done} onCancel={vi.fn()} />));
    await vi.waitFor(() => expect(button("Sign in with Google").disabled).toBe(false));
    // Kein Feld für Client oder Passwort, und der Satz sagt, was bleibt.
    expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).toContain("already signed in to Google as Ann@Example.org");
    expect(host.textContent).toContain("no second account is added");
    flushSync(() => button("Sign in with Google").click());
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("Connected Google Calendar for Ann@Example.org."));
    const starts = calls.filter((c) => c.path === "/mail/v1/gmail/start");
    expect(starts).toHaveLength(1);
    // `keep`: Kontakte und Werkzeuge der Anmeldung bleiben; kein Client-Secret aus dem Browser.
    expect(starts[0]!.body).toEqual({ redirect: "https://test.invalid/oauth/callback", accountID: "a1", includeCalendar: true, keep: true });
    expect(calls.find((c) => c.path === "/mail/v1/gmail/finish")!.body).toEqual({ state: "s1", code: "code-example" });
    expect(popup.location.replace).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s1");
    expect(mail.refresh).toHaveBeenCalled();
    // Der Kalender steht danach als Konto da und in Connections in derselben Zeile wie das Postfach.
    const rows = caldavConnectionSource().items();
    expect(rows).toMatchObject([{ id: "caldav:google-a1", offerID: "caldav:google", account: "ann@example.org", state: "configured", stateText: "Google Calendar" }]);
    const gmail: ConnectionItem = { id: "mail:a1", offerID: "mail:google", account: "ann@example.org", group: "accounts", name: "Ann", icon: "mail", state: "connected", actions: [{ id: "remove", label: "Remove", danger: true, run: async () => undefined }] };
    const merged = mergeAccounts([gmail, ...rows]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: "Ann", detail: "ann@example.org · Mail and Calendar", offerIDs: ["mail:google", "caldav:google"] });
    // Nur den Kalender trennen bleibt eine eigene Aktion; „Remove“ ist die der Anmeldung.
    expect(merged[0]!.actions.map((a) => a.label)).toEqual(["Check again", "Disconnect calendar", "Remove"]);
    // Für Chat und Agenten gibt es über diese Verbindung keine Werkzeuge.
    expect(caldavStore().tools()).toBeUndefined();
  } finally { root.unmount(); host.remove(); }
});

it("the mailbox action uses the selected Gmail sign-in even if another calendar is down", async () => {
  mail.state.accounts = [{ ...MAIL, id: "a0", email: "other@example.org" }, MAIL];
  const calls = serve({
    accounts: [{ id: "c", name: "Team", user: "cal@example.org", server: "https://calendar.example.org/" }],
    events: () => Response.json({ problems: [{ account: "c", message: "Calendar unavailable." }] }, { status: 502 }),
  });
  await caldavStore().load(true);
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  try {
    flushSync(() => root.render(<GoogleCalendarForm mailbox="a1" onDone={vi.fn()} onCancel={vi.fn()} />));
    await vi.waitFor(() => expect(button("Sign in with Google")?.disabled).toBe(false));
    expect(document.body.textContent).toContain(MAIL.email);
    expect(document.body.textContent).not.toContain("other@example.org");
    expect(button("Use another Google account")).toBeUndefined();
    expect(calls.filter(c => c.path.endsWith("/config"))).toMatchObject([{ body: { accountID: "a1" } }]);
  } finally { root.unmount(); document.body.querySelector("main")?.remove(); }
});

it("eine zurückgenommene Zustimmung steht als Satz an der Zeile, mit „Sign in again“ statt „Check again“", async () => {
  mail.state.accounts = [MAIL];
  const sentence = "Google no longer lets Based use this calendar. Sign in again to bring it back.";
  const now = { accounts: [GOOGLE] as unknown[], events: () => Response.json({ error: sentence, problems: [{ account: "google-a1", message: sentence, signIn: true }] }, { status: 502 }) };
  const calls = serve(now);
  vi.spyOn(window, "open").mockReturnValue({ location: { replace: vi.fn() }, close: vi.fn(), opener: window, closed: false } as unknown as Window);
  await caldavStore().load(true);
  expect(caldavStore().getState()).toMatchObject({ failed: true, problems: [{ account: "google-a1", signIn: true }] });
  const [row] = caldavConnectionSource().items();
  expect(row).toMatchObject({ state: "reconnect", stateText: sentence });
  expect(row!.actions.map((a) => a.label)).toEqual(["Sign in again", "Disconnect calendar"]);
  // „Sign in again“ ist dieselbe Anmeldung noch einmal (kein neues Konto), danach lädt der Kalender wieder.
  now.events = () => Response.json({ calendars: [{ id: "c1", name: "ann@example.org", readOnly: false }], events: [] });
  await row!.actions[0]!.run();
  expect(calls.filter((c) => c.path === "/mail/v1/gmail/start").map((c) => c.body)).toEqual([{ redirect: "https://test.invalid/oauth/callback", accountID: "a1", includeCalendar: true, keep: true }]);
  expect(caldavStore().getState()).toMatchObject({ failed: false, problems: [] });
  expect(caldavConnectionSource().items()[0]).toMatchObject({ state: "configured" });
});

it("ein gestörtes Konto unter mehreren nennt seinen Grund, die anderen bleiben in Ordnung; die Ansicht schreibt mit `view`", async () => {
  mail.state.accounts = [MAIL];
  const icloud = { id: "c9", name: "iCloud", server: "https://caldav.icloud.com", user: "ann@icloud.com" };
  const now = { accounts: [icloud, GOOGLE] as unknown[], events: () => Response.json({ calendars: [], events: [], problems: [{ account: "google-a1", message: "Google could not be reached.", extra: 1 }] }) };
  const calls = serve(now);
  await caldavStore().load(true);
  const rows = caldavConnectionSource().items();
  expect(rows.map((r) => [r.id, r.state, r.stateText])).toEqual([
    ["caldav:c9", "configured", "CalDAV · access depends on the calendar"],
    ["caldav:google-a1", "reconnect", "Google could not be reached."],
  ]);
  expect(rows[1]!.actions[0]!.label).toBe("Check again");
  // Mit einem Passwort-Konto bekommt der Chat dessen Werkzeuge; Google bleibt am Server davon ausgenommen.
  expect(caldavStore().tools()).toBeDefined();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ text: "Created.", isError: false }));
  await caldavStore().run("calendar_create", { title: "Lunch" });
  const sent = vi.mocked(fetch).mock.calls.at(-2)!;
  expect(JSON.parse(String(sent[1]?.body))).toEqual({ name: "calendar_create", input: { title: "Lunch" }, view: true });
  expect(calls.length).toBeGreaterThan(0);
  // Verschwindet das Postfach (Anmeldung entfernt), holt der Kalender seine Liste neu: am Server ist er mit weg.
  now.accounts = [icloud];
  mail.state.accounts = [];
  for (const fn of mail.listeners) fn();
  await vi.waitFor(() => expect(caldavStore().getState().accounts.map((a) => a.id)).toEqual(["c9"]));
});

it("does not confirm a Google calendar when only a different mailbox has access", async () => {
  mail.state.accounts = [MAIL];
  const now = { accounts: [] as unknown[] };
  serve(now);
  vi.spyOn(window, "open").mockReturnValue({ location: { replace: vi.fn() }, close: vi.fn(), closed: false } as unknown as Window);
  await caldavStore().load(true);
  const request = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(input)).pathname.endsWith("/finish")) {
      now.accounts = [{ ...GOOGLE, id: "other", mailbox: "other" }];
      return Response.json({ account: MAIL });
    }
    return request(input as string, init);
  });
  await expect(addGoogleCalendar(MAIL.id)).rejects.toThrow("Calendar access was not confirmed");
});

it("does not report calendar success when consent worked but the selected account could not be read", async () => {
  mail.state.accounts = [MAIL];
  serve({ accounts: [], events: () => Response.json({ calendars: [], events: [], problems: [{ account: GOOGLE.id, message: "Unavailable" }] }) });
  vi.spyOn(window, "open").mockReturnValue({ location: { replace: vi.fn() }, close: vi.fn(), closed: false } as unknown as Window);
  await caldavStore().load(true);
  await expect(addGoogleCalendar(MAIL.id)).rejects.toThrow("calendars could not be read");
  expect(caldavConnectionSource().items()[0]?.state).toBe("reconnect");
});
