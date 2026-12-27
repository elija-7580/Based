// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Vorschau eines Artefakts in der iPhone-App (26.12.2026). Fremder Code läuft dort nie im Fenster von Based: Dessen
// Regeln sperren jeden Rahmen und jedes Skript im Text (BasedApp.swift, BundleHost.swift), ein `srcdoc` blieb deshalb leer.
// Hier steht nur der Platz. Die Seite läuft in einer eigenen, abgeschotteten Ansicht von iOS, die genau darüber liegt
// (Screens/ArtifactFrame.swift): ohne Netz, ohne Speicher, ohne Zugang zu Based. Was sie meldet, kommt als Text zurück.
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useNativePart } from "./nativeScreens.js";

export interface ShownPage { id: string; html: string; /** Was die Seite an `parent` schickt. */ take: (said: unknown) => void }
export interface FramePlace { x: number; y: number; width: number; height: number }

const read = (el: HTMLElement): FramePlace => {
  const at = el.getBoundingClientRect(), round = (n: number) => Math.round(n * 2) / 2;
  return { x: round(at.x), y: round(at.y), width: round(at.width), height: round(at.height) };
};

export function ArtifactFrame({ ref, page, look, shown, onReady, onStopped }: { ref: Ref<HTMLDivElement>; page: ShownPage | undefined; /** Farben und Schrift, seit sich die Darstellung unter der Seite änderte. */ look?: string | undefined; /** Unsichtbar läuft sie weiter: Vielleicht zeichnet sie noch etwas. */ shown: boolean; onReady: () => void; onStopped: () => void }) {
  const own = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<FramePlace>();
  useImperativeHandle(ref, () => own.current!, []);
  useEffect(() => {
    const el = own.current!;
    let frame = 0;
    const measure = () => { frame = 0; const next = read(el); setPlace((now) => (now && JSON.stringify(now) === JSON.stringify(next) ? now : next)); };
    const soon = () => { frame ||= requestAnimationFrame(measure); };
    // Größe von Platz und Umgebung, Rollen, und einmal nach dem Hereingleiten der Fläche, das niemand meldet.
    const sizes = new ResizeObserver(soon);
    for (let n: Element | null = el, i = 0; n && i < 4; n = n.parentElement, i++) sizes.observe(n);
    document.addEventListener("scroll", soon, { capture: true, passive: true });
    document.addEventListener("transitionend", soon, true);
    document.addEventListener("animationend", soon, true);
    window.addEventListener("resize", soon);
    const later = [120, 500].map((ms) => setTimeout(soon, ms));
    soon();
    return () => {
      sizes.disconnect(); cancelAnimationFrame(frame); later.forEach(clearTimeout);
      document.removeEventListener("scroll", soon, true);
      document.removeEventListener("transitionend", soon, true); document.removeEventListener("animationend", soon, true);
      window.removeEventListener("resize", soon);
    };
  }, []);
  // Jede Antwort nennt ihr Laden: Was von der vorigen Seite noch unterwegs ist, zählt nicht.
  const mine = (id: string) => page?.id === id;
  useNativePart("frame", page && place && place.width > 0 && place.height > 0 ? { id: page.id, shown, ...place, ...(look ? { look } : {}) } : undefined, {
    document: (id: string) => (mine(id) ? page!.html : null),
    ready: (id: string) => { if (mine(id)) onReady(); },
    stopped: (id: string) => { if (mine(id)) onStopped(); },
    said: (id: string, text: string) => {
      if (!mine(id)) return;
      let said: unknown;
      try { said = JSON.parse(text); } catch { return; }
      page!.take(said);
    },
  }, onStopped);
  return <div ref={own} className="artifact-place" data-testid="artifact-place" />;
}
