// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Wie oft die App den Server nach Terminen fragt: dieselbe Woche nicht zugleich zweimal, nach dem Speichern immer neu,
// und nach einem langsamen Konto von selbst noch einmal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../mail/store.js", () => ({
  serverAccess: async () => ({ url: "https://test.invalid", token: "example" }),
  mailStore: () => ({ getState: () => ({ accounts: [], availability: "ready" }), subscribe: () => () => {} }),
}));
const { caldavStore } = await import("./caldavStore.js");
const { calendarStore } = await import("./store.js");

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
});

it("eine unklare Antwort gilt nicht als gespeichert", async () => {
  const store = caldavStore();
  await store.load(true);
  const real = globalThis.fetch;
  for (const body of ["<html>proxy</html>", "{}", '{"text":"ok"}', "null"]) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/tool") ? new Response(body, { status: 200 }) : real(input as string, init)));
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
