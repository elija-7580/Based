// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// pdf.js einmal laden (eigener Chunk, mit seinem Worker) – für die PDF-Anzeige (PdfView.tsx) und für das Lesen von
// PDF-Text durch Chat und Agenten (aiTools.ts).
export type Pdfjs = typeof import("pdfjs-dist");

let lib: Promise<Pdfjs> | undefined;
export function pdfjs(): Promise<Pdfjs> {
  lib ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
    return m;
  });
  // Ein gescheitertes Laden (offline) nicht für die Sitzung festhalten.
  lib.catch(() => { lib = undefined; });
  return lib;
}
