// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Schicht über den Textblöcken, solange „Write with a pen“ eingeschaltet ist. Der Stift schreibt Tinte, Finger
// und Maus arbeiten wie immer; ein Tipp mit dem Stift setzt die Schreibmarke. Ablauf: handwriting/penWriting.ts.
import type { InkPoint, WorkspaceStore } from "@based/core";
import { BasedButton, BasedSelectionPanel, useFocusBack } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { insertWritten, takesText } from "../handwriting/insertWritten.js";
import { inkBounds, PenWriting, type PenBatch, type PenState, type PenWritingHost } from "../handwriting/penWriting.js";
import { renderInkPicture } from "../handwriting/picture.js";
import { serverSays, UNREADABLE } from "../handwriting/reader.js";
import { inkOutline } from "../whiteboard/render.js";

const WIDTH = 2.4, TAP = 4, CLICK_MS = 600;
/** Halbe Breite des Hinweises (elements.css): mittig unter der Tinte, aber nie über die Textspalte hinaus. */
const HALF = "min(12rem, 50%)";
const NO_ROOM = "This device has no room left to keep it after you leave this page.";
/** Bedienbares behält den Stift; geschrieben wird nur in Text und darunter. */
const CONTROLS = "button, a, input, textarea, select, [data-handle], [data-embed], .bx2-menu, .bx2-mention, .bx2-eq, .based-selection-panel, .bx2-pen-note";
const TEXT = "[data-editable-id], .bx2-tail";

export interface PenLayerProps {
  host: PenWritingHost;
  store: WorkspaceStore;
  pageID: string;
  root: RefObject<HTMLDivElement | null>;
  keepOpen?: (() => () => void) | undefined;
  /** Darf die Seite gerade geändert werden? Gilt auch, wenn die Schicht deshalb gerade verschwindet. */
  editable: () => boolean;
  /** Kurz angetippt: wie ein Klick an dieser Stelle. */
  onTap: (target: string | undefined, x: number, y: number) => void;
}

const pathOf = (points: readonly InkPoint[], sim: boolean) => {
  const o = inkOutline(points, WIDTH, sim);
  return o.reduce((d, n, i) => d + (i ? (i % 2 ? " " : "L") : "M") + n.toFixed(1), "") + "Z";
};

const spot = (el: Element, root: Element) => {
  const a = el.getBoundingClientRect(), b = root.getBoundingClientRect();
  return { x: a.left - b.left, y: a.top - b.top };
};
/** Wiedergefundene Tinte: Sie geht mit ihrem Block mit und bleibt im Bild, auch wenn die Seite jetzt schmaler oder kürzer ist. */
function placed(batch: PenBatch, root: HTMLElement | null): PenBatch {
  const box = inkBounds(batch.strokes);
  if (!root || !box) return batch;
  const home = root.querySelector(batch.target === undefined ? ".bx2-tail" : `[data-editable-id="${CSS.escape(batch.target)}"]`);
  const now = home && spot(home, root), from = batch.origin;
  const dx = now && from ? now.x - from.x : 0, dy = now && from ? now.y - from.y : 0;
  const into = (lo: number, hi: number, size: number) => (size <= 0 ? 0 : Math.max(-lo, Math.min(0, size - hi)));
  const x = dx + into(box.x0 + dx, box.x1 + dx, root.clientWidth), y = dy + into(box.y0 + dy, box.y1 + dy, root.clientHeight);
  return { ...batch, ...(now ? { origin: now } : {}), strokes: batch.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p, x: p.x + x, y: p.y + y })) })) };
}

export function PenLayer({ host, store, pageID, root, keepOpen, editable, onTap }: PenLayerProps) {
  const live = useRef<SVGPathElement>(null);
  const now = useRef({ keepOpen, editable, onTap });
  now.current = { keepOpen, editable, onTap };
  const held = useRef<(() => void) | undefined>(undefined);
  const pen = useMemo(() => new PenWriting({ ...host, writable: () => now.current.editable() && host.writable?.() !== false && takesText(store, pageID) }, renderInkPicture, (target, text) => insertWritten(store, pageID, target, text), () => { held.current?.(); held.current = undefined; }, (batch) => placed(batch, root.current)), [host, store, pageID, root]);
  const state = useSyncExternalStore(pen.subscribe, pen.snapshot);
  const batches = useSyncExternalStore(pen.subscribe, () => pen.batches);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let stroke: { id: number; target: string | undefined; origin: PenBatch["origin"]; points: InkPoint[]; sim: boolean } | undefined, lifted = -Infinity;
    const point = (e: PointerEvent): InkPoint => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure || 0.5 };
    };
    const draw = () => live.current?.setAttribute("d", stroke ? pathOf(stroke.points, stroke.sim) : "");
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "pen" || e.button !== 0 || stroke) return;
      const t = e.target as Element, at = point(e), field = t.closest<HTMLElement>(TEXT);
      if (t.closest(CONTROLS) || (!field && !pen.near(at.x, at.y))) return;
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch { /* Stift schon wieder weg: dann kommt gleich pointerup */ }
      stroke = { id: e.pointerId, target: field?.dataset.editableId, origin: field ? spot(field, el) : undefined, points: [at], sim: e.pressure === 0 || e.pressure === 0.5 };
      held.current ??= now.current.keepOpen?.();
      pen.begin();
      draw();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== stroke?.id) return;
      e.stopPropagation();
      const seen = e.getCoalescedEvents?.() ?? [];
      stroke.points.push(...(seen.length ? seen : [e]).map(point));
      draw();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== stroke?.id) return;
      e.stopPropagation();
      const { points, target, origin, sim } = stroke, [first] = points;
      stroke = undefined;
      lifted = e.timeStamp;
      draw();
      const tap = !pen.pending && points.every((p) => Math.hypot(p.x - first!.x, p.y - first!.y) < TAP);
      if (e.type === "pointercancel" || tap) {
        pen.end();
        if (!pen.pending) { held.current?.(); held.current = undefined; }
        if (tap && e.type === "pointerup") now.current.onTap(target, e.clientX, e.clientY);
      } else pen.end({ points, width: WIDTH, sim }, target, origin);
    };
    // Nach dem Absetzen kommt noch ein Klick: der gehört zur Schrift, nicht zur Seite.
    const click = (e: MouseEvent) => {
      if (e.timeStamp - lifted > CLICK_MS || (e.target as Element).closest(CONTROLS)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    // iPad: Ohne das rollt der Stift die Seite. Finger rollen weiter.
    const touch = (e: TouchEvent) => {
      if (stroke && Array.from(e.changedTouches).some((t) => (t as Touch & { touchType?: string }).touchType === "stylus")) e.preventDefault();
    };
    // Esc hält das Lesen an, ohne dass jemand den Text verlässt. Ein offenes Menü geht vor.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || document.querySelector(".bx2-menu") || (pen.state.step !== "reading" && pen.state.step !== "checking")) return;
      e.preventDefault();
      e.stopPropagation();
      pen.halt();
    };
    const on = { capture: true } as const, active = { capture: true, passive: false } as const;
    el.addEventListener("pointerdown", down, on);
    el.addEventListener("pointermove", move, on);
    el.addEventListener("pointerup", up, on);
    el.addEventListener("pointercancel", up, on);
    el.addEventListener("click", click, on);
    el.addEventListener("keydown", key, on);
    el.addEventListener("touchstart", touch, active);
    el.addEventListener("touchmove", touch, active);
    return () => {
      el.removeEventListener("pointerdown", down, on);
      el.removeEventListener("pointermove", move, on);
      el.removeEventListener("pointerup", up, on);
      el.removeEventListener("pointercancel", up, on);
      el.removeEventListener("click", click, on);
      el.removeEventListener("keydown", key, on);
      el.removeEventListener("touchstart", touch, active);
      el.removeEventListener("touchmove", touch, active);
      // Die Seite geht mitten im Strich zu: Der Strich zählt noch.
      if (stroke && stroke.points.some((p) => Math.hypot(p.x - stroke!.points[0]!.x, p.y - stroke!.points[0]!.y) >= TAP)) pen.end({ points: stroke.points, width: WIDTH, sim: stroke.sim }, stroke.target, stroke.origin);
    };
  }, [pen, root]);
  // Nach den Zeigern, damit `leave` beim Abbauen den letzten Strich kennt.
  useEffect(() => { pen.enter(); return () => pen.leave(); }, [pen]);
  // Auch wiedergefundene Tinte hält die Seite offen, solange sie dasteht.
  useEffect(() => { if (batches.length) held.current ??= now.current.keepOpen?.(); }, [batches]);

  const box = batches[0] && inkBounds(batches[0].strokes);
  return (
    <div className="bx2-pen" contentEditable={false}>
      <svg className="bx2-pen-ink" aria-hidden="true" data-testid="pen-ink" data-strokes={batches.reduce((n, b) => n + b.strokes.length, 0)}>
        {batches.map((b, i) => <g key={b.id} data-reading={(i === 0 && state.step === "reading") || undefined}>{b.strokes.map((s, k) => <path key={k} d={pathOf(s.points, s.sim)} />)}</g>)}
        <path ref={live} />
      </svg>
      {box ? <div className="bx2-pen-column"><PenNote state={state} pen={pen} at={{ left: box.x0, center: (box.x0 + box.x1) / 2, top: box.y1 }} /></div> : null}
    </div>
  );
}

function ReadingNote({ model, left, top, onStop }: { model: string; left: number; top: number; onStop: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusBack(root);
  return (
    <div ref={root} className="bx2-pen-note" data-testid="pen-note" data-beside-text="" role="region" aria-label="Handwriting" aria-keyshortcuts="F6" style={{ left, top }}>
      <span role="status">{model} is reading…</span>
      <BasedButton label="Stop" keys="Escape" variant="ghost" onClick={onStop} />
    </div>
  );
}

function PenNote({ state: s, pen, at }: { state: PenState; pen: PenWriting; at: { left: number; center: number; top: number } }) {
  const panel = useRef<HTMLDivElement>(null);
  // Unten am Rand geschrieben: Frage und Ergebnis müssen trotzdem zu sehen sein.
  useEffect(() => { panel.current?.firstElementChild?.scrollIntoView({ block: "nearest" }); }, [s.step]);
  if (s.step === "idle" || s.step === "checking") return null;
  if (s.step === "reading") return <ReadingNote model={s.model} left={at.left} top={at.top} onStop={() => pen.halt()} />;
  const discard = <BasedButton label="Discard" variant="ghost" onClick={() => pen.discard()} />;
  const again = (variant: "secondary" | "ghost") => <BasedButton label="Try again" variant={variant} onClick={() => pen.again()} />;
  const view: { note: string; text?: { label: string; value: string }; actions: ReactNode } =
    s.step === "ask" ? {
      note: s.local ? `${s.model} reads what you write with the pen on this device.`
        : s.server ? `Each time you pause, Based sends a picture of what you wrote with the pen to your Based server. ${serverSays(s.model)}`
          : `Each time you pause, Based sends a picture of what you wrote with the pen to ${s.model}.`,
      actions: <><BasedButton label="Allow" variant="secondary" onClick={() => pen.allow()} />{discard}</>,
    } : s.step === "unclear" ? {
      note: s.text.includes(UNREADABLE) ? `Reads as · ${UNREADABLE} marks what ${s.model} could not read` : "Reads as", text: { label: "Recognized text", value: s.text },
      actions: <><BasedButton label="Use text" variant="secondary" onClick={() => pen.accept()} />{again("ghost")}{discard}</>,
    } : { note: s.message, actions: <>{again("secondary")}{discard}</> };
  return (
    <div ref={panel}>
      <BasedSelectionPanel label="Handwriting" takesFocus={false} step={s.step} at={{ left: `clamp(${HALF}, ${at.center}px, 100% - ${HALF})`, top: `calc(${at.top}px + var(--space-3))` }} testID="pen-panel" {...view} note={pen.unkept ? `${view.note} ${NO_ROOM}` : view.note} />
    </div>
  );
}
