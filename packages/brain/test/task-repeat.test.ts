// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abnahme 22.12.2026: Wiederholung von Aufgaben – beim Erledigen entsteht die nächste, auf jedem Weg gleich.
import {
  addRow, agentPerson, createTaskTracker, isTrashed, localDay, MemoryPersistence, nextRepeatDay, plainText, pv, rowsOf, setTaskRepeat, setValue, taskRepeat, valueCase, values, WorkspaceStore,
  type CreatedTaskTracker,
} from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, repeatSuccessorID, repeatTask, TaskRowAgents } from "../src/index.js";

function setup() {
  let t = fromMs(Date.UTC(2026, 11, 22, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const errors: unknown[] = [];
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => errors.push(e) });
  store.observe((c) => link.noteChange(c));
  const tracker = createTaskTracker(store, { parent: "w" });
  return { store, agents, tracker, errors };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const day = (store: WorkspaceStore, row: string, prop: string) => (valueCase(store.blocks.get(row)!.values?.[prop])?.[1] as { day?: string } | undefined)?.day;
const date = (d: string) => pv("date", { ...values.parseDate(d)!, includeTime: false });
const status = (store: WorkspaceStore, c: CreatedTaskTracker, name: string) =>
  pv("status", store.databases.get(c.databaseID)!.properties.find((p) => p.id === c.properties.status)!.options!.find((o) => o.name === name)!.id);
const statusName = (store: WorkspaceStore, c: CreatedTaskTracker, row: string) => {
  const p = store.databases.get(c.databaseID)!.properties.find((x) => x.id === c.properties.status)!;
  return p.options!.find((o) => o.id === valueCase(store.blocks.get(row)!.values?.[p.id])?.[1])?.name;
};
const live = (store: WorkspaceStore, c: CreatedTaskTracker) => rowsOf(store, c.databaseID).filter((r) => !isTrashed(store, r.id));

describe("Wiederholung von Aufgaben", () => {
  it("erledigen: die nächste Aufgabe mit dem nächsten Termin; Wiederholung wandert mit; nichts doppelt", async () => {
    const { store, tracker, agents, errors } = setup();
    const p = tracker.properties;
    const agent = agents.createAgent({ name: "Researcher", role: "r" });
    const row = addRow(store, tracker.databaseID, { title: "Water the plants" })!;
    const db = () => store.databases.get(tracker.databaseID)!;
    setValue(store, row, p.start, date("2026-12-20"));
    setValue(store, row, p.due, date("2026-12-22"));
    setValue(store, row, p.priority, pv("select", db().properties.find((x) => x.id === p.priority)!.options![1]!.id));
    setTaskRepeat(store, row, "Weekly");
    await tick();
    expect(live(store, tracker)).toHaveLength(1);

    setValue(store, row, p.status, status(store, tracker, "Completed"));
    await tick();
    const next = repeatSuccessorID(row);
    expect(live(store, tracker).map((r) => r.id).sort()).toEqual([row, next].sort());
    const n = store.blocks.get(next)!;
    expect(plainText(n.text)).toBe("Water the plants");
    expect(day(store, next, p.due)).toBe("2026-12-29");
    expect(day(store, next, p.start)).toBe("2026-12-27");
    expect(statusName(store, tracker, next)).toBe("Not started");
    expect(n.values?.[p.priority]).toEqual(store.blocks.get(row)!.values?.[p.priority]);
    expect(taskRepeat(n, db())).toBe("Weekly");
    // die erledigte Zeile bleibt als Verlauf stehen, unverändert (sonst ginge Undo nicht mehr)
    expect(day(store, row, p.due)).toBe("2026-12-22");
    expect(statusName(store, tracker, row)).toBe("Completed");

    // weitere Änderungen an der erledigten Zeile legen nichts mehr an
    store.setText(row, "Water the plants (done)");
    await tick();
    expect(live(store, tracker)).toHaveLength(2);

    // die Reihe geht weiter; ein Agent als Zuständiger wandert nicht mit (er finge sofort an)
    setValue(store, next, p.assignee, pv("person", ["me", agentPerson(agent.id)]));
    await tick();
    setValue(store, next, p.status, status(store, tracker, "Completed"));
    await tick();
    const third = store.blocks.get(repeatSuccessorID(next))!;
    expect(day(store, third.id, p.due)).toBe("2027-01-05");
    expect(valueCase(third.values?.[p.assignee])?.[1]).toEqual(["me"]);
    expect(agents.runs().filter((r) => r.data.taskRowID === third.id)).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("Erledigen zurücknehmen (auch per Undo): die unberührte Nachfolgerin verschwindet und entsteht beim nächsten Erledigen neu; eine bearbeitete bleibt", async () => {
    const { store, tracker } = setup();
    const p = tracker.properties;
    const db = () => store.databases.get(tracker.databaseID)!;
    const row = addRow(store, tracker.databaseID, { title: "Send report" })!;
    setValue(store, row, p.due, date("2027-01-31"));
    setTaskRepeat(store, row, "Monthly");
    setValue(store, row, p.status, status(store, tracker, "Completed"));
    await tick();
    const next = repeatSuccessorID(row);
    expect(day(store, next, p.due)).toBe("2027-02-28");

    setValue(store, row, p.status, status(store, tracker, "In progress"));
    await tick();
    expect(store.blocks.has(next)).toBe(false);
    expect(taskRepeat(store.blocks.get(row)!, db())).toBe("Monthly");
    expect(live(store, tracker).map((r) => r.id)).toEqual([row]);

    // mit neuem Termin noch einmal erledigen: die Nachfolgerin entsteht neu, mit dem Termin von jetzt
    setValue(store, row, p.due, date("2027-03-31"));
    setValue(store, row, p.status, status(store, tracker, "Completed"));
    await tick();
    expect(day(store, next, p.due)).toBe("2027-04-30");

    // Undo nimmt das Erledigen zurück (nicht den Folgeschritt) – mit demselben Ergebnis
    store.undo();
    await tick();
    expect(statusName(store, tracker, row)).toBe("In progress");
    expect(store.blocks.has(next)).toBe(false);
    expect(live(store, tracker).map((r) => r.id)).toEqual([row]);

    // eine Nachfolgerin, an der schon gearbeitet wurde, bleibt beim Wiederöffnen stehen
    const other = addRow(store, tracker.databaseID, { title: "Review budget" })!;
    setValue(store, other, p.due, date("2026-12-22"));
    setTaskRepeat(store, other, "Daily");
    setValue(store, other, p.status, status(store, tracker, "Completed"));
    await tick();
    const follow = repeatSuccessorID(other);
    setValue(store, follow, p.status, status(store, tracker, "In progress"));
    await tick();
    setValue(store, other, p.status, status(store, tracker, "Not started"));
    await tick();
    expect(store.blocks.has(follow)).toBe(true);
    expect(taskRepeat(store.blocks.get(follow)!, db())).toBe("Daily");

    // die Nachfolgerin gelöscht (Papierkorb): die Reihe ist beendet, auch wenn die erledigte Zeile noch einmal angefasst wird
    const ended = addRow(store, tracker.databaseID, { title: "Old habit" })!;
    setValue(store, ended, p.due, date("2026-12-22"));
    setTaskRepeat(store, ended, "Daily");
    setValue(store, ended, p.status, status(store, tracker, "Completed"));
    await tick();
    store.deleteBlocks([repeatSuccessorID(ended)]);
    await tick();
    store.setText(ended, "Old habit (kept)");
    await tick();
    expect(isTrashed(store, repeatSuccessorID(ended))).toBe(true);
    expect(live(store, tracker).filter((r) => plainText(r.text).startsWith("Old habit"))).toHaveLength(1);
  });

  it("ohne Fälligkeit zählt der Tag des Erledigens; abgebrochen oder ohne Wiederholung: nichts; direkter Aufruf ist wiederholbar", async () => {
    const { store, tracker } = setup();
    const p = tracker.properties;
    const noDue = addRow(store, tracker.databaseID, { title: "No due" })!;
    setTaskRepeat(store, noDue, "Daily");
    setValue(store, noDue, p.status, status(store, tracker, "Completed"));
    const canceled = addRow(store, tracker.databaseID, { title: "Canceled" })!;
    setValue(store, canceled, p.due, date("2026-12-22"));
    setTaskRepeat(store, canceled, "Daily");
    setValue(store, canceled, p.status, status(store, tracker, "Canceled"));
    const plain = addRow(store, tracker.databaseID, { title: "Plain" })!;
    setValue(store, plain, p.due, date("2026-12-22"));
    setValue(store, plain, p.status, status(store, tracker, "Completed"));
    await tick();
    // die Uhr des Tests steht auf dem 22. 12. 2026: die nächste ist am 23. fällig
    expect(day(store, repeatSuccessorID(noDue), p.due)).toBe(nextRepeatDay(localDay(store.now()), "Daily"));
    expect(live(store, tracker)).toHaveLength(4);
    for (const id of [noDue, canceled, plain]) expect(repeatTask(store, id)).toBeUndefined();
    expect(live(store, tracker)).toHaveLength(4);
  });

  it.each([
    ["Weekly", "2027-03-21T09:00:00", "2027-03-28T09:00:00"],
    ["Weekly", "2027-03-28T09:00:00", "2027-04-04T09:00:00"],
    ["Weekly", "2027-10-24T09:00:00", "2027-10-31T09:00:00"],
    ["Daily", "2027-03-27T23:30:00", "2027-03-28T23:30:00"],
  ] as const)("mit Uhrzeit: über die Zeitumstellung bleibt die Uhrzeit (%s, %s)", async (repeat, from, to) => {
    const old = process.env.TZ;
    process.env.TZ = "Europe/Vienna";
    try {
      const { store, tracker } = setup();
      const p = tracker.properties, at = (iso: string) => fromMs(new Date(iso).getTime());
      const row = addRow(store, tracker.databaseID, { title: "Call the office" })!;
      setValue(store, row, p.due, pv("date", { start: at(from), end: at(from) + 1800, includeTime: true }));
      setTaskRepeat(store, row, repeat);
      setValue(store, row, p.status, status(store, tracker, "Completed"));
      await tick();
      expect(valueCase(store.blocks.get(repeatSuccessorID(row))!.values?.[p.due])?.[1]).toEqual({ start: at(to), end: at(to) + 1800, includeTime: true });
    } finally { process.env.TZ = old; }
  });
});
