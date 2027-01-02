// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_DAYS_LIMIT, firstDays, firstDaysDue, firstDaysOn, firstDaysShown, firstDaysView, type FirstDaysMark } from "./firstDays.js";

const at = (day: number, hour = 0, minute = 0) => new Date(2027, 0, day, hour, minute).getTime();
const MON = at(4, 18), TUE = at(5);
const mark: FirstDaysMark = { startedAt: MON, task: { id: "T", at: MON } };
const open = { title: "Agenda", done: false, changedMs: MON, dueMs: TUE };
const view = (over: Partial<Parameters<typeof firstDaysView>[0]> = {}) => firstDaysView({ mark, task: open, prepared: false, ai: true, now: MON, ...over });
const done = (v: ReturnType<typeof view>) => v.steps.filter((s) => s.done).map((s) => s.id);

describe("firstDaysView", () => {
  it("nach dem Einstieg ist der erste Schritt getan, ohne KI fehlt „prepare“", () => {
    const fresh = { mark: { startedAt: MON }, task: undefined };
    expect(view(fresh)).toEqual({ steps: [{ id: "setup", done: true }, { id: "plan", done: false }, { id: "prepare", done: false }, { id: "finish", done: false }], done: 1, open: false, end: at(18) });
    expect(view({ ...fresh, ai: false }).steps.map((s) => s.id)).toEqual(["setup", "plan", "finish"]);
  });

  it("geplant und vorbereitet: der letzte Schritt öffnet um Mitternacht, keine Minute früher", () => {
    expect(done(view())).toEqual(["setup", "plan"]);
    expect(done(view({ prepared: true }))).toEqual(["setup", "plan", "prepare"]);
    expect(view({ now: at(4, 23, 59) }).open).toBe(false);
    expect(view({ now: TUE }).open).toBe(true);
    expect(view({ now: at(9, 12) }).open).toBe(true);
    expect(view({ task: undefined }).opensAt).toBe(TUE); // noch nicht gelesen: kein Flackern
  });

  it("„prepare“ ist erst mit dem fertigen Lauf getan und bleibt es, wenn der Lauf später verschwindet", () => {
    expect(done(view({ prepared: false }))).toEqual(["setup", "plan"]);
    expect(done(view({ mark: { ...mark, preparedAt: MON } }))).toEqual(["setup", "plan", "prepare"]);
  });

  it("am nächsten Tag erledigt: fertig, auch ohne „prepare“ und auch in der Aufgabe selbst abgehakt", () => {
    const v = view({ now: at(5, 9), task: { ...open, done: true, changedMs: at(5, 8) } });
    expect(done(v)).toEqual(["setup", "plan", "finish"]);
    expect(v).toMatchObject({ done: 3, open: false });
    expect(v.again).toBeUndefined();
  });

  it("noch am selben Tag erledigt oder gelöscht: neu planen; die Vorbereitung gehört zur alten Aufgabe und zählt nicht weiter", () => {
    const early = { ...open, done: true, changedMs: at(4, 20) };
    for (const now of [MON, at(5, 9)]) expect(view({ now, task: early })).toMatchObject({ again: "early", done: 1, open: false });
    expect(view({ task: null, prepared: true })).toMatchObject({ again: "gone", done: 1 });
    expect(done(view({ task: early, mark: { ...mark, preparedAt: MON } }))).toEqual(["setup"]);
  });

  it("am ersten Tag erledigt und am zweiten nur bearbeitet: der gesehene Tag zählt, nicht die letzte Änderung", () => {
    const edited = { ...open, title: "Agenda (final)", done: true, changedMs: at(5, 10) };
    expect(view({ now: at(5, 11), task: edited, doneAt: at(4, 20) })).toMatchObject({ again: "early", done: 1 });
    expect(view({ now: at(6, 11), task: { ...edited, changedMs: at(6, 10) }, doneAt: at(5, 8) }).again).toBeUndefined();
    // Nach einem Neuladen ist der Tag nicht mehr bekannt: dann zählt die letzte Änderung.
    expect(done(view({ now: at(5, 11), task: edited }))).toEqual(["setup", "plan", "finish"]);
  });

  it("nach einem Wechsel der Zeitzone zählt weiter der Kalendertag, an dem geplant wurde", () => {
    const zone = process.env.TZ;
    try {
      process.env.TZ = "Europe/Vienna";
      const planned = new Date(2027, 0, 5, 1).getTime();
      const there = { startedAt: planned, task: { id: "T", at: planned, day: "2027-01-05" } };
      process.env.TZ = "America/New_York"; // dort war es noch der 4.
      expect(view({ mark: there, now: planned, task: undefined }).opensAt).toBe(at(6));
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("verschobenes Datum gilt; nach vorn auf heute oder ohne Datum bleibt es bei morgen", () => {
    expect(view({ now: at(5, 9), task: { ...open, dueMs: at(8, 14) } })).toMatchObject({ opensAt: at(8), open: false });
    expect(view({ task: { ...open, dueMs: at(4) } }).opensAt).toBe(TUE);
    expect(view({ task: { title: "Agenda", done: false, changedMs: MON } }).opensAt).toBe(TUE);
  });
});

describe("firstDays", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    firstDays._reset();
  });
  afterEach(() => { vi.unstubAllGlobals(); firstDays._reset(); });

  it("ist im Build an und beginnt mit dem Ende des Einstiegs", () => {
    expect(firstDaysOn()).toBe(true);
    expect(firstDays.start(Date.now())).toBe(true);
    expect(firstDaysDue()).toBe(true);
  });

  it("fertig: ohne KI lädt die Startseite die Liste nicht mehr, im offenen Fenster bleibt „All done“ stehen", () => {
    firstDays.start(Date.now());
    expect(firstDaysDue()).toBe(true);
    firstDays.update({ finishedAt: Date.now() });
    expect(firstDaysDue()).toBe(true);
    firstDays._reset(); // neu geladen
    expect(firstDaysDue()).toBe(false);
  });

  it("wer Based schon länger benutzt, hat keinen Merker und bekommt keine Liste", () => {
    expect(firstDaysOn()).toBe(true);
    expect(firstDays.get()).toBeUndefined();
    expect(firstDaysDue()).toBe(false);
    firstDays.update({ guide: "team" }); // ohne Beginn entsteht auch später keiner
    firstDays.check("members", true);
    expect(firstDaysDue()).toBe(false);
    expect(kept.size).toBe(0);
  });

  it("ein Build ohne die Liste zeigt sie auch dann nicht, wenn die Seite sie verlangt", () => {
    vi.stubGlobal("__BASED_FIRST_DAYS__", false);
    vi.stubGlobal("__basedFirstDays", true);
    expect(firstDaysOn()).toBe(false);
    expect(firstDays.start(MON)).toBe(false);
  });

  it("ausgeschaltet: kein Merker, und ein früherer zeigt nichts", () => {
    vi.stubGlobal("__basedFirstDays", false);
    expect(firstDays.start(MON)).toBe(false);
    expect(kept.size).toBe(0);
    firstDays.set({ startedAt: Date.now() });
    expect(firstDaysDue()).toBe(false);
  });

  it("beginnt einmal, übersteht Neuladen und nimmt Angaben wieder weg", () => {
    expect(firstDays.start(MON)).toBe(true);
    firstDays.start(TUE);
    firstDays.update({ task: { id: "T", at: MON }, hidden: true });
    firstDays._reset();
    expect(firstDays.get()).toEqual({ startedAt: MON, task: { id: "T", at: MON }, hidden: true });
    expect(firstDaysShown(firstDays.get(), MON)).toBe(false);
    firstDays.update({ hidden: undefined });
    expect(firstDays.get()).toEqual({ startedAt: MON, task: { id: "T", at: MON } });
  });

  it("merkt sich den Planungstag; ein unlesbarer Tag fällt auf den Zeitpunkt zurück", () => {
    firstDays.set({ startedAt: MON, task: { id: "T", at: MON, day: "2027-01-04" } });
    firstDays._reset();
    expect(firstDays.get()?.task).toEqual({ id: "T", at: MON, day: "2027-01-04" });
    kept.set("based.firstDays", JSON.stringify({ startedAt: MON, task: { id: "T", at: MON, day: "gestern" } }));
    firstDays._reset();
    expect(firstDays.get()?.task).toEqual({ id: "T", at: MON });
  });

  it("wechselt nur den Wegweiser und behält die geplante Aufgabe auch bei unbekannter Auswahl", () => {
    firstDays.set(mark);
    for (const guide of ["freelance", "team", undefined] as const) {
      firstDays.update({ guide });
      firstDays._reset();
      expect(firstDays.get()).toEqual(guide ? { ...mark, guide } : mark);
    }
    kept.set("based.firstDays", JSON.stringify({ ...mark, guide: "unknown" }));
    firstDays._reset();
    expect(firstDays.get()).toEqual(mark);
  });

  it("isolates the task and guide in each local workspace", async () => {
    firstDays.set(mark);
    vi.stubGlobal("location", { search: "?workspace=2" });
    vi.resetModules();
    const other = (await import("./firstDays.js")).firstDays;
    expect(other.get()).toBeUndefined();
    other.set({ startedAt: TUE, guide: "team" });
    firstDays._reset();
    expect(firstDays.get()).toEqual(mark);
    expect(kept.has("w2-based.firstDays")).toBe(true);
    vi.resetModules();
  });

  it("keeps explicit setup checks on this device when switching guides", () => {
    firstDays.set({ ...mark, guide: "team" });
    firstDays.check("members", true);
    firstDays.check("client", true);
    firstDays.update({ guide: "freelance" });
    firstDays._reset();
    expect(firstDays.get()).toEqual({ ...mark, guide: "freelance", checked: ["members", "client"] });
    firstDays.check("client", false);
    firstDays.update({ guide: "team" });
    firstDays._reset();
    expect(firstDays.get()?.checked).toEqual(["members"]);
  });

  it("bleibt bis zum Ende des Tages, für den zuletzt geplant wurde", () => {
    const task = { ...open, dueMs: at(15) };
    const end = (plannedAt: number, now: number, state: typeof task | null = task) => view({ mark: { startedAt: at(1, 12), task: { id: "T", at: plannedAt } }, now, task: state }).end;
    expect(end(at(14, 18), at(15, 9))).toBe(at(16));
    expect(end(at(14, 18), at(15, 9), null)).toBe(at(16));
    expect(end(at(2), at(15, 9), { ...task, dueMs: at(3) })).toBe(at(15));
  });

  it("verschoben gilt der neue Tag, höchstens bis zur Obergrenze; eine erledigte oder gelöschte Aufgabe verlängert nicht", () => {
    const end = (task: Parameters<typeof view>[0]) => view({ mark: { startedAt: at(1, 12), task: { id: "T", at: at(2) } }, now: at(14), ...task }).end;
    expect(end({ task: { ...open, dueMs: at(20, 9) } })).toBe(at(21));
    expect(end({ task: { ...open, dueMs: at(50) } })).toBe(at(1 + FIRST_DAYS_LIMIT));
    expect(end({ task: { ...open, dueMs: at(20), done: true, changedMs: at(2, 1) } })).toBe(at(15));
    expect(end({ task: null })).toBe(at(15));
    expect(firstDaysShown({ startedAt: at(1, 12), task: { id: "T", at: at(28) } }, at(1 + FIRST_DAYS_LIMIT))).toBe(false);
  });

  it("eine zurückgestellte Uhr verlängert sie nicht: was in der Zukunft liegt, beginnt jetzt", () => {
    firstDays.set({ startedAt: at(400), task: { id: "T", at: at(401), day: "2028-02-05" } });
    firstDays.trim(MON);
    firstDays._reset();
    expect(firstDays.get()).toEqual({ startedAt: MON, task: { id: "T", at: MON, day: "2027-01-04" } });
    expect(view({ mark: firstDays.get()!, task: undefined }).end).toBe(at(18));
    // Sonst bleibt alles, wie es war.
    const was = firstDays.get();
    firstDays.trim(TUE);
    expect(firstDays.get()).toBe(was);
  });

  it("verschwindet nach 14 Tagen; ein unlesbarer Merker zeigt nichts", () => {
    expect(firstDaysShown({ startedAt: MON }, at(17, 23))).toBe(true);
    expect(firstDaysShown({ startedAt: MON }, at(18))).toBe(false);
    for (const raw of ["{", "[]", '{"startedAt":"x"}']) {
      kept.set("based.firstDays", raw);
      firstDays._reset();
      expect(firstDays.get()).toBeUndefined();
    }
  });
});
