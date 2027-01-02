// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was von einem PDF als Text ankommt (Issue #1026). Gelesen wird die fertige Datei und nicht das, was die Kamera erkannt
// hat: Erst daran zeigt sich, ob ein Agent später auf jeder Seite etwas findet. Das Sichern hängt nie davon ab.
import { useEffect, useState } from "react";

/** Dieselben Grenzen wie beim Anhängen eines Dokuments (components/DocumentDraft.tsx). */
const MAX_PAGES = 80;
const MAX_MB = 12;

export type ScanCheck =
  | { state: "reading" }
  /** `empty`: Seiten ohne Text, gezählt ab 1. */
  | { state: "read"; pages: readonly string[]; empty: readonly number[] }
  | { state: "unread"; reason: string };

export const isPdf = (file: { name: string; type?: string }): boolean => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** Ob sich der Text an einen Agenten geben lässt. */
export const hasText = (check: ScanCheck | undefined): check is Extract<ScanCheck, { state: "read" }> =>
  check?.state === "read" && check.empty.length < check.pages.length;

export async function checkScan(file: File): Promise<ScanCheck> {
  if (file.size > MAX_MB * 1024 * 1024) return { state: "unread", reason: `Text not checked. The PDF is over ${MAX_MB} MB.` };
  try {
    const { pdfText } = await import("../drive/aiTools.js");
    const { pages, pageCount } = await pdfText(await file.arrayBuffer(), 1, MAX_PAGES);
    if (pageCount > pages.length) return { state: "unread", reason: `Text not checked. The PDF has more than ${MAX_PAGES} pages.` };
    return { state: "read", pages, empty: pages.flatMap((text, i) => (text.trim() ? [] : [i + 1])) };
  } catch {
    return { state: "unread", reason: "Text not checked. Based can’t read this PDF." };
  }
}

const list = (pages: readonly number[]) => (pages.length === 1 ? "page " + pages[0] : "pages " + pages.slice(0, -1).join(", ") + " and " + pages.at(-1));

/** Ein Satz dazu. Er sagt nur, wo Text steht, nicht dass alles richtig erkannt ist. */
export function checkLine(check: ScanCheck): { label: string; tone: "quiet" | "danger" } {
  if (check.state === "reading") return { label: "Checking the text…", tone: "quiet" };
  if (check.state === "unread") return { label: check.reason, tone: "danger" };
  const { pages, empty } = check;
  if (!hasText(check)) return { label: "No text found. You can still save the PDF.", tone: "danger" };
  if (empty.length) return { label: `No text found on ${list(empty)} of ${pages.length}.`, tone: "danger" };
  return { label: pages.length === 1 ? "Text found on 1 page" : `Text found on all ${pages.length} pages`, tone: "quiet" };
}

/** `key`: Marke der Datei. Ein neuer Name ist dieselbe Datei und wird nicht noch einmal gelesen. */
export function useScanCheck(file: File | undefined, key: string | undefined): ScanCheck | undefined {
  const wanted = file && isPdf(file) ? key ?? file.name : undefined;
  const [found, setFound] = useState<{ key: string; check: ScanCheck }>();
  useEffect(() => {
    if (!wanted || !file) return;
    let live = true;
    void checkScan(file).then((check) => { if (live) setFound({ key: wanted, check }); });
    // Was danach noch kommt, gehört zu einer anderen Notiz.
    return () => { live = false; };
    // Ohne `file`: Die Datei wechselt schon mit ihrem Namen, `wanted` erst mit dem Inhalt.
  }, [wanted]);
  if (!wanted) return undefined;
  return found?.key === wanted ? found.check : { state: "reading" };
}
