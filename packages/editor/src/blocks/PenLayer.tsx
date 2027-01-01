// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Schicht über den Textblöcken, solange „Write with a pen“ eingeschaltet ist. Der Stift schreibt Tinte, Finger
// und Maus arbeiten wie immer; ein Tipp mit dem Stift setzt die Schreibmarke. Ablauf: handwriting/penWriting.ts.
import type { InkPoint, WorkspaceStore } from "@based/core";
import { BasedButton, BasedSelectionPanel } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { insertWritten } from "../handwriting/insertWritten.js";
import { inkBounds, PenWriting, type PenState, type PenWritingHost } from "../handwriting/penWriting.js";
import { renderInkPicture } from "../handwriting/picture.js";
import { inkOutline } from "../whiteboard/render.js";

const WIDTH = 2.4, TAP = 4, CLICK_MS = 600;
/** Halbe Breite des Hinweises (elements.css): mittig unter der Tinte, aber nie über die Textspalte hinaus. */
const HALF = "min(12rem, 50%)";
/** Bedienbares behält den Stift; geschrieben wird nur in Text und darunter. */
const CONTROLS = "button, a, input, textarea, select, [data-handle], [data-embed], .bx2-menu, .bx2-mention, .bx2-eq, .based-selection-panel";
const TEXT = "[data-editable-id], .bx2-tail";

export interface PenLayerProps {
  host: PenWritingHost;
  store: WorkspaceStore;
  pageID: string;
  root: RefObject<HTMLDivElement | null>;
  keepOpen?: (() => () => void) | undefined;
  /** Kurz angetippt: wie ein Klick an dieser Stelle. */
  onTap: (target: string | undefined, x: number, y: number) => void;
}

const pathOf = (points: readonly InkPoint[], sim: boolean) => {
  const o = inkOutline(points, WIDTH, sim);
  return o.reduce((d, n, i) => d + (i ? (i % 2 ? " " : "L") : "M") + n.toFixed(1), "") + "Z";
};

export function PenLayer({ host, store, pageID, root, keepOpen, onTap }: PenLayerProps) {
  const live = useRef<SVGPathElement>(null);
  const now = useRef({ keepOpen, onTap });
  now.current = { keepOpen, onTap };
  const held = useRef<(() => void) | undefined>(undefined);
  const pen = useMemo(() => new PenWriting(host, renderInkPicture, (target, text) => insertWritten(store, pageID, target, text), () => { held.current?.(); held.current = undefined; }), [host, store, pageID]);
  const state = useSyncExternalStore(pen.subscribe, pen.snapshot);
  const batches = useSyncExternalStore(pen.subscribe, () => pen.batches);
  useEffect(() => { pen.enter(); return () => pen.leave(); }, [pen]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let stroke: { id: number; target: string | undefined; points: InkPoint[]; sim: boolean } | undefined, lifted = -Infinity;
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
      stroke = { id: e.pointerId, target: field?.dataset.editableId, points: [at], sim: e.pressure === 0 || e.pressure === 0.5 };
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
      const { points, target, sim } = stroke, [first] = points;
      stroke = undefined;
      lifted = e.timeStamp;
      draw();
      const tap = !pen.pending && points.every((p) => Math.hypot(p.x - first!.x, p.y - first!.y) < TAP);
      if (e.type === "pointercancel" || tap) {
        pen.end();
        if (!pen.pending) { held.current?.(); held.current = undefined; }
        if (tap && e.type === "pointerup") now.current.onTap(target, e.clientX, e.clientY);
      } else pen.end({ points, width: WIDTH, sim }, target);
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
    const on = { capture: true } as const, active = { capture: true, passive: false } as const;
    el.addEventListener("pointerdown", down, on);
    el.addEventListener("pointermove", move, on);
    el.addEventListener("pointerup", up, on);
    el.addEventListener("pointercancel", up, on);
    el.addEventListener("click", click, on);
    el.addEventListener("touchstart", touch, active);
    el.addEventListener("touchmove", touch, active);
    return () => {
      el.removeEventListener("pointerdown", down, on);
      el.removeEventListener("pointermove", move, on);
      el.removeEventListener("pointerup", up, on);
      el.removeEventListener("pointercancel", up, on);
      el.removeEventListener("click", click, on);
      el.removeEventListener("touchstart", touch, active);
      el.removeEventListener("touchmove", touch, active);
    };
  }, [pen, root]);

  const box = batches[0] && inkBounds(batches[0].strokes);
  return (
    <div className="bx2-pen" contentEditable={false}>
      <svg className="bx2-pen-ink" aria-hidden="true" data-testid="pen-ink" data-strokes={batches.reduce((n, b) => n + b.strokes.length, 0)}>
        {batches.map((b, i) => <g key={i} data-reading={(i === 0 && state.step === "reading") || undefined}>{b.strokes.map((s, k) => <path key={k} d={pathOf(s.points, s.sim)} />)}</g>)}
        <path ref={live} />
      </svg>
      {box ? <div className="bx2-pen-column"><PenNote state={state} pen={pen} at={{ left: box.x0, center: (box.x0 + box.x1) / 2, top: box.y1 }} /></div> : null}
    </div>
  );
}

function PenNote({ state: s, pen, at }: { state: PenState; pen: PenWriting; at: { left: number; center: number; top: number } }) {
  const panel = useRef<HTMLDivElement>(null);
  // Unten am Rand geschrieben: Frage und Ergebnis müssen trotzdem zu sehen sein.
  useEffect(() => { panel.current?.firstElementChild?.scrollIntoView({ block: "nearest" }); }, [s.step]);
  if (s.step === "idle" || s.step === "checking") return null;
  if (s.step === "reading") return <p className="bx2-pen-note" role="status" data-testid="pen-note" style={{ left: at.left, top: at.top }}>{s.model} is reading…</p>;
  const discard = <BasedButton label="Discard" variant="ghost" onClick={() => pen.discard()} />;
  const again = (variant: "secondary" | "ghost") => <BasedButton label="Try again" variant={variant} onClick={() => pen.again()} />;
  const view: { note: string; text?: { label: string; value: string }; actions: ReactNode } =
    s.step === "ask" ? {
      note: s.local ? `${s.model} reads what you write with the pen on this device.` : `Each time you pause, Based sends a picture of what you wrote with the pen to ${s.model}.`,
      actions: <><BasedButton label="Allow" variant="secondary" onClick={() => pen.allow()} />{discard}</>,
    } : s.step === "unclear" ? {
      note: `Reads as · [?] marks what ${s.model} could not read`, text: { label: "Recognized text", value: s.text },
      actions: <><BasedButton label="Use text" variant="secondary" onClick={() => pen.accept()} />{again("ghost")}{discard}</>,
    } : { note: s.message, actions: <>{again("secondary")}{discard}</> };
  return (
    <div ref={panel}>
      <BasedSelectionPanel label="Handwriting" step={s.step} at={{ left: `clamp(${HALF}, ${at.center}px, 100% - ${HALF})`, top: `calc(${at.top}px + var(--space-3))` }} onClose={() => pen.discard()} testID="pen-panel" {...view} />
    </div>
  );
}
