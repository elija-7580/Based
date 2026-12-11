// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { DriveFile, DriveFolder, DriveSnapshot } from "@based/core";
import { DRIVE_READ_MAX_CHARS, driveToolHost, formatDriveList, type DriveText } from "../src/drive/tool.js";

const file = (id: string, name: string, folderID?: string, extra: Partial<DriveFile> = {}): DriveFile => ({
  kind: "file", id, name, asset: { id: "a-" + id, name, mime: "", size: 2048 } as DriveFile["asset"], starred: false, createdAt: 0, updatedAt: 0, ...(folderID ? { folderID } : {}), ...extra,
});
const folder = (id: string, name: string, folderID?: string, extra: Partial<DriveFolder> = {}): DriveFolder => ({ kind: "folder", id, name, starred: false, createdAt: 0, updatedAt: 0, ...(folderID ? { folderID } : {}), ...extra });

const SNAP: DriveSnapshot = {
  folders: [folder("f1", "Contracts"), folder("f2", "2026", "f1"), folder("f3", "Old", undefined, { trashedAt: 1 })],
  files: [file("a", "Offer Acme.pdf", "f2", { starred: true }), file("b", "notes.md"), file("c", "gone.txt", "f3"), file("d", "photo.png")],
};

function host(texts: Record<string, DriveText> = {}) {
  const asked: { id: string; fromPage: number }[] = [];
  const h = driveToolHost({
    snapshot: async () => SNAP,
    text: async (f, o) => { asked.push({ id: f.id, fromPage: o.fromPage }); return texts[f.id] ?? { kind: "none", reason: "images have no text." }; },
  });
  return { call: (name: string, input: Record<string, unknown> = {}) => h.call(name, input as never), asked, h };
}

describe("Drive für Agenten (Liste, drive_read, drive_write_text)", () => {
  it("zeigt die oberste Ebene, Ordner zuerst, ohne den Papierkorb", () => {
    const r = formatDriveList(SNAP);
    expect(r.isError).toBe(false);
    expect(r.text.split("\n")).toEqual(["Drive (top level)", "- [folder] Contracts (id: f1) · 1 item", "- notes.md (id: b) · md · 2 KB", "- photo.png (id: d) · png · 2 KB"]);
  });

  it("listet einen Ordner und sucht über alle Ordner nach Namen, mit Pfad", () => {
    expect(formatDriveList(SNAP, { folder: "f2" }).text).toBe("Drive / Contracts / 2026\n- Offer Acme.pdf (id: a) · pdf · 2 KB · starred");
    expect(formatDriveList(SNAP, { query: "acme offer" }).text).toContain("- Offer Acme.pdf (id: a) · pdf · 2 KB · starred · in Contracts / 2026");
    expect(formatDriveList(SNAP, { query: "gone" }).text).toBe("Nothing in the Drive matches “gone”.");
    expect(formatDriveList(SNAP, { folder: "f3" }).isError).toBe(true);
  });

  it("schreibt Textdateien neu oder überschreibt sie; nur Text-Endungen, nur bekannte Ordner", async () => {
    const written: unknown[] = [];
    const h = driveToolHost({
      snapshot: async () => SNAP, text: async () => ({ kind: "none", reason: "" }),
      writeText: async (o) => { written.push(o); return file(o.id ?? "new", o.id ? "notes.md" : o.name); },
    });
    const call = (input: Record<string, unknown>) => h.call("drive_write_text", input as never);
    expect(h.isWrite("drive_write_text")).toBe(true);
    expect((await call({ content: "# Hi", name: "Summary.md", folder: "f2" })).text).toBe("Created “Summary.md” in the Drive (id: new).");
    expect(written[0]).toEqual({ content: "# Hi", name: "Summary.md", mime: "text/markdown", folderID: "f2" });
    expect((await call({ content: "new", id: "b" })).text).toContain("Wrote 3 characters to “notes.md”");
    expect((await call({ content: "x", name: "pic.png" })).isError).toBe(true);
    expect((await call({ content: "x", id: "d" })).isError).toBe(true);
    expect((await call({ content: "x", name: "a.md", folder: "f3" })).isError).toBe(true);
    expect((await call({ content: "x" })).isError).toBe(true);
    // ohne writeText bietet der Host das Werkzeug nicht an
    expect(host().h.specs.map((x) => x.name)).toEqual(["drive_read"]);
  });

  it("liest Textdateien in Teilen", async () => {
    const long = "x".repeat(DRIVE_READ_MAX_CHARS + 10);
    const { call } = host({ b: { kind: "text", text: long } });
    const first = await call("drive_read", { id: "b" });
    expect(first.text).toContain(`continue with offset: ${DRIVE_READ_MAX_CHARS}`);
    const rest = await call("drive_read", { id: "b", offset: DRIVE_READ_MAX_CHARS });
    expect(rest.text).toBe(`# notes.md (from character ${DRIVE_READ_MAX_CHARS})\n\n${"x".repeat(10)}`);
    expect((await call("drive_read", { id: "b", offset: long.length + 5 })).isError).toBe(true);
  });

  it("liest PDFs seitenweise und sagt, wie es weitergeht", async () => {
    const { call, asked } = host({ a: { kind: "pdf", pages: ["First page.", "", "y".repeat(DRIVE_READ_MAX_CHARS)], pageCount: 9 } });
    const r = await call("drive_read", { id: "a", from_page: 4 });
    expect(asked).toEqual([{ id: "a", fromPage: 4 }]);
    expect(r.text).toContain("# Offer Acme.pdf (PDF, 9 pages)");
    expect(r.text).toContain("## Page 4\n\nFirst page.");
    expect(r.text).toContain("## Page 5\n\n(no text on this page");
    expect(r.text).not.toContain("## Page 6");
    expect(r.text).toContain("continue with from_page: 6");
    expect((await call("drive_read", { id: "a", from_page: 10 })).isError).toBe(true);
  });

  it("sagt klar, was sich nicht lesen lässt, und kennt nichts aus dem Papierkorb", async () => {
    const { call, h } = host();
    expect((await call("drive_read", { id: "d" })).text).toBe("“photo.png” can't be read as text: images have no text.");
    expect((await call("drive_read", { id: "c" })).isError).toBe(true);
    expect((await call("drive_read", { id: "f1" })).text).toContain("is a folder");
    expect((await call("drive_read", {})).isError).toBe(true);
    expect(h.isWrite("drive_read")).toBe(false);
  });
});
