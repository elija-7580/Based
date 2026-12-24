// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { htmlPreviewDoc, htmlThemeAt } from "@based/editor";
import { useLayoutEffect, useRef } from "react";
import type { Artifact } from "./artifacts.js";

const withoutScripts = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "");

/** Zeigt das Dokument auch ohne sein Skript etwas? Sonst bleibt nur die Zeile zum Öffnen. */
export function hasStillView(source: string): boolean {
  const body = withoutScripts(source).replace(/<(style|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  return /<(svg|img|table)\b/i.test(body) || body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().length >= 24;
}

/**
 * Das Ergebnis als Bild in der Antwort. Es bleibt ein Standbild: Skripte aus einer Antwort laufen erst, wenn der Mensch
 * die Vorschau öffnet (leeres `sandbox`, kein Netz).
 */
export function ArtifactThumb({ item, onOpen }: { item: Artifact; onOpen: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const el = frame.current!;
    el.srcdoc = withoutScripts(htmlPreviewDoc(item.source, htmlThemeAt(el)));
  }, [item.source]);
  // Nur für die Maus; Tastatur und Screenreader nehmen die beschriftete Zeile darunter.
  return <div className="artifact-thumb" data-testid="artifact-thumb" aria-hidden="true" onClick={onOpen}>
    <iframe ref={frame} title="Still view" sandbox="" referrerPolicy="no-referrer" tabIndex={-1} />
  </div>;
}
