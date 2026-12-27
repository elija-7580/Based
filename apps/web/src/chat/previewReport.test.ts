// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { parseReport, previewProblem, withReport, type PreviewReport, type PreviewState } from "./previewReport.js";

const after = (...said: PreviewReport[]) => said.reduce<PreviewState>(withReport, {});

describe("Meldungen einer Vorschau", () => {
  it("nimmt nur an, was sie kennt, und von fremdem Text nur einen Rechnernamen", () => {
    expect(parseReport({ basedPreview: { kind: "blocked", missing: "code", host: "cdn.example" } })).toEqual({ kind: "blocked", missing: "code", host: "cdn.example" });
    expect(parseReport({ basedPreview: { kind: "blocked", missing: "code", host: "Call 555 now!" } })).toEqual({ kind: "blocked", missing: "code" });
    for (const wrong of [undefined, null, "based:artifact-error", {}, { basedPreview: "x" }, { basedPreview: { kind: "blocked", missing: "money" } }]) expect(parseReport(wrong)).toBeUndefined();
  });
  it("nennt den Grund, nicht seine Folge: gesperrter Code vor dem Fehler, den er auslöst", () => {
    const state = after({ kind: "blocked", missing: "pictures", host: "a.example" }, { kind: "error" }, { kind: "blocked", missing: "code", host: "cdn.example" }, { kind: "blank", on: true });
    expect(previewProblem(state)).toMatchObject({ whole: true, text: "It loads code from cdn.example. Previews don’t connect to the internet." });
  });
  it("steht nur statt der Vorschau, solange nichts zu sehen ist", () => {
    expect(previewProblem(after({ kind: "blank", on: true }))?.whole).toBe(true);
    expect(previewProblem(after({ kind: "blank", on: true }, { kind: "blank", on: false }))).toBeUndefined();
    expect(previewProblem(after({ kind: "error" }))?.whole).toBe(false);
  });
});
