// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { noteForm, type NoteView } from "./noteForm.js";

const VIEW: NoteView = { panel: "text", text: "", file: undefined, busyVoice: false, voice: false, persistent: true, temporary: false, error: "", queueTitle: "Waiting for filing", truncated: false, saved: undefined, sound: false, queue: [], playing: undefined };
const form = (more: Partial<NoteView>) => noteForm({ ...VIEW, ...more });
const items = (more: Partial<NoteView>) => form(more).sections.flatMap((s) => s.items);
const ids = (more: Partial<NoteView>) => items(more).map((i) => i.id);

it("lässt erst speichern, wenn etwas da ist: Text oder Datei", () => {
  expect(form({}).save).toEqual({ label: "Save", disabled: true });
  expect(form({ text: "  " }).save?.disabled).toBe(true);
  expect(form({ text: "Milk" }).save).toEqual({ label: "Save" });
  const file = new File(["x"], "a.txt");
  expect(form({ file }).save).toEqual({ label: "Save" });
  expect(form({ text: "Milk", fetching: true }).save, "die Datei dieser Notiz kommt noch").toEqual({ label: "Save", disabled: true });
  expect(ids({ file })).toEqual(["text", "file", "remove", "record"]);
  expect(items({ busyVoice: true }).find((i) => i.id === "record")).toMatchObject({ disabled: true });
});

it("behält beim Speichern dasselbe Blatt, damit der Text stehen bleibt", () => {
  expect(form({ panel: "saving", text: "Milk" })).toMatchObject({ id: "quick-note", busy: true });
  expect(form({ panel: "saving", voice: true })).toMatchObject({ id: "quick-note-saving", busy: true });
});

it("nennt den Grund, wenn das Speichern scheitert, und verwirft nur nach einer Rückfrage", () => {
  expect(form({ panel: "retry", error: "Offline" })).toMatchObject({ error: "Offline" });
  expect(ids({ panel: "retry" })).toEqual(["retry", "copy", "discard"]);
  expect(ids({ panel: "discard" })).toEqual(["what", "keep", "discard:yes"]);
  expect(items({ panel: "retry", temporary: true })[0]).toMatchObject({ label: "Temporary storage. Notes may disappear on reload.", tone: "danger" });
});

it("spielt genau die Aufnahme, die läuft, als „Pause“", () => {
  const data = (title: string, mime: string) => ({ kind: "capture", title, captureID: title, state: "done", target: { type: "page", id: "p-" + title }, captureFile: { id: "f", mime } }) as unknown as NoteView["queue"][number]["data"];
  const queue = [{ id: "a", data: data("One", "audio/webm") }, { id: "b", data: data("Two", "image/png") }, { id: "c", data: data("Three", "audio/webm") }];
  const all = items({ panel: "queue", queue, playing: { id: "c", playing: true } });
  expect(all.filter((i) => i.id.startsWith("play:")).map((i) => [i.id, i.label])).toEqual([["play:a", "Play"], ["play:c", "Pause"]]);
  expect(items({ panel: "queue", queue, playing: { id: "a", playing: false, failed: true } }).find((i) => i.id === "failed:a")?.label).toBe("Can’t play this file here. Try again when it’s available.");
  expect(form({ panel: "queue", queue }).title).toBe("Waiting for filing");
});

it("verspricht nichts Dauerhaftes, wenn der Speicher nur bis zum Neuladen hält", () => {
  for (const panel of ["text", "saving", "saved"] as const) expect(ids({ panel, temporary: true }), panel).toContain("temporary");
  expect(items({ panel: "saved", temporary: true }).find((i) => i.id === "saved")?.label).toBe("Saved until Based reloads");
  expect(items({ panel: "saved" }).find((i) => i.id === "saved")?.label).toBe("Saved on this device");
});

it("warnt, solange das Angefangene nicht auf dem Gerät liegt", () => {
  expect(ids({ text: "Milk" })).not.toContain("unkept");
  expect(items({ text: "Milk", unkept: true }).find((i) => i.id === "unkept")).toMatchObject({ kind: "words", tone: "danger" });
});
