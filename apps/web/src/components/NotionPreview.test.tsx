// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// #898: Vorschau vor dem Schreiben, und Berichtszeilen mit Zielen in Based.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NotionPreview as Preview, ResolvedPlace } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { mountView } from "../test/dom.js";
import { ImportReportLines } from "./ImportReportLines.js";
import { NotionPreview } from "./NotionPreview.js";

let view: ReturnType<typeof mountView> | undefined;
const settle = () => new Promise((r) => setTimeout(r, 20));
beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { view?.close(); view = undefined; vi.unstubAllGlobals(); });
const text = () => document.body.textContent ?? "";

const base: Preview = { source: "export", roots: ["Home", "Other tree"], rootCount: 7, pages: 1200, rows: 1, databases: 2, atLeast: false, limits: ["Button actions ignored: Tasks / Go"] };

it("nennt Quelle, Umfang, Ziel und Abweichungen; beide Antworten kommen an", () => {
  const answers: boolean[] = [];
  view = mountView(<NotionPreview preview={base} source="Export.zip" onAnswer={(ok) => answers.push(ok)} />);
  for (const part of ["Export.zip", "1,200 pages, 1 row, 2 databases", "Home, Other tree and 5 more", "Private", "Button actions ignored", "Nothing has been imported yet"]) expect(text()).toContain(part);
  expect(text()).not.toContain("At least");
  view.press("Cancel"); view.press("Start import");
  expect(answers).toEqual([false, true]);
});

it("unsichere Zahlen stehen als Mindestangabe da", () => {
  view = mountView(<NotionPreview preview={{ ...base, source: "links", atLeast: true, subpages: true, limits: [] }} source="1 link" onAnswer={() => undefined} />);
  expect(text()).toContain("At least 1,200 pages");
  expect(text()).toContain("only found while importing");
});

it("Bericht: Ziele öffnen, fehlende mit Grund, und ohne Antwort des Stores bleibt der Text", async () => {
  const opened: string[] = [], places: ResolvedPlace[][] = [[{ kind: "view", title: "Board", open: "db1" }, { kind: "page", title: "Old", missing: "in the trash" }], []];
  const lines = [{ text: "A view differs.", places: [{ kind: "view" as const, id: "v", title: "Board" }] }, { text: "Just a note.", places: [] }];
  const client = { importPlaces: vi.fn(async () => places) };
  view = mountView(<ImportReportLines client={client as unknown as StoreClient} title="Notes" lines={lines} onOpen={(id) => opened.push(id)} />);
  await settle();
  const link = document.querySelector<HTMLAnchorElement>("a")!;
  expect(link.textContent).toBe("Board");
  expect(link.getAttribute("href")).toBe("#page-db1");
  link.click();
  expect(opened).toEqual(["db1"]);
  expect(text()).toContain("Old: in the trash");
  expect(text()).toContain("Just a note.");
  view.close();
  view = mountView(<ImportReportLines client={{ importPlaces: async () => { throw new Error("busy"); } } as unknown as StoreClient} title="Notes" lines={lines} onOpen={() => undefined} />);
  await settle();
  expect(text()).toContain("A view differs.");
  expect(document.querySelector("a")).toBeNull();
});

it("von Notion gekürzt: Was fehlt, wird nicht gelesen; beim Export zählt, was darin liegt", () => {
  for (const [source, says] of [["everything", "only imported if they’re inside a page that was found"], ["export", "only imported if they’re in your export"]] as const) {
    view = mountView(<NotionPreview preview={{ ...base, source, atLeast: true, capped: true }} source="Notion" onAnswer={() => undefined} />);
    expect(text()).toContain("At least");
    expect(text()).toContain(says);
    expect(text()).not.toContain("only found while importing");
    view.close();
  }
  view = undefined;
});

it("sagt, dass Dateien noch nicht geprüft sind, aber nur, wenn sie mitkommen", () => {
  view = mountView(<NotionPreview preview={{ ...base, files: true }} source="Export.zip" onAnswer={() => undefined} />);
  expect(text()).toContain("Files haven’t been checked yet");
  view.close();
  view = mountView(<NotionPreview preview={{ ...base, files: false }} source="Export.zip" onAnswer={() => undefined} />);
  expect(text()).not.toContain("Files");
});
