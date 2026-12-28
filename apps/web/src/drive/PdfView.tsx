// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive, PDF-Anzeige (Elija 11.12.2026): alle Seiten untereinander, oben eine Leiste mit Seitenzahl und Zoom.
// pdf.js (Apache-2.0) wird erst geladen, wenn das erste PDF aufgeht (wie packages/editor/src/whiteboard/pdf.ts).
// Jede Seite hält von Anfang an ihren Platz frei (Maße aus dem Dokument), gerechnet werden nur Seiten nahe am
// sichtbaren Bereich, eine nach der anderen, in der Auflösung des Geräts; weit entfernte geben ihr Bild wieder ab.
// Über dem Bild liegt die Textebene von pdf.js – Text lässt sich markieren und kopieren. Gerechnet wird in ./pdfModel.ts.
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../icons.js";
import { clampZoom, currentPage, fitWidthScale, keepPosition, outputScale, renderOrder, zoomIn, zoomLabel, zoomOut, type PageBox } from "./pdfModel.js";
import { pdfjs, type Pdfjs } from "./pdfjs.js";
import "./pdf.css";

type PdfDoc = Awaited<ReturnType<Pdfjs["getDocument"]>["promise"]>;
type RenderTask = ReturnType<Awaited<ReturnType<PdfDoc["getPage"]>>["render"]>;
type TextLayer = InstanceType<Pdfjs["TextLayer"]>;


interface PageSize { width: number; height: number }
type Status = { kind: "loading" } | { kind: "ready"; doc: PdfDoc; sizes: PageSize[] } | { kind: "error"; message: string };

const ERROR = "This PDF couldn't be displayed.";
const ERROR_PASSWORD = "This PDF is password-protected and can't be shown here.";

/** Was eine Seite gerade zeigt: Bild und Textebene zum Zoom `zoom`. */
interface Painted { zoom: number; canvas: HTMLCanvasElement; text?: HTMLDivElement; layer?: TextLayer }

const sheetOf = (scroller: HTMLElement, n: number) => scroller.querySelector<HTMLElement>(`[data-page="${n}"]`);

function boxesOf(scroller: HTMLElement): PageBox[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-page]")].map((el) => ({ top: el.offsetTop, height: el.offsetHeight }));
}

/** Breite für die Seiten: der Rollbereich ohne seinen Innenabstand. */
function availableWidth(scroller: HTMLElement): number {
  const cs = getComputedStyle(scroller);
  return scroller.clientWidth - (Number.parseFloat(cs.paddingLeft) || 0) - (Number.parseFloat(cs.paddingRight) || 0);
}

export function PdfView({ bytes, name, startPage }: { bytes: ArrayBuffer; name: string; /** Bei dieser Seite aufgehen (Treffer der Suche im Inhalt). */ startPage?: number | undefined }) {
  const start = useRef(startPage && startPage > 1 ? startPage : undefined);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [zoom, setZoom] = useState(1);
  /** „Fit width“ gilt, bis jemand selbst zoomt; dann folgt die Größe dem Fenster nicht mehr. */
  const [fit, setFit] = useState(true);
  const [page, setPage] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  /** Lage der Seiten vor einem Zoomwechsel (um die Stelle zu halten) und nach dem letzten Layout. */
  const boxes = useRef<PageBox[]>([]);
  const keep = useRef<{ boxes: PageBox[]; top: number } | undefined>(undefined);

  // MARK: Laden

  useEffect(() => {
    let dead = false;
    let doc: PdfDoc | undefined;
    setStatus({ kind: "loading" });
    setFit(true);
    setPage(1);
    void (async () => {
      try {
        const { getDocument } = await pdfjs();
        // Kopie: pdf.js übergibt den Puffer an seinen Worker, das Original wäre danach leer.
        doc = await getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
        if (dead) return void doc.destroy();
        const sizes: PageSize[] = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const v = (await doc.getPage(i)).getViewport({ scale: 1 });
          if (dead) return;
          sizes.push({ width: v.width, height: v.height });
        }
        if (sizes.length === 0) throw new Error("empty");
        setStatus({ kind: "ready", doc, sizes });
      } catch (e) {
        if (dead) return;
        setStatus({ kind: "error", message: (e as { name?: string } | undefined)?.name === "PasswordException" ? ERROR_PASSWORD : ERROR });
      }
    })();
    return () => {
      dead = true;
      void doc?.destroy();
    };
  }, [bytes]);

  const doc = status.kind === "ready" ? status.doc : undefined;
  const sizes = status.kind === "ready" ? status.sizes : undefined;

  // MARK: Zoom

  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  const refit = useCallback(() => {
    const el = scroller.current;
    if (!el || !sizes) return;
    const z = fitWidthScale(availableWidth(el), Math.max(...sizes.map((s) => s.width)));
    if (Math.abs(zoomNow.current - z) < 0.005) return;
    keep.current = { boxes: boxes.current, top: el.scrollTop };
    setZoom(z);
  }, [sizes]);

  // Erste Größe und jede Änderung der Breite, solange „Fit width“ gilt.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !sizes || !fit) return;
    refit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => refit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [sizes, fit, refit]);

  const zoomTo = (z: number) => {
    const el = scroller.current;
    if (el) keep.current = { boxes: boxes.current, top: el.scrollTop };
    setFit(false);
    setZoom(clampZoom(z));
  };
  const fitWidth = () => {
    // Stand schon „Fit width“, ändert sich nichts; sonst rechnet der Effekt oben neu.
    if (fit) refit();
    else setFit(true);
  };

  // MARK: Seiten rechnen (außerhalb von React: Canvas und Textebene hängen direkt an den Blättern)

  /** Seiten, die sich nicht zeichnen ließen: mit Hinweis und „Try again“ statt einer leeren Fläche (E9-023). */
  const [broken, setBroken] = useState<ReadonlySet<number>>(new Set());
  const mark = useCallback((n: number, on: boolean) => setBroken((all) => {
    if (all.has(n) === on) return all;
    const next = new Set(all);
    if (on) next.add(n); else next.delete(n);
    return next;
  }), []);

  const painted = useRef(new Map<number, Painted>());
  const wanted = useRef(new Set<number>());
  const work = useRef<{ zoom: number; doc?: PdfDoc; running: boolean; task?: RenderTask; gen: number }>({ zoom: 1, running: false, gen: 0 });

  const release = useCallback((n: number) => {
    const p = painted.current.get(n);
    if (!p) return;
    p.layer?.cancel();
    p.text?.remove();
    p.canvas.width = 0;
    p.canvas.height = 0;
    p.canvas.remove();
    painted.current.delete(n);
  }, []);

  const pump = useCallback(async () => {
    const w = work.current;
    if (w.running || !w.doc) return;
    w.running = true;
    try {
      for (;;) {
        const el = scroller.current, d = w.doc;
        if (!el || !d) return;
        const gen = w.gen, z = w.zoom;
        const list = [...wanted.current].filter((n) => painted.current.get(n)?.zoom !== z).sort((a, b) => a - b);
        if (list.length === 0) return;
        const cur = currentPage(boxes.current, el.scrollTop, el.clientHeight);
        const order = renderOrder([list[0]!, list[list.length - 1]!], cur).filter((n) => list.includes(n));
        const n = order[0] ?? list[0]!;
        const sheet = sheetOf(el, n);
        if (!sheet) { wanted.current.delete(n); continue; }
        try {
          const { TextLayer } = await pdfjs();
          const p = await d.getPage(n);
          if (w.gen !== gen) continue;
          const viewport = p.getViewport({ scale: z });
          const os = outputScale(viewport.width, viewport.height, globalThis.devicePixelRatio ?? 1);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.floor(viewport.width * os));
          canvas.height = Math.max(1, Math.floor(viewport.height * os));
          canvas.setAttribute("aria-hidden", "true");
          w.task = p.render({ canvas, viewport, ...(os !== 1 ? { transform: [os, 0, 0, os, 0, 0] } : {}) });
          await w.task.promise;
          delete w.task;
          if (w.gen !== gen) { canvas.width = 0; continue; }
          const text = document.createElement("div");
          text.className = "textLayer";
          const layer = new TextLayer({ textContentSource: p.streamTextContent(), container: text, viewport });
          release(n);
          sheet.append(canvas, text);
          sheet.setAttribute("data-rendered", "");
          painted.current.set(n, { zoom: z, canvas, text, layer });
          mark(n, false);
          // Die Textebene darf scheitern oder abgebrochen werden – das Bild steht dann trotzdem.
          await layer.render().catch(() => undefined);
          // Inzwischen außer Reichweite gerollt: wieder abgeben.
          if (!wanted.current.has(n)) { release(n); sheet.removeAttribute("data-rendered"); }
        } catch (e) {
          delete w.task;
          // Abgebrochen (Zoomwechsel, Schließen): die Schleife nimmt den neuen Stand. Sonst: diese Seite auslassen.
          if ((e as { name?: string } | undefined)?.name !== "RenderingCancelledException" && w.gen === gen) {
            wanted.current.delete(n);
            release(n);
            sheet.removeAttribute("data-rendered");
            mark(n, true);
          }
        }
      }
    } finally {
      w.running = false;
    }
  }, [release, mark]);

  // Neues Dokument oder neuer Zoom: laufendes Rechnen abbrechen. Alte Bilder bleiben gestreckt stehen, bis das neue da ist.
  useLayoutEffect(() => {
    const w = work.current;
    w.gen++;
    w.zoom = zoom;
    if (doc) w.doc = doc;
    else delete w.doc;
    w.task?.cancel();
    const el = scroller.current;
    if (el && doc) {
      const next = boxesOf(el);
      if (keep.current) el.scrollTop = keepPosition(keep.current.boxes, next, keep.current.top);
      keep.current = undefined;
      boxes.current = next;
      // Einmal nach dem ersten Layout: zur gewünschten Seite springen.
      // Erst in der Größe, die bleibt: solange „Fit width“ noch nicht gerechnet ist, läge die Seite gleich woanders.
      const fits = !fit || !sizes || Math.abs(zoom - fitWidthScale(availableWidth(el), Math.max(...sizes.map((s) => s.width)))) < 0.005;
      const first = start.current && fits ? next[start.current - 1] : undefined;
      if (first) { el.scrollTop = first.top; start.current = undefined; }
      setPage(currentPage(next, el.scrollTop, el.clientHeight) || 1);
      // Die Textebene passt nicht mehr zum Maßstab: weg damit, das Bild bleibt als Platzhalter.
      for (const p of painted.current.values()) {
        if (p.zoom === zoom) continue;
        p.layer?.cancel();
        p.text?.remove();
        delete p.text;
        delete p.layer;
        // Auch zurück auf dem alten Zoom neu zeichnen, sonst bliebe das Bild ohne Text zum Markieren (E9-022).
        p.zoom = 0;
      }
    }
    void pump();
  }, [doc, zoom, pump]);

  // Dokument gewechselt oder Ansicht geschlossen: alles abgeben. Als Layout-Effekt: das Aufräumen muss vor dem Effekt
  // oben laufen, der das neue Dokument einträgt, sonst nähme es ihm dieses gleich wieder weg (E9-011).
  useLayoutEffect(() => {
    const all = painted.current, want = wanted.current, w = work.current;
    return () => {
      w.gen++;
      w.task?.cancel();
      delete w.doc;
      for (const n of [...all.keys()]) release(n);
      want.clear();
      setBroken(new Set());
    };
  }, [doc, release]);

  // Welche Seiten nahe am sichtbaren Bereich sind (eine Ansichtshöhe darüber und darunter).
  useEffect(() => {
    const el = scroller.current;
    if (!el || !doc || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number((e.target as HTMLElement).dataset.page);
        if (!n) continue;
        if (e.isIntersecting) wanted.current.add(n);
        else {
          wanted.current.delete(n);
          release(n);
          (e.target as HTMLElement).removeAttribute("data-rendered");
        }
      }
      void pump();
    }, { root: el, rootMargin: "100% 0px" });
    for (const sheet of el.querySelectorAll("[data-page]")) io.observe(sheet);
    return () => io.disconnect();
  }, [doc, pump, release]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const n = currentPage(boxes.current, el.scrollTop, el.clientHeight);
    if (n) setPage(n);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomTo(zoomIn(zoom));
    else if (e.key === "-" || e.key === "_") zoomTo(zoomOut(zoom));
    else if (e.key === "0") fitWidth();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const count = sizes?.length ?? 0;
  return (
    <div className="drive-pdf" data-testid="drive-pdf" data-state={status.kind} onKeyDown={onKeyDown}>
      <div className="drive-pdf-bar" role="toolbar" aria-label="PDF">
        <span className="t-meta drive-pdf-count" data-testid="drive-pdf-page">{count ? `Page ${Math.min(page, count)} of ${count}` : ""}</span>
        <span className="drive-pdf-tools">
          <BasedIconButton label="Zoom out" icon={<Icon name="minus" />} disabled={!count || zoomOut(zoom) >= zoom} onClick={() => zoomTo(zoomOut(zoom))} testID="drive-pdf-zoom-out" />
          <span className="t-meta drive-pdf-zoom" data-testid="drive-pdf-zoom" aria-live="polite">{count ? zoomLabel(zoom) : ""}</span>
          <BasedIconButton label="Zoom in" icon={<Icon name="plus" />} disabled={!count || zoomIn(zoom) <= zoom} onClick={() => zoomTo(zoomIn(zoom))} testID="drive-pdf-zoom-in" />
          <BasedButton label="Fit width" variant="ghost" disabled={!count} onClick={fitWidth} />
        </span>
      </div>
      {status.kind === "loading" ? <p className="t-desc drive-pdf-note" data-testid="drive-pdf-loading">Loading PDF…</p> : null}
      {status.kind === "error" ? <p className="t-desc drive-pdf-note" data-testid="drive-pdf-error">{status.message}</p> : null}
      {sizes ? (
        <div ref={scroller} className="drive-pdf-scroll" tabIndex={0} role="document" aria-label={`${name}, PDF`} onScroll={onScroll} data-testid="drive-pdf-scroll">
          {sizes.map((s, i) => (
            <div key={i} className="drive-pdf-page" data-page={i + 1} role="group" aria-label={`Page ${i + 1}`}
              style={{ width: Math.floor(s.width * zoom), height: Math.floor(s.height * zoom), ["--total-scale-factor" as string]: String(zoom) }}>
              {broken.has(i + 1) ? <div className="drive-pdf-broken" role="alert">
                <p className="t-desc">Page {i + 1} couldn't be displayed.</p>
                <BasedButton label="Try again" onClick={() => { mark(i + 1, false); wanted.current.add(i + 1); void pump(); }} />
              </div> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
