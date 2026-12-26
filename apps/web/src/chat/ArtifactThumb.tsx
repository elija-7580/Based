// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { htmlPreviewDoc, htmlThemeAt } from "@based/editor";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Artifact } from "./artifacts.js";
import { stillOf, subscribeStills } from "./stills.js";

const SCRIPT = /<script\b/i;
/** Ohne Skripte und ohne Weiterleitung: Das Bild erscheint von selbst, es darf nichts laden. */
const inert = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "").replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi, "");

/**
 * Lässt sich das Dokument zeigen, ohne es auszuführen? Zeichnet ein Skript daran mit, fehlte ohne es die Hälfte
 * (Überschrift, Grafik); dann bleibt es bei der Zeile zum Öffnen, bis es ein Standbild gibt (stills.ts).
 */
export function hasStillView(source: string): boolean {
  if (SCRIPT.test(source)) return false;
  const body = source.replace(/<(style|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  return /<(svg|img|table)\b/i.test(body) || body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().length >= 24;
}

/** Breite, in der ein Dokument ohne Maß gezeichnet wird, bevor es auf die Spalte schrumpft. */
const WIDTH = 720;

/**
 * Das Ergebnis als Bild in der Antwort: verkleinert statt abgeschnitten, ohne eigene Bildlaufleiste. Es bleibt ein
 * Standbild: Skripte aus einer Antwort laufen erst, wenn der Mensch die Vorschau öffnet (leeres `sandbox`, kein Netz).
 * Danach zeigt es, was dort zu sehen war.
 */
export function ArtifactThumb({ item, onOpen }: { item: Artifact; onOpen: () => void }) {
  const still = useSyncExternalStore(subscribeStills, () => stillOf(item.source));
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number }>();
  const visible = !!still || hasStillView(item.source);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom({ width: el.clientWidth, height: parseFloat(getComputedStyle(el).maxHeight) || el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  useLayoutEffect(() => {
    const el = frame.current;
    if (el) el.srcdoc = inert(htmlPreviewDoc(still?.html ?? item.source, htmlThemeAt(el)));
  }, [item.source, still, visible]);
  if (!visible) return null;
  const width = still?.width ?? Math.max(WIDTH, room?.width ?? 0);
  const scale = room?.width ? Math.min(1, room.width / width, still ? room.height / still.height : 1) : 1;
  const height = still?.height ?? (room ? room.height / scale : 0);
  // Nur für die Maus; Tastatur und Screenreader nehmen die beschriftete Zeile darunter.
  return <div ref={box} className="artifact-thumb" data-testid="artifact-thumb" data-still={still ? "" : undefined} aria-hidden="true" onClick={onOpen}
    style={{ height: room ? height * scale : undefined }}>
    <iframe ref={frame} title="Still view" sandbox="" referrerPolicy="no-referrer" tabIndex={-1} scrolling="no"
      style={{ width, height, transform: `translateX(-50%) scale(${scale})` }} />
  </div>;
}
