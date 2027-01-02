// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wie oft die App den Server nach Terminen fragt: dieselbe Woche nicht zugleich zweimal, nach dem Speichern immer neu,
// und nach einem langsamen Konto von selbst noch einmal.
import { CALENDAR_UNSURE } from "@based/brain/calendar";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hiddenCalendarIDs } from "../shell/storage.js";
import { calendarKey } from "./known.js";

vi.mock("../mail/store.js", () => ({
  serverAccess: async () => ({ url: "https://test.invalid", token: "example" }),
  mailStore: () => ({ getState: () => ({ accounts: [], availability: "ready" }), subscribe: () => () => {} }),
}));
const { caldavStore } = await import("./caldavStore.js");
const { calendarStore } = await import("./store.js");
const { caldavConnectionSource } = await import("./caldav.js");
const { lastRead, mergeAccounts, readTime } = await import("../connections/model.js");

const ACCOUNT = { id: "a", name: "iCloud", user: "ann", server: "https://caldav.icloud.com/" };
let asked: string[] = [];
let answer: () => object;
let gate: Promise<void> | undefined;
beforeEach(() => {
  asked = [];
  gate = undefined;
  answer = () => ({ calendars: [], events: [] });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(`${init?.method ?? "GET"} ${url.pathname}${url.searchParams.get("partial") ? " partial" : ""}`);
    if (url.pathname.endsWith("/accounts")) return Response.json({ accounts: [ACCOUNT] });
    if (url.pathname.endsWith("/tool")) return Response.json({ text: "ok", isError: false });
    const body = answer();
    await gate;
    return Response.json(body);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const EVENTS = "GET /calendar/v1/events";

it("retries when the only account is pending and the server returns 502, then publishes its events", async () => {
  vi.useFakeTimers();
  const store = caldavStore(), serve = globalThis.fetch;
  let pending = true;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) =>
    pending && String(input).includes("/events?")
      ? Response.json({ problems: [{ account: ACCOUNT.id, message: "Reading calendars", pending: true }] }, { status: 502 })
      : serve(input as string, init));
  await store.load(true);
  expect(caldavConnectionSource().items()[0]?.state).toBe("connecting");
  pending = false;
  answer = () => ({ calendars: [{ id: "c", name: "Team", readOnly: false }], events: [{ id: "team", title: "Check in" }] });
  await vi.advanceTimersByTimeAsync(3100);
  expect(store.getState().problems).toEqual([]);
  expect(calendarStore().getState().events.map(e => e.id)).toContain("team");
});

it("dieselbe Woche wird nicht zugleich zweimal gefragt, nach dem Speichern aber neu", async () => {
  const store = caldavStore();
  await store.load(true);
  asked = [];
  let open = () => {};
  gate = new Promise((r) => { open = r; });
  const one = store.eventsBetween(1, 2), two = store.eventsBetween(1, 2);
  answer = () => ({ calendars: [], events: [{ id: "new" }] });
  gate = undefined;
  await store.run("calendar_create_event", {});
  const three = store.eventsBetween(1, 2);
  open();
  expect(await one).toEqual([]);
  expect(await two).toEqual([]);
  // Die alte Abfrage lief noch, kennt den neuen Termin aber nicht: sie darf nicht mitgelesen werden.
  expect(await three).toEqual([{ id: "new" }]);
  expect(asked.filter((x) => x === EVENTS)).toHaveLength(2);
});

it("ein langsames Konto: die App fragt nach kurzer Zeit wieder, bis es geantwortet hat", async () => {
  vi.useFakeTimers();
  const store = caldavStore();
  answer = () => ({ calendars: [], events: [], problems: [{ account: "a", message: "slow", pending: true }] });
  await store.load(true);
  expect(store.getState().problems).toHaveLength(1);
  asked = [];
  await vi.advanceTimersByTimeAsync(3100);
  expect(asked).toEqual([EVENTS + " partial"]);
  answer = () => ({ calendars: [], events: [] });
  await vi.advanceTimersByTimeAsync(3100);
  expect(store.getState().problems).toHaveLength(0);
  asked = [];
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toEqual([]);
});

it("bleibt es stumm, hört das Fragen auf", async () => {
  vi.useFakeTimers();
  const store = caldavStore();
  answer = () => ({ calendars: [], events: [], problems: [{ account: "a", message: "slow", pending: true }] });
  await store.load(true);
  asked = [];
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(asked.length).toBeLessThanOrEqual(12);
  const [row] = caldavConnectionSource().items();
  expect(row).toMatchObject({ state: "reconnect", stateText: expect.stringMatching(/try again/i) });
  answer = () => ({ calendars: [], events: [] });
  await row!.actions.find(a => a.id === "reconnect")!.run();
  expect(store.getState().problems).toEqual([]);
});

it("eine unklare Antwort gilt nicht als gespeichert", async () => {
  const store = caldavStore();
  await store.load(true);
  const real = globalThis.fetch;
  for (const body of ["<html>proxy</html>", "{}", '{"text":"ok"}', "null"]) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/tool?") ? new Response(body, { status: 200 }) : real(input as string, init)));
    await expect(store.run("calendar_create_event", {}), body).rejects.toThrow(/did not confirm/);
  }
});

it("ein anderes Fenster nennt die Konten, deren Termine darin fehlen, auch wenn die nächsten Tage vollständig sind", async () => {
  const store = caldavStore();
  await store.load(true);
  expect(store.getState().problems).toHaveLength(0);
  answer = () => ({ calendars: [], events: [{ id: "x" }], problems: [{ account: "a", message: "unreachable" }] });
  expect(await store.rangeBetween(5, 6, true)).toEqual({ events: [{ id: "x" }], problems: [{ account: "a", message: "unreachable" }] });
});

it("Lesen hat eine Frist, Schreiben nicht (nach einem Abbruch wüsste niemand, ob der Termin angelegt ist)", async () => {
  const store = caldavStore();
  await store.load(true);
  await store.eventsBetween(100, 200);
  await store.run("calendar_create_event", {});
  const calls = vi.mocked(fetch).mock.calls.map(([url, init]) => [new URL(String(url)).pathname, init?.signal instanceof AbortSignal] as const);
  expect(calls.filter(([p]) => p.endsWith("/events")).every(([, timed]) => timed)).toBe(true);
  expect(calls.find(([p]) => p.endsWith("/tool"))?.[1]).toBe(false);
});

it("kam keine Antwort, ist dasselbe noch einmal dieselbe Handlung, und die Meldung sagt, dass es offen ist", async () => {
  const store = caldavStore();
  await store.load(true);
  const real = globalThis.fetch, ops: (string | null)[] = [];
  let reply = (): Response => { throw new TypeError("Failed to fetch"); };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/tool")) return real(input as string, init);
    ops.push(url.searchParams.get("op"));
    return reply();
  }));
  const create = () => store.run("calendar_create_event", { title: "Lunch" });
  asked = [];
  await expect(create()).rejects.toThrow("Your Based server did not answer. " + CALENDAR_UNSURE);
  // Der Kalender zeigt danach, was wirklich dort steht.
  await vi.waitFor(() => expect(asked).toContain(EVENTS + " partial"));
  reply = () => new Response("<html>502</html>", { status: 502 });
  await expect(create()).rejects.toThrow(CALENDAR_UNSURE);
  reply = () => Response.json({ text: "Calendar failed: No answer. " + CALENDAR_UNSURE, isError: true });
  await expect(create()).rejects.toThrow("No answer. " + CALENDAR_UNSURE);
  reply = () => Response.json({ text: "ok", isError: false });
  await create();
  await create();
  expect(ops[0]).toMatch(/^[\w-]{36}$/);
  expect(ops.slice(0, 4)).toEqual([ops[0], ops[0], ops[0], ops[0]]);
  expect(ops[4]).not.toBe(ops[0]);
});

it("sind die Konten nicht zu lesen, steht der Grund da, und nach dem nächsten Laden nicht mehr", async () => {
  const store = caldavStore(), real = globalThis.fetch;
  let status = 0;
  const source = caldavConnectionSource();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/accounts")) return real(input as string, init);
    if (!status) throw new TypeError("Failed to fetch");
    return Response.json({ accounts: [] , ...(status === 200 ? {} : { error: "No." }) }, { status });
  }));
  (store as unknown as { state: object }).state = { accounts: [], loaded: false, problems: [] };
  await store.load(true);
  expect(source.problem!()).toBe("Your Based server could not be reached.");
  for (const [s, reason] of [[503, "No."], [403, undefined], [404, undefined], [200, undefined]] as const) {
    status = s;
    await store.load(true);
    expect(source.problem!(), String(s)).toBe(reason);
  }
});

it("eine späte Antwort bringt weder ein getrenntes Konto noch einen alten Stand zurück (E6-008)", async () => {
  const store = caldavStore(), shown = vi.spyOn(calendarStore(), "setWritable");
  await store.load(true);
  let open = () => {};
  gate = new Promise((r) => { open = r; });
  answer = () => ({ calendars: [{ id: "old", name: "Old", readOnly: false }], events: [{ id: "old" }] });
  const late = store.loadEvents();
  await vi.waitFor(() => expect(asked.at(-1)).toContain("events"));
  gate = undefined;
  answer = () => ({ calendars: [], events: [] });
  shown.mockClear();
  await store.remove("a");
  open();
  await late;
  expect(store.getState().accounts).toEqual([]);
  expect(shown.mock.calls.flatMap(([, events]) => events)).toEqual([]);
});

it("keeps a pending calendar visible beside connected mail, then reports a failed read and recovers on retry", async () => {
  vi.useFakeTimers();
  const source = caldavConnectionSource();
  const account = () => mergeAccounts([
    { id: "mail:1", group: "accounts", name: "Mail", icon: "mail", account: ACCOUNT.user, state: "connected", actions: [] },
    ...source.items(),
  ])[0]!;
  answer = () => ({ calendars: [], events: [], problems: [{ account: ACCOUNT.id, message: "Reading calendars", pending: true }] });
  await caldavStore().load(true);
  expect(account()).toMatchObject({ serves: ["mail", "calendar"], state: "connecting", stateText: "Reading calendars" });
  answer = () => ({ calendars: [], events: [], problems: [{ account: ACCOUNT.id, message: "Calendar unavailable" }] });
  await vi.advanceTimersByTimeAsync(3100);
  expect(account()).toMatchObject({ state: "reconnect", stateText: "Calendar unavailable" });
  answer = () => ({ calendars: [{ id: "work", name: "Work", readOnly: false }], events: [] });
  await account().actions.find((a) => a.id === "reconnect")!.run();
  expect(source.items()[0]?.state).toBe("configured");
  expect(account().state).toBe("connected");
  expect(account().stateText).toBeUndefined();
});

it("does not mistake a malformed pending flag for a calendar still being read", async () => {
  vi.useFakeTimers();
  const source = caldavConnectionSource();
  answer = () => ({ calendars: [], events: [], problems: [{ account: ACCOUNT.id, message: "Calendar unavailable", pending: "false" }] });
  await caldavStore().load(true);
  expect(source.items()[0]).toMatchObject({ state: "reconnect", stateText: "Calendar unavailable" });
  answer = () => ({ calendars: [], events: [] });
  await vi.advanceTimersByTimeAsync(3100);
  expect(asked.filter(path => path === EVENTS + " partial")).toHaveLength(1);
});

it("keeps calendar names, visibility and last check with their account, including an empty account", async () => {
  const accounts = [ACCOUNT, { ...ACCOUNT, id: "b", user: "ben" }];
  const calendar = { id: "https://calendar.example.org/path/", name: "Team", readOnly: false };
  const store = caldavStore(), source = caldavConnectionSource();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ accounts }));
  answer = () => ({ calendars: [{ ...calendar, account: ACCOUNT.id }], events: [] });
  await store.load(true);
  expect(source.items().map(i => i.calendarRead)).toEqual([
    { empty: false, detail: expect.stringMatching(/^Editing allowed — Team · Agent access unverified · Last checked /) },
    { empty: true, detail: expect.stringMatching(/Check calendar access.*Last checked /) },
  ]);
  const original = hiddenCalendarIDs.get();
  try {
    hiddenCalendarIDs.set([calendarKey(calendar.id)]);
    const detail = source.items()[0]!.calendarRead!.detail;
    expect(detail).toContain("All calendars hidden");
    expect(detail).not.toContain(calendar.id);
  } finally { hiddenCalendarIDs.set(original); }
  // An older server provides the calendar without its owner. Don't guess.
  answer = () => ({ calendars: [calendar], events: [] });
  await store.loadEvents();
  expect(source.items().map(i => i.calendarRead)).toEqual([undefined, undefined]);
});

it("keeps the rights of identically named calendars separate without probing a write", async () => {
  const store = caldavStore();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ accounts: [ACCOUNT, { ...ACCOUNT, id: "b", user: "ben" }] }));
  answer = () => ({ calendars: [
    { id: "1", name: "Team", account: "a", readOnly: true },
    { id: "2", name: "Team", account: "b", readOnly: false },
  ], events: [] });
  await store.load(true);
  const rows = caldavConnectionSource().items();
  expect(rows[0]?.calendarRead?.detail).toContain("Read only — Team");
  expect(rows[1]?.calendarRead?.detail).toContain("Editing allowed — Team");
  expect(asked.every(path => path.startsWith("GET "))).toBe(true);
});

it("keeps the last successful read with the account that fails while an account of the same name still answers", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const before = new Date(2026, 11, 24, 9, 30), after = new Date(2026, 11, 28, 18, 0);
  const accounts = [ACCOUNT, { ...ACCOUNT, id: "b", user: "ben" }];
  const calendars = accounts.map(a => ({ id: a.id + "-team", name: "Team", account: a.id, readOnly: false }));
  const store = caldavStore(), rows = () => caldavConnectionSource().items();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ accounts }));
  answer = () => ({ calendars, events: [] });
  vi.setSystemTime(before);
  await store.load(true);

  vi.setSystemTime(after);
  answer = () => ({ calendars: [calendars[0]], events: [], problems: [{ account: "b", message: "The server did not answer." }] });
  await store.loadEvents();
  expect(rows()[0]).toMatchObject({ state: "configured", calendarRead: { detail: expect.stringContaining("Last checked " + readTime(after.getTime())) } });
  expect(rows()[1]).toMatchObject({ state: "reconnect", stateText: "The server did not answer.", calendarRead: { detail: lastRead(before.getTime()), empty: false } });

  // A withdrawn sign-in is no outage: what was read before proves nothing about today's access.
  answer = () => ({ calendars: [calendars[0]], events: [], problems: [{ account: "b", message: "Sign in again.", signIn: true }] });
  await store.loadEvents();
  expect(rows()[1]).toMatchObject({ state: "reconnect", stateText: "Sign in again." });
  expect(rows()[1]?.calendarRead).toBeUndefined();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await store.loadEvents();
  expect(rows().map(row => row.calendarRead?.detail)).toEqual([lastRead(after.getTime()), undefined]);

  // Another list of accounts starts without any proof, even for the account that stayed.
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ accounts: [accounts[1]] }));
  answer = () => ({ calendars: [], events: [], problems: [{ account: "b", message: "The server did not answer." }] });
  await store.load(true);
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.calendarRead).toBeUndefined();
  expect(asked.every(path => path.startsWith("GET "))).toBe(true);
});

it.each<{ says: string; calendars: { account?: string }[]; proven: string[] }>([
  // What the server answered without naming a problem → which accounts it proved.
  { says: "no calendar at all", calendars: [], proven: [] },
  { says: "calendars of one account only", calendars: [{ account: "a" }], proven: ["a"] },
  { says: "a calendar of an account nobody listed", calendars: [{ account: "gone" }], proven: [] },
  { says: "calendars without their account (older server)", calendars: [{}], proven: [] },
  { says: "calendars of both accounts", calendars: [{ account: "a" }, { account: "b" }], proven: ["a", "b"] },
])("counts an account as read only by its own calendar: $says", async ({ calendars, proven }) => {
  const store = caldavStore(), rows = () => caldavConnectionSource().items();
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ accounts: [ACCOUNT, { ...ACCOUNT, id: "b", user: "ben" }] }));
  answer = () => ({ calendars: calendars.map((c, i) => ({ id: String(i), name: "Team", readOnly: false, ...c })), events: [] });
  await store.load(true);
  const at = store.getState().read!.at;
  expect(store.getState().read!.reached).toEqual(Object.fromEntries(proven.map(id => [id, at])));

  // After an outage only a proven account may name a last successful read.
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await store.loadEvents();
  expect(rows().map(row => row.calendarRead?.detail)).toEqual(["a", "b"].map(id => proven.includes(id) ? lastRead(at) : undefined));
});

it("a single account is read once a calendar arrives, and an empty answer later leaves that time alone", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const first = new Date(2026, 11, 24, 9, 30).getTime(), store = caldavStore();
  vi.setSystemTime(first);
  answer = () => ({ calendars: [], events: [] });
  await store.load(true);
  expect(store.getState().read?.reached).toEqual({});
  answer = () => ({ calendars: [{ id: "c", name: "Team", readOnly: false }], events: [] });
  await store.loadEvents();
  expect(store.getState().read?.reached).toEqual({ a: first });
  vi.setSystemTime(first + 3_600_000);
  answer = () => ({ calendars: [], events: [] });
  await store.loadEvents();
  expect(store.getState().read).toMatchObject({ at: first + 3_600_000, reached: { a: first } });
});

it.each(["accounts", "events"])("drops cached calendars and late range results when %s access is revoked", async endpoint => {
  const store = caldavStore();
  answer = () => ({ calendars: [{ id: "1", name: "Team", readOnly: false }], events: [{ id: "old" }] });
  await store.load(true);
  let release!: () => void;
  gate = new Promise(resolve => { release = resolve; });
  const pending = store.eventsBetween(1, 2);
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({}, { status: 403 }));
  if (endpoint === "accounts") await store.load(true); else await store.loadEvents();
  release();
  await expect(pending).rejects.toThrow("Calendar accounts changed");
  expect(store.getState().accounts).toEqual([]);
  expect(store.getState().read).toBeUndefined();
  expect(calendarStore().getState().events.map(e => e.id)).not.toContain("old");
});

it("shows only the last successful read when offline and drops it on denied range access", async () => {
  const store = caldavStore(), source = caldavConnectionSource();
  answer = () => ({ calendars: [{ id: "c", name: "Team", readOnly: false }], events: [] });
  await store.load(true);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await store.loadEvents();
  const row = source.items()[0]!;
  expect(row.state).toBe("reconnect");
  expect(row.calendarRead?.detail).toMatch(/^Last successful read .*Current access unverified$/);
  expect(row.calendarRead?.detail).not.toContain("Team");
  const tools = store.tools()!;
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({}, { status: 403 }));
  await expect(store.eventsBetween(1, 2)).rejects.toThrow("HTTP 403");
  expect(source.items()).toEqual([]);
  const before = vi.mocked(fetch).mock.calls.length;
  await expect(tools.call("calendar_list", {})).rejects.toMatchObject({ name: "AbortError" });
  expect(vi.mocked(fetch).mock.calls).toHaveLength(before);
});

it("does not restore a saved calendar when the session was revoked during setup", async () => {
  const store = caldavStore();
  await store.load(true);
  let finish!: (r: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  const adding = store.add({ server: ACCOUNT.server, user: ACCOUNT.user, password: "fixture" });
  await vi.waitFor(() => expect(finish).toBeDefined());
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({}, { status: 401 }));
  await store.load(true);
  finish(Response.json({ account: ACCOUNT, calendars: 1 }));
  await expect(adding).rejects.toMatchObject({ name: "AbortError" });
  expect(store.getState().accounts).toEqual([]);
});

it("retires tools immediately on a same-server session change, even if account IDs match", async () => {
  const store = caldavStore();
  await store.load(true);
  const tools = store.tools()!;
  store.sessionChanged();
  expect(store.getState().accounts).toEqual([]);
  expect(store.getState().server).toBeUndefined();
  await store.load();
  expect(store.getState().accounts).toEqual([ACCOUNT]);
  await expect(tools.call("calendar_list", {})).rejects.toMatchObject({ name: "AbortError" });
  expect(asked.every(path => path.startsWith("GET "))).toBe(true);
});

it.each(["pending", "failed", "ready"] as const)("distinguishes discovery from a %s first agenda read", async firstRead => {
  const store = caldavStore();
  await store.load(true);
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ account: ACCOUNT, calendars: 1 }));
  answer = () => ({ calendars: [], events: [], problems: firstRead === "ready" ? [] : [
    { account: ACCOUNT.id, message: "Reading calendars", pending: firstRead === "pending" },
  ] });
  const result = await store.add({ server: ACCOUNT.server, user: ACCOUNT.user, password: "fixture" });
  expect(result).toMatchObject({ calendars: 1, firstRead });
  expect(asked.filter(path => path.includes("/tool"))).toEqual([]);
});

it("isolates pending calendar writes across same-address sign-ins and ignores stale confirmations", async () => {
  const store = caldavStore();
  await store.load(true);
  let finish!: (r: Response) => void;
  const ops: (string | null)[] = [];
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/tool")) return original(input as string, init);
    ops.push(url.searchParams.get("op"));
    if (ops.length === 1) return new Promise<Response>(resolve => { finish = resolve; });
    return Response.json({ text: "New calendar", isError: false });
  }));
  const run = () => store.run("calendar_create_event", { title: "Lunch" });
  const old = run();
  store.sessionChanged();
  await store.load();
  await expect(run()).resolves.toBe("New calendar");
  const reads = asked.length;
  finish(Response.json({ text: "Old calendar", isError: false }));
  await expect(old).rejects.toMatchObject({ name: "AbortError" });
  expect(ops).toHaveLength(2);
  expect(ops[0]).not.toBe(ops[1]);
  expect(asked).toHaveLength(reads);
});

it("cancels the outstanding agenda on account change and keeps the new account's result", async () => {
  const store = caldavStore();
  await store.load(true);
  let finish!: (r: Response) => void;
  let request: AbortSignal | undefined;
  vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
    request = init?.signal ?? undefined;
    return new Promise<Response>(resolve => { finish = resolve; });
  });
  const old = store.loadEvents();
  store.sessionChanged();
  expect(request?.aborted).toBe(true);
  await store.load();
  const current = store.getState().read;
  finish(Response.json({ calendars: [{ name: "Old calendar" }], events: [] }));
  await old;
  expect(store.getState().read).toBe(current);
});
