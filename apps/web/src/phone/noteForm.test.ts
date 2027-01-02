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

const pdf = new File(["%PDF"], "2026-12-20 Scan.pdf", { type: "application/pdf" });
const read = { state: "read" as const, pages: ["Rechnung 7319", "Lieferung 4817"], empty: [] };
const handover = { name: "Beleg.pdf", size: 2_048, message: "", edited: false, text: "Rechnung 7319", model: "anthropic/one", place: "This device", reading: false, sending: false, ready: true };

it("bietet das Scannen nur an, solange keine Datei dazugehört", () => {
  expect(items({}).find((i) => i.id === "attach")).toMatchObject({ kind: "attach", scan: "scan" });
  expect(ids({ file: pdf })).not.toContain("attach");
});

it("zeigt zu einem PDF Namen, Textprüfung und nur mit Text den Weg zum Main Agent", () => {
  expect(ids({ file: pdf, check: read, gives: true })).toEqual(["text", "name", "check", "give", "remove", "record"]);
  expect(items({ file: pdf, check: read }).find((i) => i.id === "name")).toMatchObject({ value: "2026-12-20 Scan" });
  expect(ids({ file: pdf, check: read }), "ohne Main Agent").not.toContain("give");
  expect(ids({ file: pdf, check: { state: "reading" }, gives: true })).not.toContain("give");
  expect(ids({ file: pdf, check: { ...read, pages: ["", ""], empty: [1, 2] }, gives: true })).not.toContain("give");
  expect(form({ file: pdf, check: { state: "reading" } }).save, "das Sichern wartet nicht auf die Prüfung").toEqual({ label: "Save" });
});

it("lässt diktieren, solange keine Aufnahme läuft", () => {
  expect(items({}).find((i) => i.id === "text")).toMatchObject({ dictate: true });
  expect(items({ busyVoice: true }).find((i) => i.id === "text")).not.toHaveProperty("dictate");
});

it("sendet erst, wenn der Text dasteht, und nennt, was nicht gezeigt wird", () => {
  expect(form({ panel: "handover", handover: { ...handover, text: undefined, reading: true, ready: false } }).save).toEqual({ label: "Send", disabled: true });
  expect(form({ panel: "handover", handover })).toMatchObject({ id: "quick-note-handover", save: { label: "Send" } });
  expect(form({ panel: "handover", handover }).dirty).toBeUndefined();
  expect(form({ panel: "handover", handover: { ...handover, edited: true } }).dirty).toBe(true);
  const long = items({ panel: "handover", handover: { ...handover, text: "x".repeat(5_200) } });
  expect(long.find((i) => i.id === "text")?.label).toHaveLength(4_001);
  expect(long.find((i) => i.id === "rest")?.label).toBe("1,200 more characters are sent as well.");
});

it("jedes Öffnen hat seine eigene Kennung, und beim Tippen bleibt sie gleich", () => {
  expect(form({ session: "a", text: "M" }).id).toBe("quick-note:a");
  expect(form({ session: "a", text: "Milk", file: pdf, check: read }).id).toBe("quick-note:a");
  expect(form({ session: "a", panel: "saving", text: "Milk" }).id, "auch beim Sichern").toBe("quick-note:a");
  expect(form({ session: "b" }).id).toBe("quick-note:b");
  for (const panel of ["retry", "discard", "error", "saved", "queue"] as const) expect(form({ session: "a", panel }).id).toBe("quick-note-" + panel + ":a");
  expect(form({ session: "a", panel: "handover", handover }).id).toBe("quick-note-handover:a");
});

const photo = new File(["x"], "Tafel.jpg", { type: "image/jpeg" });
const shown = { ...handover, name: "Tafel.jpg", photo: true, text: undefined };

it("ein Foto lässt sich wie ein PDF mit Text übergeben, und der Knopf wartet auf ein laufendes Diktat", () => {
  expect(ids({ file: photo, photo: true, gives: true })).toEqual(["text", "file", "give", "remove", "record"]);
  expect(items({ file: photo, photo: true, gives: true }).find((i) => i.id === "give")).toMatchObject({ label: "Give to main agent…", waits: true });
  expect(items({ file: pdf, check: read, gives: true }).find((i) => i.id === "give")).toMatchObject({ waits: true });
  expect(ids({ file: photo, photo: true }), "ohne Main Agent").not.toContain("give");
  expect(ids({ file: photo, photo: true, gives: true, given: true })).toEqual(["text", "file", "given", "remove", "record"]);
  expect(ids({ panel: "retry", photo: true, gives: true, given: true })[0], "gesendet, aber noch nicht gesichert").toBe("given");
});

it("zeigt Foto und Nachricht als einen Entwurf und sagt, was davon ankommt", () => {
  const both = { panel: "handover" as const, handover: { ...shown, message: "Whiteboard from Atlas" } };
  expect(items(both).find((i) => i.id === "message")).toMatchObject({ value: "Whiteboard from Atlas", dictate: true });
  expect(items(both).find((i) => i.id === "document")).toMatchObject({ label: "Tafel.jpg", symbol: "photo" });
  expect(form(both).sections.find((x) => x.id === "gets")?.note).toBe("A copy of the photo is sent with your message, without its location or other hidden details. The original stays in your note.");
  expect(ids(both)).not.toContain("smaller");
  expect(items({ ...both, handover: { ...shown, smaller: true } }).find((i) => i.id === "smaller")?.label).toBe("A smaller copy is sent.");
  expect(items({ ...both, handover: { ...shown, reading: true, ready: false } }).find((i) => i.id === "reading")?.label).toBe("Preparing the photo…");
});

it("nennt vor dem Senden Ort, Modell und Konto, und ein neues Ziel verlangt eine Zusage", () => {
  const where = (more: object) => form({ panel: "handover", handover: { ...handover, ...more } }).sections.find((x) => x.id === "to")!;
  expect(where({}).title).toBe("Where it goes");
  expect(where({}).items.map((i) => [i.id, "value" in i ? i.value : undefined])).toEqual([["agent", "This device"], ["model", "anthropic/one"]]);
  expect(where({ account: "Work" }).items.find((i) => i.id === "account")).toMatchObject({ value: "Work" });
  expect(where({ model: undefined }).items.find((i) => i.id === "model")).toMatchObject({ value: "Agent default" });
  expect(where({ confirm: "two", ready: false }).items.at(-1)).toMatchObject({ kind: "button", id: "confirm:two", label: "Use this destination", waits: true });
  expect(form({ panel: "handover", handover: { ...handover, confirm: "two", ready: false } }).save).toEqual({ label: "Send", disabled: true });
});

it("sagt, warum gerade nichts hinausgeht", () => {
  const notice = "Finish dictating first. Your words are still being added.";
  expect(form({ text: "Milk", notice }).error).toBe(notice);
  expect(form({ panel: "handover", handover, notice }).error).toBe(notice);
  expect(form({ panel: "handover", handover: { ...handover, error: "Offline." }, notice }).error, "der Fehler beim Senden geht vor").toBe("Offline.");
});
