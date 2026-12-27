// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Archiv und ZIP in Stücken: Byte für Byte wie am Stück, und genau der Stand vom Anfang, auch wenn daneben weiter
// geschrieben wird.
import { describe, expect, it } from "vitest";
import { archiveAssetRefSteps, archivePackageSteps, createPage, runAtOnce, writeArchivePackage, writeZip, WorkspaceStore, type WireRecord } from "../src/index.js";
import { storedZipSteps } from "../src/interop/zip.js";

const when = new Date("2026-11-12T05:06:07Z");
const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

describe("storedZipSteps", () => {
  it("dasselbe wie writeZip ohne Kompression: leer, Umlaute, mehrere Teile, große Dateien", () => {
    const files = [
      { path: "records.jsonl", data: [bytes(10, 1), new Uint8Array(0), bytes(700_000, 2), bytes(3, 3)] },
      { path: "assets/ä/Übersicht 😀.png", data: [bytes(1_300_000, 4)] },
      { path: "assets/leer.txt", data: [] },
    ];
    for (const date of [when, new Date(0), new Date("2200-01-01T00:00:00Z")]) {
      const whole = writeZip(files.map((f) => ({ path: f.path, data: new Uint8Array(Buffer.concat(f.data)), compress: false })), date);
      expect(Buffer.compare(runAtOnce(storedZipSteps(files, date)), whole)).toBe(0);
    }
    expect(Buffer.compare(runAtOnce(storedZipSteps([], when)), writeZip([], when))).toBe(0);
  });
});

it("das Archiv zeigt den Stand vom Anfang, auch wenn zwischen den Stücken geschrieben wird", () => {
  const s = new WorkspaceStore({ node: "n" });
  const ids = Array.from({ length: 600 }, (_, i) => createPage(s, { title: `Seite ${i} „ü“ 😀` }));
  const asset = { id: "a".repeat(64), name: "cat.png" };
  s.transact("img", (tx) => tx.put({ kind: "block", data: { id: "img1", type: "image", parent: "b:" + ids[0], sk: "a", createdAt: 0, updatedAt: 0, props: { asset } } } as WireRecord));
  const read = () => bytes(5000, 9);
  const want = writeArchivePackage(s, read, when);
  expect(want).toMatchObject({ assets: 1, missing: [] });

  const records = s.exportRecords(), refs = runAtOnce(archiveAssetRefSteps(records));
  const work = archivePackageSteps(records, s.workspace.name, refs, read, when);
  let steps = 0;
  for (;;) {
    const r = work.next();
    if (r.done) { expect(Buffer.compare(r.value.zip, want.zip)).toBe(0); break; }
    const id = ids[steps++ % ids.length]!;
    s.transact("t", (tx) => { if (steps % 3) tx.update(id, (b) => { b.text = "geändert " + steps; b.props = { ...b.props, icon: "🙂" }; }); else tx.remove(`block:${id}`); });
  }
  expect(steps).toBeGreaterThan(5);
});
