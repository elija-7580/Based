// Virtualisierte Liste mit fester Zeilenhöhe: rendert nur die sichtbaren Zeilen (plus Vorrat), egal wie lang die
// Liste ist. Der Inhalt jeder Zeile kommt von `renderRow`; Schlüssel über `rowKey`, damit Zeilen beim Scrollen
// ihren DOM-Knoten behalten. Rendert bei jedem Scroll nur, wenn sich das Fenster ändert.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { afterPaint } from "./afterPaint.js";
import { sameRange, scrollToReveal, windowRange, type WindowRange } from "./virtual.js";

export interface VirtualListProps {
  count: number;
  rowHeight: number;
  rowKey: (index: number) => string;
  renderRow: (index: number, style: CSSProperties) => ReactNode;
  overscan?: number;
  /** So viel vom oberen Rand der ersten Zeile fällt weg (px): eine niedrige Überschrift lässt sonst eine Lücke. */
  trimTop?: number;
  className?: string;
  /** Zeile, die sichtbar sein soll (z. B. die aktive Seite). */
  revealIndex?: number;
  "aria-label"?: string;
  role?: string;
  /** Für Tests und Messungen: aktuelle Fenstergröße. */
  onRangeChange?: (r: WindowRange) => void;
}

export function VirtualList({ count, rowHeight, rowKey, renderRow, overscan = 8, trimTop = 0, className, revealIndex, onRangeChange, ...aria }: VirtualListProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Das erste Bild zeigt nur, was ins Fenster passt; der Vorrat ober- und unterhalb kommt gleich danach.
  const [range, setRange] = useState<WindowRange>(() => windowRange(count, rowHeight, 0, typeof window === "undefined" ? 800 : window.innerHeight || 800, 0));
  const rangeRef = useRef(range);
  const painted = useRef(false);

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = windowRange(count, rowHeight, el.scrollTop + trimTop, el.clientHeight || 800, painted.current ? overscan : 0);
    // Vor dem ersten Bild nichts wegnehmen, das schon steht.
    if (!painted.current && next.start >= rangeRef.current.start && next.end <= rangeRef.current.end) return;
    if (!sameRange(next, rangeRef.current)) {
      rangeRef.current = next;
      setRange(next);
    }
  }, [count, rowHeight, overscan, trimTop]);

  useLayoutEffect(update, [update]);
  const latest = useRef(update);
  useLayoutEffect(() => { latest.current = update; });
  useEffect(() => afterPaint(() => { painted.current = true; latest.current(); }), []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [update]);
  useEffect(() => onRangeChange?.(range), [range, onRangeChange]);
  useEffect(() => {
    const el = ref.current;
    if (!el || revealIndex === undefined || revealIndex < 0) return;
    const top = Math.max(0, scrollToReveal(revealIndex, rowHeight, el.scrollTop + trimTop, el.clientHeight) - trimTop);
    if (top !== el.scrollTop) el.scrollTop = top;
  }, [revealIndex, rowHeight, trimTop]);

  const rows: ReactNode[] = [];
  for (let i = range.start; i < Math.min(range.end, count); i++) {
    rows.push(<div key={rowKey(i)} style={{ position: "absolute", top: 0, left: 0, right: 0, height: rowHeight, transform: `translateY(${i * rowHeight - trimTop}px)` }}>{renderRow(i, { height: rowHeight })}</div>);
  }
  return (
    <div ref={ref} className={className} style={{ overflowY: "auto", overscrollBehavior: "contain", position: "relative", contain: "strict" }} {...aria}>
      <div style={{ height: Math.max(0, count * rowHeight - trimTop), position: "relative" }}>{rows}</div>
    </div>
  );
}
