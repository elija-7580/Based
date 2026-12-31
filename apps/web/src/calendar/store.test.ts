// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { CalendarStore } from "./store.js";

const NOW = new Date(2026, 11, 11, 8, 0).getTime();
const stamp = (h: number) => `20261211T${String(h).padStart(2, "0")}0000`;
const ics = (title: string, h: number) => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:${title} cal\r\nBEGIN:VEVENT\r\nUID:${title}\r\nSUMMARY:${title}\r\nDTSTART:${stamp(h)}\r\nDTEND:${stamp(h + 1)}\r\nEND:VEVENT\r\nEND:VCALENDAR`;

function setup(pages: Record<string, string | Error>) {
  const kept = new Map<string, string>();
  const asked: string[] = [];
  const vault = { getSecret: async (n: string) => kept.get(n), setSecret: async (n: string, v: string | undefined) => void (v === undefined ? kept.delete(n) : kept.set(n, v)) };
  let now = NOW;
  const make = () => new CalendarStore({ vault, now: () => now, fetch: async (url) => { asked.push(url); const p = pages[url]; if (p === undefined) throw new Error("not found"); if (p instanceof Error) throw p; return p; } });
  return { kept, asked, make, pages, advance: (ms: number) => { now += ms; } };
}

describe("CalendarStore", () => {
  it("legt ein Abo an, nennt es nach dem Kalender, behält es verschlüsselt und zeigt die Termine", async () => {
    const t = setup({ "https://calendar.google.com/ical/secret/basic.ics": ics("Standup", 9) });
    const store = t.make();
    const info = await store.add({ url: "webcal://calendar.google.com/ical/secret/basic.ics" });
    expect(info).toMatchObject({ name: "Standup cal", host: "calendar.google.com", events: 1 });
    expect(store.getState().events.map((e) => [e.title, e.calendar])).toEqual([["Standup", "Standup cal"]]);
    expect(JSON.stringify(store.getState())).not.toContain("secret");
    // Ein neuer Start liest das Abo wieder und holt die Termine.
    const again = t.make();
    await again.refresh();
    expect(again.getState().calendars.map((c) => c.name)).toEqual(["Standup cal"]);
    expect(again.getState().events).toHaveLength(1);
  });

  it("lehnt ab, was kein Kalender ist, doppelt ist oder nicht lädt – und speichert dann nichts", async () => {
    const t = setup({ "https://a.test/cal.ics": ics("A", 9), "https://a.test/login": "<html>Sign in</html>" });
    const store = t.make();
    await expect(store.add({ url: "https://a.test/login" })).rejects.toThrow(/did not return a calendar/);
    await expect(store.add({ url: "https://a.test/missing" })).rejects.toThrow(/not found/);
    await expect(store.add({ url: "http://a.test/cal.ics" })).rejects.toThrow(/https/);
    expect(t.kept.size).toBe(0);
    await store.add({ name: "Work", url: "https://a.test/cal.ics" });
    await expect(store.add({ url: "https://a.test/cal.ics" })).rejects.toThrow(/already connected/);
    expect(store.getState().calendars).toHaveLength(1);
  });

  it("holt höchstens alle zehn Minuten neu; ein Fehler lässt den letzten Stand stehen", async () => {
    const t = setup({ "https://a.test/cal.ics": ics("A", 9), "https://b.test/cal.ics": ics("B", 11) });
    const store = t.make();
    await store.add({ url: "https://a.test/cal.ics" });
    await store.add({ url: "https://b.test/cal.ics" });
    await store.refresh(true);
    const before = t.asked.length;
    await store.refresh();
    expect(t.asked.length).toBe(before);
    t.pages["https://b.test/cal.ics"] = new Error("offline");
    t.advance(11 * 60_000);
    await store.refresh();
    expect(t.asked.length).toBe(before + 2);
    const s = store.getState();
    expect(s.events.map((e) => e.title)).toEqual(["A", "B"]);
    expect(s.calendars.find((c) => c.host === "b.test")?.error).toBe("offline");
    expect(s.loading).toBe(false);
    // Nach dem Fehler: schon nach einer Minute der nächste Versuch.
    t.pages["https://b.test/cal.ics"] = ics("B2", 12);
    t.advance(30_000);
    await store.refresh();
    expect(t.asked.length).toBe(before + 2);
    t.advance(31_000);
    await store.refresh();
    expect(store.getState().events.map((e) => e.title)).toEqual(["A", "B2"]);
    expect(store.getState().calendars.find((c) => c.host === "b.test")?.error).toBeUndefined();
  });

  it("keeps stale events on screen, but names missing calendars in the briefing and recovers after refresh", async () => {
    const a = "https://a.test/calendar.ics", b = "https://b.test/calendar.ics";
    const t = setup({ [a]: ics("Live", 9), [b]: ics("Old", 11) });
    const store = t.make();
    await store.add({ name: "One", url: a });
    await store.add({ name: "Two", url: b });
    const host = store.tools()!;
    t.pages[b] = new Error("PRIVATE DIAGNOSTIC");
    await store.refresh(true);
    const partial = await host.call("calendar_events", { days: 1 });
    const sources = await store.briefing(NOW);
    expect(sources.find(c => c.label === "One")?.items.map(i => i.title)).toEqual(["Live"]);
    expect(sources.find(c => c.label === "Two")).toMatchObject({ items: [], gap: expect.stringContaining("unknown") });
    expect(JSON.stringify(sources)).not.toMatch(/Old|PRIVATE|\.ics/);
    expect(partial.isError).toBe(false);
    expect(partial.text).toContain("Incomplete calendar coverage");
    expect(partial.text).toContain("Unavailable calendars: Two");
    expect(partial.text).toContain("Live");
    expect(partial.text).not.toMatch(/Old|PRIVATE|\.ics/);
    expect(store.getState().events.map(e => e.title)).toEqual(["Live", "Old"]);
    const empty = await host.call("calendar_events", { from: "2026-12-12", days: 1 });
    expect(empty.isError).toBe(true);
    expect(empty.text).not.toContain("No events");
    t.pages[b] = ics("Updated", 12);
    await store.refresh(true);
    const fresh = await host.call("calendar_events", { days: 1 });
    expect((await store.briefing(NOW)).find(c => c.label === "Two")?.items[0]?.title).toBe("Updated");
    expect(fresh.text).toContain("Updated");
    expect(fresh.text).not.toContain("Incomplete");
  });

  it("ist die Ablage beim Start nicht lesbar, überschreibt nichts die gespeicherten Abos", async () => {
    const t = setup({ "https://a.test/cal.ics": ics("A", 9), "https://b.test/cal.ics": ics("B", 11) });
    await t.make().add({ url: "https://a.test/cal.ics" });
    const before = new Map(t.kept);
    let broken = true;
    const vault = { getSecret: async (n: string) => { if (broken) throw new Error("locked"); return t.kept.get(n); }, setSecret: async (n: string, v: string | undefined) => void (v === undefined ? t.kept.delete(n) : t.kept.set(n, v)) };
    const store = new CalendarStore({ vault, now: () => NOW, fetch: async (url) => t.pages[url] as string });
    await store.load();
    expect(store.getState()).toMatchObject({ loaded: true, unreadable: true });
    await expect(store.add({ url: "https://b.test/cal.ics" })).rejects.toThrow(/could not be read/);
    await expect(store.remove("x")).rejects.toThrow(/could not be read/);
    expect(t.kept).toEqual(before);
    broken = false;
    await store.add({ url: "https://b.test/cal.ics" });
    expect(store.getState().calendars.map((c) => c.host)).toEqual(["a.test", "b.test"]);
    expect(store.getState().unreadable).toBe(false);
  });

  it("entfernt ein Abo samt Terminen", async () => {
    const t = setup({ "https://a.test/cal.ics": ics("A", 9) });
    const store = t.make();
    const info = await store.add({ url: "https://a.test/cal.ics" });
    await store.remove(info.id);
    expect(store.getState()).toMatchObject({ calendars: [], events: [] });
    expect(t.kept.size).toBe(0);
  });

  it("hält ein Abo an: keine Termine, kein Abruf, die Adresse bleibt; Fortsetzen holt neu", async () => {
    const url = "https://calendar.google.com/ical/secret/basic.ics";
    const t = setup({ [url]: ics("Standup", 9) });
    const store = t.make();
    const info = await store.add({ url });
    await store.setPaused(info.id, true);
    expect(store.getState().calendars[0]).toMatchObject({ name: "Standup cal", paused: true });
    expect(store.getState().events).toEqual([]);
    expect(store.tools()).toBeUndefined();
    const asked = t.asked.length;
    await store.refresh(true);
    expect(t.asked.length).toBe(asked);
    // Ein neuer Start kennt den Zustand noch.
    const again = t.make();
    await again.refresh(true);
    expect(again.getState().calendars[0]?.paused).toBe(true);
    expect(t.asked.length).toBe(asked);
    await again.setPaused(info.id, false);
    expect(again.getState().calendars[0]?.paused).toBeUndefined();
    expect(again.getState().events.map((e) => e.title)).toEqual(["Standup"]);
    expect(t.kept.get("calendars")).not.toContain("paused");
  });
  it("holt weitere Quellen (CalDAV) mit, auch ohne Abo, höchstens alle zehn Minuten; ihr Fehler stört die Abos nicht", async () => {
    const t = setup({ "https://a.test/cal.ics": ics("A", 9) });
    const store = t.make();
    let asked = 0;
    store.addSource(async () => { asked += 1; if (asked === 3) throw new Error("provider down"); });
    await store.refresh();
    expect(asked).toBe(1);
    await store.refresh();
    expect(asked).toBe(1);
    t.advance(11 * 60_000);
    await store.refresh();
    expect(asked).toBe(2);
    await store.add({ url: "https://a.test/cal.ics" });
    await store.refresh(true);
    expect(asked).toBe(3);
    expect(store.getState().events.map((e) => e.title)).toEqual(["A"]);
    expect(store.getState().loading).toBe(false);
  });
});

describe("Abos ändern und laden (Astra E6)", () => {
  const A = "https://a.test/cal.ics", B = "https://b.test/cal.ics";

  it("zwei Änderungen zugleich gehen beide mit; scheitert das Speichern, steht alles wie vorher (E6-007)", async () => {
    const t = setup({ [A]: ics("A", 9), [B]: ics("B", 11) });
    let fail = false;
    const vault = { getSecret: async (n: string) => t.kept.get(n), setSecret: async (n: string, v: string | undefined) => {
      await new Promise((r) => setTimeout(r, 5));
      if (fail) throw new Error("full");
      if (v === undefined) t.kept.delete(n); else t.kept.set(n, v);
    } };
    const store = new CalendarStore({ vault, now: () => NOW, fetch: async (url) => t.pages[url] as string });
    await Promise.all([store.add({ url: A }), store.add({ url: B })]);
    const saved = () => [...t.kept.values()].join();
    expect([saved().includes(A), saved().includes(B)]).toEqual([true, true]);
    const [a, b] = store.getState().calendars.map((c) => c.id) as [string, string];
    await Promise.all([store.remove(a), store.setPaused(b, true)]);
    expect(saved()).not.toContain(A);
    expect(saved()).toContain('"paused":true');
    fail = true;
    await expect(store.remove(b)).rejects.toThrow("full");
    expect(store.getState().calendars.map((c) => c.id)).toEqual([b]);
    // Und beim nächsten Speichern ist es auch noch dabei.
    fail = false;
    await store.add({ url: A });
    expect(saved()).toContain(B);
  });

  it("die Termine der Abos warten nicht auf ein langsames Konto daneben (E6-016)", async () => {
    const store = setup({ [A]: ics("A", 9) }).make();
    await store.add({ url: A });
    store.addSource(() => new Promise(() => {}));
    void store.refresh(true);
    const rows = await Promise.race([store.eventsBetween(NOW, NOW + 86_400_000), new Promise((r) => setTimeout(() => r("wartet"), 500))]);
    expect((rows as { title: string }[]).map((e) => e.title)).toEqual(["A"]);
  });
});
