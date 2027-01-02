// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Drive: Zeilen der Liste aus dem Stand – Reiter, Ordner, Suche, Art, Sortierung, Ziele zum Verschieben.
import { driveIndex, type DriveFile, type DriveFolder, type DriveSnapshot } from "@based/core";
import { describe, expect, it } from "vitest";
import { countLabel, DEFAULT_VIEW, defaultOrder, driveKind, driveListing, driveSidebar, moveTargets, rangeSelect, siblingFile, uploadSummary } from "./model.js";

let t = 100;
const file = (id: string, name: string, x: Partial<DriveFile> = {}, size = 1000): DriveFile => ({ kind: "file", id, name, asset: { id: id.repeat(64).slice(0, 64), name, size }, starred: false, createdAt: (t += 1), updatedAt: t, ...x });
const folder = (id: string, name: string, x: Partial<DriveFolder> = {}): DriveFolder => ({ kind: "folder", id, name, starred: false, createdAt: (t += 1), updatedAt: t, ...x });

const snap = (): DriveSnapshot => ({
  folders: [folder("A", "Contracts"), folder("B", "2026", { folderID: "A" }), folder("T", "Old", { trashedAt: 500 })],
  files: [
    file("f1", "zeta.pdf"), file("f2", "alpha 10.pdf", {}, 5000), file("f3", "alpha 2.png", { starred: true }),
    file("f4", "nda.pdf", { folderID: "B" }), file("f5", "in-old.txt", { folderID: "T" }), file("f6", "gone.docx", { trashedAt: 600 }),
  ],
});
const names = (s: DriveSnapshot, v: Partial<typeof DEFAULT_VIEW>) => driveListing(s, { ...DEFAULT_VIEW, ...v }).rows.map((r) => r.item.name);

describe("Drive-Liste", () => {
  it("oberste Ebene: Ordner zuerst, dann nach Name (Zahlen als Zahlen); Gelöschtes fehlt", () => {
    expect(names(snap(), {})).toEqual(["Contracts", "alpha 2.png", "alpha 10.pdf", "zeta.pdf"]);
    expect(names(snap(), { desc: true })).toEqual(["Contracts", "zeta.pdf", "alpha 10.pdf", "alpha 2.png"]);
    expect(names(snap(), { sort: "size", desc: true })).toEqual(["Contracts", "alpha 10.pdf", "zeta.pdf", "alpha 2.png"]);
  });

  it("preview arrows follow the list order and skip folders, trash and other folders", () => {
    const notes = file("1", "notes.txt");
    const offer = file("2", "Offer 2026.pdf");
    const s = { folders: [folder("A", "Papers")], files: [
      offer, file("3", "notes2.txt", { trashedAt: 10 }), file("4", "notes3.txt", { folderID: "A" }), notes,
    ] };
    const ix = driveIndex(s);
    expect(names(s, {})).toEqual(["Papers", notes.name, offer.name]);
    expect(siblingFile(ix, notes, 1)).toBe(offer);
    expect(siblingFile(ix, offer, -1)).toBe(notes);
    expect(siblingFile(ix, notes, -1)).toBeUndefined();
    expect(siblingFile(ix, offer, 1)).toBeUndefined();
  });

  it("im Ordner: Inhalt und Pfad; ein Ordner zählt seine Einträge", () => {
    const l = driveListing(snap(), { ...DEFAULT_VIEW, folderID: "A" });
    expect(l.rows.map((r) => [r.item.name, r.size])).toEqual([["2026", "1 item"]]);
    expect(l.path.map((f) => f.name)).toEqual(["Contracts"]);
    expect(driveListing(snap(), { ...DEFAULT_VIEW, folderID: "B" }).path.map((f) => f.name)).toEqual(["Contracts", "2026"]);
  });

  it("Suche gilt im offenen Ordner und darunter und zeigt den Ort", () => {
    const l = driveListing(snap(), { ...DEFAULT_VIEW, query: "NDA" });
    expect(l.rows.map((r) => [r.item.name, r.location])).toEqual([["nda.pdf", "Contracts / 2026"]]);
    expect(l.showLocation).toBe(true);
    expect(names(snap(), { folderID: "A", query: "alpha" })).toEqual([]);
    expect(driveListing(snap(), { ...DEFAULT_VIEW, folderID: "A", query: "alpha" }).empty?.title).toBe("No matching files");
  });

  it("Art filtern", () => {
    expect(names(snap(), { kind: "pdf" })).toEqual(["alpha 10.pdf", "zeta.pdf"]);
    expect(names(snap(), { kind: "folder" })).toEqual(["Contracts"]);
    expect(driveKind(file("x", "Plan.DOCX"))).toBe("document");
    expect(driveKind(file("x", "renamed", { asset: { id: "x", name: "scan.pdf" } }))).toBe("pdf");
    expect(driveKind(file("x", "data.csv"))).toBe("sheet");
    expect(driveKind(file("x", "backup.zip"))).toBe("archive");
  });

  it("Recent folgt der gewählten Sortierung", () => {
    expect(names(snap(), { tab: "recent", sort: "size", desc: true })[0]).toBe("alpha 10.pdf");
    expect(defaultOrder("recent")).toEqual({ by: "modified", desc: true });
    expect(defaultOrder("starred")).toEqual({ by: "name", desc: false });
  });

  const newest = { sort: "modified", desc: true } as const;
  it("Recent: nur Dateien, neueste zuerst; Starred; Trash zeigt nur selbst Gelöschtes", () => {
    expect(names(snap(), { tab: "recent", ...newest })).toEqual(["nda.pdf", "alpha 2.png", "alpha 10.pdf", "zeta.pdf"]);
    expect(names(snap(), { tab: "starred" })).toEqual(["alpha 2.png"]);
    expect(names(snap(), { tab: "trash", ...newest })).toEqual(["gone.docx", "Old"]);
  });

  it("leere Zustände und ein Ordner, den es nicht mehr gibt", () => {
    const empty: DriveSnapshot = { files: [], folders: [] };
    expect(driveListing(empty, DEFAULT_VIEW).empty?.title).toBe("No files yet");
    expect(driveListing(empty, { ...DEFAULT_VIEW, tab: "trash" }).empty).toEqual({ title: "Trash is empty", text: "" });
    expect(driveListing(empty, { ...DEFAULT_VIEW, tab: "starred" }).empty?.title).toBe("No starred items yet");
    expect(driveListing(empty, { ...DEFAULT_VIEW, tab: "recent" }).empty?.title).toBe("No recent files yet");
    const l = driveListing(snap(), { ...DEFAULT_VIEW, folderID: "T" });
    expect(l.missing).toBe(true);
    expect(l.empty?.title).toBe("This folder is gone");
    expect(driveListing(snap(), { ...DEFAULT_VIEW, folderID: "B" }).empty).toBeUndefined();
  });

  it("Ziele zum Verschieben: kein Ordner in sich selbst oder darunter, nichts aus dem Papierkorb", () => {
    expect(moveTargets(snap(), ["f1"]).map((x) => [x.label, x.path])).toEqual([["My Drive", ""], ["Contracts", ""], ["2026", "Contracts"]]);
    expect(moveTargets(snap(), ["A"]).map((x) => x.label)).toEqual(["My Drive"]);
  });

  it("Leiste des Bereichs: Zähler für Starred und Trash, Ordner der obersten Ebene mit Inhalt", () => {
    expect(driveSidebar(snap())).toEqual({ starred: 1, trash: 2, folders: [{ id: "A", name: "Contracts", count: 1 }] });
  });

  it("Bereichsauswahl, Anzahl, Meldung nach dem Hochladen", () => {
    expect(rangeSelect(["a", "b", "c", "d"], "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeSelect(["a", "b"], undefined, "b")).toEqual(["b"]);
    expect(countLabel(1)).toBe("1 item");
    expect(countLabel(1200)).toBe("1,200 items");
    expect(uploadSummary(3, [])).toBe("Added 3 files");
    expect(uploadSummary(1, ["“big.mov” is larger than 100 MB."])).toBe("Added 1 of 2 files. “big.mov” is larger than 100 MB.");
    expect(uploadSummary(0, ["a", "b"])).toBe("2 files couldn't be added.");
  });
});
