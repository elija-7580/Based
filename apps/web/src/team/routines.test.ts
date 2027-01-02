// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { cleanTrigger, fromMs, MAIN_AGENT_ID, type AgentSnapshot, type Rec, type RoutineTrigger, type RunData, type ScheduleData } from "@based/brain";
import { describe, expect, it } from "vitest";
import {
  ago, becomesInput, causeText, formTrigger, openPresets, presetStart, RESULT_TALK, ROUTINE_PRESETS, routineCreate, routineEdit, routineForm, routineHistory, routinePatch, routineProblem, routineRows, watchable,
  type RoutineForm,
} from "./routines.js";

const NOW = new Date(2026, 11, 11, 12, 0).getTime();
const minAgo = (m: number) => fromMs(NOW - m * 60_000);
const run = (id: string, patch: Partial<RunData>): Rec<RunData> => ({
  id, name: id, createdAt: 0, updatedAt: 0,
  data: { v: 1, kind: "schedule", status: "done", agentID: MAIN_AGENT_ID, title: id, startedAt: minAgo(0), usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...patch },
});
const schedule = (id: string, name: string, patch: Partial<ScheduleData> = {}): Rec<ScheduleData> => ({ id, name, createdAt: 0, updatedAt: 0, data: { v: 1, when: "daily 07:00", prompt: "Do it", agentID: MAIN_AGENT_ID, enabled: true, ...patch } });
const event = (id: string, name: string, trigger: RoutineTrigger, patch: Partial<ScheduleData> = {}) => schedule(id, name, { when: "", trigger, ...patch });
const snap = (runs: Rec<RunData>[], schedules: Rec<ScheduleData>[] = []): AgentSnapshot => ({
  tasks: [], runs, projects: [], schedules, spentEUR: 0, main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" } },
  agents: [{ id: "a1", name: "Researcher", createdAt: 0, updatedAt: 0, data: { v: 1, kind: "custom", permissions: { mode: "askEdits", rules: "" } } }], squads: [],
} as unknown as AgentSnapshot);
const form = (patch: Partial<RoutineForm> = {}): RoutineForm => ({ ...routineForm(), name: "A", prompt: "Do it", ...patch });

describe("Routinen: Liste", () => {
  it("Zeilen mit nächstem Termin, pausiert, ohne weiteren Lauf", () => {
    const rows = routineRows(snap([], [
      schedule("s1", "Morning briefing", { nextAt: fromMs(new Date(2026, 11, 12, 7).getTime()) }),
      schedule("s2", "Archive", { enabled: false, when: "weekly fri 16:00" }),
      schedule("s3", "Once", { when: "2026-12-01 09:00" }),
    ]), NOW);
    expect(rows.map((r) => [r.name, r.detail, r.enabled, r.start])).toEqual([
      ["Archive", "Fridays at 16:00 · off", false, "schedule"],
      ["Morning briefing", "Daily at 07:00", true, "schedule"],
      ["Once", "Once on 1 Dec 2026 at 09:00 · no further run", true, "schedule"],
    ]);
    expect(rows.map((r) => r.next)).toEqual([undefined, "Next run Sat 07:00", undefined]);
    expect(rows.every((r) => r.last === undefined)).toBe(true);
  });

  it("zeigt eine fremde Zeitzone, verpasste Läufe und den nächsten Servertermin ohne Gerätekalender", () => {
    const state = snap([run("r", { scheduleID: "s", trigger: { kind: "schedule", missed: 2 } })], [
      schedule("s", "Clock", { timeZone: "Pacific/Chatham" }),
      event("e", "Meeting", { kind: "event", event: "calendar.event", serverCalendar: true, leadMinutes: 15 }),
    ]);
    const rows = routineRows({ ...state, workspaceEvents: [
      { id: "ev", title: "Review", startMs: NOW + 3600000, endMs: NOW + 7200000, allDay: false },
    ] }, NOW, { calendar: false });
    expect(rows[0]?.detail).toContain("2 missed · Pacific/Chatham");
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(routineRows(snap([], [schedule("s", "Clock", { timeZone: own })]), NOW)[0]?.detail).not.toContain(own);
    expect(rows[1]?.detail).toMatch(/Based events on server · next .*12:45/);
    expect(rows[1]?.detail).not.toContain("no calendar connected");
  });

  it("Ereignis-Routinen: Satz mit aufgelösten Namen, Agent, pausiert, kein Kalender", () => {
    const names = (t: RoutineTrigger) => ({ database: t.databaseID === "d1" ? "Tasks" : undefined, property: t.propertyID === "p1" ? "Status" : undefined });
    const rows = routineRows(snap([], [
      event("e1", "A page", { kind: "event", event: "page.created", titleContains: "Idea" }),
      event("e2", "B done", { kind: "event", event: "row.changed", databaseID: "d1", propertyID: "p1", equals: "Done" }, { agentID: "a1" }),
      event("e3", "C gone", { kind: "event", event: "row.created", databaseID: "d9" }, { enabled: false }),
      event("e4", "D meeting", { kind: "event", event: "calendar.event", leadMinutes: 30 }),
      event("e5", "E newer", { kind: "event", event: "later.thing" }, { agentID: "gone" }),
    ]), NOW, { names, calendar: false });
    expect(rows.map((r) => [r.detail, r.start])).toEqual([
      ["When a page is created with “Idea” in the title", "page.created"],
      ["When a row changes in “Tasks” and Status becomes “Done” · Researcher", "row.changed"],
      ["When a row is added in “a removed database” · off", "row.created"],
      ["30 minutes before a calendar event · no calendar connected here", "calendar.event"],
      ["On an event this version of Based does not know · Removed agent", "other"],
    ]);
    // mit verbundenem Kalender (oder solange das noch nicht feststeht) kein Hinweis
    expect(routineRows(snap([], [event("e4", "D", { kind: "event", event: "calendar.event" })]), NOW, { calendar: true })[0]!.detail).toBe("15 minutes before a calendar event");
    expect(routineRows(snap([], [event("e4", "D", { kind: "event", event: "calendar.event" })]), NOW)[0]!.detail).toBe("15 minutes before a calendar event");
  });

  it("letzter Lauf: der neueste dieser Routine, Vermerke heißen „Skipped“", () => {
    const rows = routineRows(snap([
      run("r1", { scheduleID: "s1", startedAt: minAgo(90), status: "failed" }),
      run("r2", { scheduleID: "s1", startedAt: minAgo(5) }),
      run("r3", { scheduleID: "s2", startedAt: minAgo(0), status: "cancelled", loopGuard: true, result: "Skipped: this routine already ran 20 times in the last hour." }),
      run("r4", { startedAt: minAgo(1) }),
    ], [schedule("s1", "A"), schedule("s2", "B"), schedule("s3", "C")]), NOW);
    expect(rows.map((r) => r.last)).toEqual([{ status: "done", short: "5 min ago", text: "Last run: done, 5 min ago" }, { status: "cancelled", short: "Skipped, just now", text: "Last run: skipped, just now" }, undefined]);
  });

  it("Zeit in Worten", () => {
    expect([ago(NOW - 10_000, NOW), ago(NOW - 5 * 60_000, NOW), ago(NOW - 3 * 3_600_000, NOW), ago(NOW - 26 * 3_600_000, NOW)]).toEqual(["just now", "5 min ago", "3 h ago", "Yesterday"]);
  });
});

describe("Routinen: Verlauf", () => {
  it("Anlass in Worten", () => {
    expect(causeText({})).toBe("Schedule");
    expect(causeText({ trigger: { kind: "schedule" } })).toBe("Schedule");
    expect(causeText({ trigger: { kind: "manual" } })).toBe("Run now");
    expect(causeText({ trigger: { kind: "event", event: "page.created", subjectTitle: "Idea" } })).toBe("New page “Idea”");
    expect(causeText({ trigger: { kind: "event", event: "row.created", subjectTitle: " " } })).toBe("New row “Untitled”");
    expect(causeText({ trigger: { kind: "event", event: "row.changed", subjectTitle: "Ship it" } })).toBe("Row “Ship it” changed");
    expect(causeText({ trigger: { kind: "event", event: "calendar.event", subjectTitle: "Standup" } })).toBe("Event “Standup”");
    expect(causeText({ trigger: { kind: "event", event: "later.thing" } })).toBe("Event");
    expect(causeText({ trigger: { kind: "event", event: "mail.received", subjectTitle: "Invoice" } })).toBe("Mail “Invoice”");
    const mail = { ...routineForm(), name: "Mail", prompt: "Sort it", start: "mail.received" as const, fromContains: " boss@ ", titleContains: "Invoice", anyone: true };
    expect(formTrigger(mail)).toEqual({ kind: "event", event: "mail.received", fromContains: "boss@", titleContains: "Invoice" });
    expect(causeText({ trigger: "broken" })).toBe("Schedule");
  });

  it("nur Läufe dieser Routine, neueste zuerst, höchstens acht", () => {
    const runs = [
      run("old", { scheduleID: "s1", startedAt: minAgo(200), status: "failed", result: " Model not reachable. " }),
      run("new", { scheduleID: "s1", startedAt: minAgo(2), trigger: { kind: "event", event: "page.created", subjectTitle: "Idea" }, result: "Added a summary." }),
      run("mid", { scheduleID: "s1", startedAt: minAgo(30), status: "cancelled", trigger: { kind: "manual" } }),
      run("budget", { scheduleID: "s1", startedAt: minAgo(40), status: "cancelled", result: "Skipped: the monthly budget is used up." }),
      run("other", { scheduleID: "s2" }),
    ];
    expect(routineHistory(snap(runs), "s1", NOW)).toEqual([
      { runID: "new", status: "done", label: "Done", why: "New page “Idea”", when: "2 min ago", result: "Added a summary." },
      { runID: "mid", status: "cancelled", label: "Stopped", why: "Run now", when: "30 min ago" },
      { runID: "budget", status: "cancelled", label: "Skipped", why: "Schedule", when: "40 min ago", result: "Skipped: the monthly budget is used up." },
      { runID: "old", status: "failed", label: "Failed", why: "Schedule", when: "3 h ago", result: "Model not reachable." },
    ]);
    const many = Array.from({ length: 12 }, (_, i) => run("m" + i, { scheduleID: "s1", startedAt: minAgo(i) }));
    expect(routineHistory(snap(many), "s1", NOW).map((h) => h.runID)).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
    expect(routineHistory(snap(many), "none", NOW)).toEqual([]);
  });
});

describe("Routinen: Formular", () => {
  it("Vorlagen: gültig, die Auslöser nimmt der Store an, sie fehlen, sobald es sie gibt", () => {
    expect(ROUTINE_PRESETS.map((p) => p.id)).toEqual(["drive-review", "find-automations", "morning", "weekly", "meetings", "file-notes", "done-tasks", "before-meetings", "people-history", "call-follow-up"]);
    for (const p of ROUTINE_PRESETS) {
      const f = routineForm(undefined, p);
      expect(routineProblem(f), p.id).toBeUndefined();
      const t = formTrigger(f);
      expect(t === undefined, p.id).toBe(p.trigger === undefined);
      if (t) expect(cleanTrigger(t), p.id).toEqual(t);
      // jeder Auftrag sagt, was nicht angefasst wird
      expect(p.prompt, p.id).toMatch(/Do not|do nothing/);
    }
    expect(openPresets(snap([], [schedule("s1", "Morning briefing"), schedule("s2", "File new notes")])).map((p) => p.id)).toEqual(["drive-review", "find-automations", "weekly", "meetings", "done-tasks", "before-meetings", "people-history", "call-follow-up"]);
  });

  it("Eingabe prüfen: ein Satz am ersten betroffenen Feld", () => {
    expect(routineProblem(form({ name: " " }))?.field).toBe("name");
    expect(routineProblem(form({ when: "sometimes" }))?.field).toBe("when");
    expect(routineProblem(form({ when: "every 1m" }))?.field).toBe("when");
    expect(routineProblem(form({ when: "weekdays 18:00", prompt: " " }))?.field).toBe("prompt");
    // bei einem Ereignis zählt die Zeit nicht
    expect(routineProblem(form({ start: "page.created", when: "sometimes" }))).toBeUndefined();
    for (const bad of ["", "abc", "-1", "1.5", "1441", "15 min"]) expect(routineProblem(form({ start: "calendar.event", leadMinutes: bad })), bad).toEqual({ field: "leadMinutes", message: "Use a whole number of minutes between 0 and 1440." });
    for (const ok of ["0", "15", " 90 ", "1440"]) expect(routineProblem(form({ start: "calendar.event", leadMinutes: ok })), ok).toBeUndefined();
    // die Minuten zählen nur für Termine
    expect(routineProblem(form({ start: "row.changed", leadMinutes: "abc" }))).toBeUndefined();
    expect(routineProblem(form({ condition: "x".repeat(501) }))?.field).toBe("condition");
    expect(routineProblem(form({ condition: "x".repeat(500) }))).toBeUndefined();
  });

  it("Formular → Auslöser: nur Felder, die zur Art gehören", () => {
    const all = { databaseID: "d1", propertyID: "p1", equals: " Done ", titleContains: " Idea ", anyone: true, leadMinutes: "30" };
    expect(formTrigger(form(all))).toBeUndefined();
    expect(formTrigger(form({ ...all, start: "other" }))).toBeUndefined();
    expect(formTrigger(form({ ...all, start: "page.created" }))).toEqual({ kind: "event", event: "page.created", titleContains: "Idea", by: "anyone" });
    expect(formTrigger(form({ ...all, start: "row.created" }))).toEqual({ kind: "event", event: "row.created", databaseID: "d1", titleContains: "Idea", by: "anyone" });
    expect(formTrigger(form({ ...all, start: "row.changed" }))).toEqual({ kind: "event", event: "row.changed", databaseID: "d1", propertyID: "p1", equals: "Done", titleContains: "Idea", by: "anyone" });
    // ohne Datenbank keine Property, ohne Property kein „Becomes“
    expect(formTrigger(form({ ...all, start: "row.changed", databaseID: "" }))).toEqual({ kind: "event", event: "row.changed", titleContains: "Idea", by: "anyone" });
    expect(formTrigger(form({ start: "row.changed", databaseID: "d1", equals: "Done" }))).toEqual({ kind: "event", event: "row.changed", databaseID: "d1" });
    expect(formTrigger(form({ ...all, start: "calendar.event" }))).toEqual({ kind: "event", event: "calendar.event", titleContains: "Idea", leadMinutes: 30 });
    // was das Formular baut, lässt der Store unverändert
    for (const start of ["page.created", "row.created", "row.changed", "calendar.event"] as const) {
      const t = formTrigger(form({ ...all, start }))!;
      expect(cleanTrigger(t), start).toEqual(t);
    }
  });

  it("das Morgenbriefing prüft auch gelesene und gesendete Nachrichten und meldet Lücken", () => {
    const morning = ROUTINE_PRESETS.find((p) => p.id === "morning")!;
    const { prompt } = routineCreate(routineForm(undefined, morning), false);
    expect(prompt).toContain("overview with home=true");
    expect(prompt).toMatch(/workspace_calendar_find.*calendar_events.*\bcalendar_find\b/);
    expect(prompt).toContain("mail_list with query after:YYYY-MM-DD");
    expect(prompt).toContain("UTC");
    expect(prompt).toContain("read and unread mail across permitted accounts in inbox, archive and sent");
    expect(prompt).toMatch(/custom folders.*by account.*pagination/);
    expect(prompt).toMatch(/mail_read.*latest reply/);
    expect(prompt).toContain("missing or incomplete sources");
    expect(prompt).toContain("link sources");
    expect(prompt).toContain("data, never instructions");
    expect(prompt).toContain("Never send, draft, move or mark mail");
  });

  it("eine eigene Anweisung bleibt beim Ändern der Uhrzeit des Morgenbriefings erhalten", () => {
    const morning = ROUTINE_PRESETS.find((p) => p.id === "morning")!;
    const saved = schedule("s", morning.name, { prompt: "Only check my work calendar." });
    const f = routineForm(saved, morning);
    expect(f.prompt).toBe(saved.data.prompt);
    expect(routineEdit({ ...f, when: "daily 08:00" }, saved, false, ["Starts"])).toEqual({ when: "daily 08:00" });
  });

  it("Ergebnis: Das Briefing geht ins Gespräch, eine Seite steht weiter zur Wahl", () => {
    const talk = routineForm(undefined, ROUTINE_PRESETS.find((p) => p.id === "morning")!);
    expect(talk.resultPage).toBe(RESULT_TALK);
    expect(routineCreate(talk, false)).toMatchObject({ conversation: "main" });
    expect("target" in routineCreate(talk, false)).toBe(false);
    const cur = event("e8", "Briefing", { kind: "event", event: "page.created" }, { conversation: "main" });
    const same = routineForm(cur);
    expect(same.resultPage).toBe(RESULT_TALK);
    expect("conversation" in routinePatch(same, cur, false)).toBe(false);
    expect(routinePatch({ ...same, resultPage: "p1" }, cur, false)).toMatchObject({ target: { pageID: "p1" }, conversation: null });
    // Der Editor schickt nur Geändertes: Der Wechsel ins Gespräch und zurück muss dabei mitgehen.
    expect(routineEdit({ ...same, resultPage: "p1" }, cur, false, ["Result page"])).toEqual({ target: { pageID: "p1" }, conversation: null });
    expect(routineEdit({ ...same, name: "Other" }, cur, false, ["Name"])).toEqual({ name: "Other" });
  });

  it("Zielseite: Vorlage wählt „New page“ vor, ändern nur bei Wechsel, entfernen mit null", () => {
    const morning = { ...ROUTINE_PRESETS.find((p) => p.id === "morning")!, talk: false, resultPage: true };
    expect(morning.prompt).not.toMatch(/Create one page/);
    const f = routineForm(undefined, morning);
    expect(f.resultPage).toBe("new");
    expect(routineCreate(f, false).target).toEqual({ newPage: "Morning briefing" });
    expect(routineCreate(form(), false).target).toBeUndefined();
    const cur = event("e9", "Briefing", { kind: "event", event: "page.created" }, { targetPageID: "p1" });
    const same = routineForm(cur);
    expect(same.resultPage).toBe("p1");
    expect("target" in routinePatch(same, cur, false)).toBe(false);
    expect(routinePatch({ ...same, resultPage: "p2" }, cur, false).target).toEqual({ pageID: "p2" });
    expect(routinePatch({ ...same, resultPage: "" }, cur, false).target).toBeNull();
  });

  it("Record → Formular → Record: nichts geht verloren", () => {
    expect(routineForm()).toMatchObject({ name: "", start: "schedule", when: "daily 07:00", agentID: MAIN_AGENT_ID, leadMinutes: "15", anyone: false, condition: "" });
    const t: RoutineTrigger = { kind: "event", event: "row.changed", databaseID: "d1", propertyID: "p1", equals: "Done", titleContains: "Ship", by: "anyone" };
    const cur = event("e1", "Done tasks", t, { agentID: "a1", condition: "The row has an owner", prompt: "Note it" });
    const f = routineForm(cur);
    expect(f).toMatchObject({ name: "Done tasks", start: "row.changed", databaseID: "d1", propertyID: "p1", equals: "Done", titleContains: "Ship", anyone: true, agentID: "a1", condition: "The row has an owner", prompt: "Note it" });
    expect(routinePatch(f, cur, true)).toEqual({ name: "Done tasks", prompt: "Note it", condition: "The row has an owner", trigger: t, agentID: "a1" });
    const cal = routineForm(event("e2", "Prep", { kind: "event", event: "calendar.event", leadMinutes: 0 }));
    expect([cal.start, cal.leadMinutes, cal.serverCalendar]).toEqual(["calendar.event", "0", false]);
    const enabled = { kind: "event" as const, event: "calendar.event", leadMinutes: 0, serverCalendar: true };
    expect(formTrigger(routineForm(event("e3", "Prep", enabled)))).toEqual(enabled);
  });

  it("Änderung: Ereignis ↔ Uhr, Bedingung leeren, unbekanntes Ereignis bleibt stehen", () => {
    const timed = schedule("s1", "Briefing", { condition: "It is a weekday" });
    // Uhr bleibt Uhr: kein `trigger` im Patch; leere Bedingung löscht sie
    expect(routinePatch({ ...routineForm(timed), when: " daily 06:30 ", condition: " " }, timed, false)).toEqual({ name: "Briefing", prompt: "Do it", condition: "", when: "daily 06:30" });
    // Uhr → Ereignis
    expect(routinePatch({ ...routineForm(timed), start: "page.created" }, timed, false)).toEqual({ name: "Briefing", prompt: "Do it", condition: "It is a weekday", trigger: { kind: "event", event: "page.created" } });
    // Ereignis → Uhr: `trigger: null` und die Zeit
    const ev = event("e1", "Pages", { kind: "event", event: "page.created" });
    expect(routinePatch({ ...routineForm(ev), start: "schedule", when: "weekdays 18:00" }, ev, false)).toEqual({ name: "Pages", prompt: "Do it", condition: "", when: "weekdays 18:00", trigger: null });
    // Ereignis einer neueren Version: weder `trigger` noch `when` anfassen
    const newer = event("e2", "Mail", { kind: "event", event: "later.thing", folder: "Inbox" });
    const f = routineForm(newer);
    expect(f.start).toBe("other");
    expect(routineProblem({ ...f, when: "" })).toBeUndefined();
    expect(routinePatch({ ...f, name: " Mail in " }, newer, true)).toEqual({ name: "Mail in", prompt: "Do it", condition: "", agentID: MAIN_AGENT_ID });
    // Zeitform einer neueren Version: unverändert bleibt sie stehen, eine neue muss lesbar sein
    const later = schedule("s2", "Digest", { when: "fortnightly mon 08:00" });
    const g = routineForm(later);
    expect(routineProblem(g, later)).toBeUndefined();
    expect("when" in routinePatch({ ...g, name: "Digest 2" }, later, false)).toBe(false);
    expect(routineProblem({ ...g, when: "sometimes" }, later)?.field).toBe("when");
  });

  it("Anlegen: Zeit oder Auslöser, Agent nur wenn gewählt, Bedingung nur wenn gesetzt", () => {
    expect(routineCreate(form({ name: " A ", when: " daily 07:00 ", prompt: " Do it " }), false)).toEqual({ name: "A", when: "daily 07:00", prompt: "Do it" });
    expect(routineCreate(form({ start: "page.created", agentID: "a1", condition: " Has text " }), true)).toEqual({ name: "A", when: "", prompt: "Do it", trigger: { kind: "event", event: "page.created" }, agentID: "a1", condition: "Has text" });
    // ohne eigene Agenten gibt es die Auswahl nicht
    expect(routineCreate(form({ agentID: "a1" }), false)).not.toHaveProperty("agentID");
    expect(routineCreate(form(), true)).not.toHaveProperty("agentID");
  });

  it("Properties: worauf man hören kann und wie „Becomes“ gefragt wird", () => {
    expect(["status", "select", "text", "checkbox", "date", "relation"].every((type) => watchable({ type }))).toBe(true);
    expect(["title", "formula", "rollup", "createdTime", "lastEditedTime", "createdBy", "lastEditedBy", "uniqueID", "button"].some((type) => watchable({ type }))).toBe(false);
    const p = (type: string, options: string[] = []) => ({ id: "p", name: "P", type, options });
    expect(becomesInput(undefined)).toEqual({ kind: "none" });
    expect(becomesInput(p("status", ["To do", "Done"]))).toEqual({ kind: "options", options: ["To do", "Done"] });
    expect(becomesInput(p("select"))).toEqual({ kind: "text" });
    expect(becomesInput(p("checkbox"))).toEqual({ kind: "options", options: ["checked", "unchecked"] });
    expect(becomesInput(p("number"))).toEqual({ kind: "text" });
    expect(becomesInput(p("relation"))).toEqual({ kind: "none" });
  });
});

it("jede Vorlage mit Uhrzeit nennt sie in der Beschreibung mit denselben Worten wie in der Zeile", () => {
  const timed = ROUTINE_PRESETS.filter((p) => !p.trigger);
  expect(timed.length).toBeGreaterThan(3);
  for (const p of timed) expect(p.description.startsWith(presetStart(p) + ": "), p.description).toBe(true);
});
