// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Drive (Elija 11.12.2026): Dateien und Ordner als Records – anlegen, verschieben, Papierkorb, endgültig löschen.
import { describe, expect, it } from "vitest";
import { assetIDsInStore, DRIVE_FILE_TYPE, driveIndex, driveName, drivePath, DriveStore, driveTrashed, MemoryPersistence, splitExtension, WorkspaceStore } from "../src/index.js";

const HASH = (c: string) => c.repeat(64);
const asset = (c: string, name: string, size = 10) => ({ id: HASH(c), name, size, mime: "application/pdf" });

function setup() {
  let t = 800_000_000;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, drive: new DriveStore(store) };
}

describe("Drive", () => {
  it("Datei ablegen: Record unter „w“ mit AssetRef; Sicherung und Archiv finden die Datei", () => {
    const { store, drive } = setup();
    const f = drive.addFile(asset("a", "Report.pdf"));
    expect(f).toMatchObject({ kind: "file", name: "Report.pdf", starred: false, asset: { id: HASH("a"), name: "Report.pdf", size: 10, mime: "application/pdf" } });
    const b = store.blocks.get(f.id)!;
    expect(b.type).toBe(DRIVE_FILE_TYPE);
    expect(b.parent).toBe("w");
    expect(assetIDsInStore(store).has(HASH("a"))).toBe(true);
    expect(drive.snapshot()).toMatchObject({ files: [{ id: f.id }], folders: [] });
  });

  it("Ordner: anlegen, verschachteln, Pfad; nicht in sich selbst verschieben", () => {
    const { drive } = setup();
    const a = drive.createFolder(" Contracts ");
    const b = drive.createFolder("2026", { parentID: a.id });
    const f = drive.addFile(asset("a", "nda.pdf"), { folderID: b.id });
    expect(a.name).toBe("Contracts");
    const ix = driveIndex(drive.snapshot());
    expect(drivePath(ix, f.folderID).map((x) => x.name)).toEqual(["Contracts", "2026"]);
    expect(() => drive.move([a.id], b.id)).toThrow("A folder can't be moved into itself.");
    expect(() => drive.move([a.id], a.id)).toThrow("A folder can't be moved into itself.");
    expect(() => drive.createFolder("  ")).toThrow("Give the folder a name.");
    expect(() => drive.createFolder("x", { parentID: "nope" })).toThrow("This folder no longer exists.");
    expect(drive.move([f.id], undefined)).toBe(1);
    expect(drive.move([f.id], undefined)).toBe(0);
    expect(drive.snapshot().files[0]!.folderID).toBeUndefined();
    expect(drive.move([f.id, b.id], undefined)).toBe(1);
    expect(drive.snapshot().folders.find((x) => x.id === b.id)!.folderID).toBeUndefined();
  });

  it("umbenennen und markieren; unbekannte Felder bleiben erhalten (ADR 0002)", () => {
    const { store, drive } = setup();
    const f = drive.addFile(asset("a", "a.pdf"));
    store.transact("fremd", (tx) => tx.update(f.id, (b) => { (b.props as Record<string, Record<string, unknown>>).file!.future = { x: 1 }; }), { undoable: false });
    expect(drive.rename(f.id, "  Offer / final.pdf ").name).toBe("Offer - final.pdf");
    // Die Endung geht nie verloren, eine andere bekannte Endung bleibt
    for (const [typed, name] of [["Offer", "Offer.pdf"], ["Report 12.2026", "Report 12.2026.pdf"], ["Dr. Berger", "Dr. Berger.pdf"], ["Offer.PDF", "Offer.PDF"], ["Offer.txt", "Offer.txt"], ["Offer.docx", "Offer.docx"], ["Offer.", "Offer.pdf"]] as const) {
      drive.rename(f.id, "x.pdf");
      expect(drive.rename(f.id, typed).name).toBe(name);
    }
    expect(drive.rename(drive.addFile(asset("m", "Makefile")).id, "Build").name).toBe("Build");
    expect(drive.rename(drive.createFolder("a.b").id, "Folder").name).toBe("Folder");
    expect(() => drive.rename(f.id, " ")).toThrow("Give it a name.");
    drive.star([f.id], true);
    expect(drive.snapshot().files[0]).toMatchObject({ starred: true, asset: { name: "a.pdf" } });
    drive.star([f.id], false);
    const data = (store.blocks.get(f.id)!.props as Record<string, Record<string, unknown>>).file!;
    expect(data.future).toEqual({ x: 1 });
    expect("starred" in data).toBe(false);
  });

  it("Papierkorb: ein Ordner nimmt seinen Inhalt mit und bringt ihn zurück", () => {
    const { drive } = setup();
    const a = drive.createFolder("A");
    const f = drive.addFile(asset("a", "a.pdf"), { folderID: a.id });
    expect(drive.trash([a.id])).toBe(1);
    let ix = driveIndex(drive.snapshot());
    expect(driveTrashed(ix, ix.byID.get(f.id)!)).toBe(true);
    expect(ix.byID.get(f.id)!.trashedAt).toBeUndefined();
    expect(() => drive.addFile(asset("b", "b.pdf"), { folderID: a.id })).toThrow("This folder is in the Trash.");
    expect(drive.restore([a.id])).toBe(1);
    ix = driveIndex(drive.snapshot());
    expect(driveTrashed(ix, ix.byID.get(f.id)!)).toBe(false);
    expect(ix.byID.get(f.id)!.folderID).toBe(a.id);
  });

  it("zurückholen aus einem gelöschten Ordner legt die Datei auf die oberste Ebene", () => {
    const { drive } = setup();
    const a = drive.createFolder("A");
    const f = drive.addFile(asset("a", "a.pdf"), { folderID: a.id });
    drive.trash([f.id]);
    drive.trash([a.id]);
    drive.restore([f.id]);
    const ix = driveIndex(drive.snapshot());
    expect(ix.byID.get(f.id)).toMatchObject({ kind: "file" });
    expect(ix.byID.get(f.id)!.folderID).toBeUndefined();
    expect(driveTrashed(ix, ix.byID.get(f.id)!)).toBe(false);
  });

  it("endgültig löschen: nur aus dem Papierkorb, Ordner samt Inhalt", () => {
    const { store, drive } = setup();
    const a = drive.createFolder("A");
    const sub = drive.createFolder("B", { parentID: a.id });
    const f = drive.addFile(asset("a", "a.pdf"), { folderID: sub.id });
    const keep = drive.addFile(asset("b", "b.pdf"));
    expect(drive.deleteForever([a.id, keep.id])).toBe(0);
    drive.trash([a.id]);
    expect(drive.emptyTrash()).toBe(3);
    expect(store.blocks.get(f.id)).toBeUndefined();
    expect(drive.snapshot()).toMatchObject({ files: [{ id: keep.id }], folders: [] });
  });

  it("eine Schleife aus zwei Geräten (A in B, B in A) hängt nichts auf", () => {
    const { store, drive } = setup();
    const a = drive.createFolder("A");
    const b = drive.createFolder("B", { parentID: a.id });
    store.transact("anderes Gerät", (tx) => tx.update(a.id, (x) => { (x.props as Record<string, Record<string, unknown>>).folder!.parentID = b.id; }), { undoable: false });
    const ix = driveIndex(drive.snapshot());
    expect(drivePath(ix, a.id).length).toBeLessThanOrEqual(2);
    expect(driveTrashed(ix, ix.byID.get(a.id)!)).toBe(false);
  });

  it("Namen und Endungen", () => {
    expect(driveName("  a\n b/c  ")).toBe("a b-c");
    const long = driveName("x".repeat(300) + ".pdf");
    expect(long.length).toBe(200);
    expect(long.endsWith(".pdf")).toBe(true);
    expect(splitExtension("report.final.pdf")).toEqual(["report.final", ".pdf"]);
    expect(splitExtension(".env")).toEqual([".env", ""]);
    expect(splitExtension("README")).toEqual(["README", ""]);
  });
});
