// Graph auf echten Daten: Knoten = Seiten, Datenbanken und Zeilen, Kanten = Unterseiten, Erwähnungen/Links und
// Relationen. Der Graph wird im Store-Worker gebaut und zugeschnitten (`client.graph(filter)`, Logik in @based/core),
// das Kraft-Layout (ForceLayout aus @based/core) rechnet in einem eigenen Layout-Worker, hier wird nur auf Canvas
// gezeichnet – flüssig auch bei 5.000 Knoten. Klick öffnet die Seite, Überfahren hebt die Nachbarn hervor, die Suche findet Seiten.
// Farben und Schrift kommen zur Laufzeit aus den Design-Tokens (CSS-Variablen), keine Literale.
// Design: Seiten der obersten Ebene gefüllt in Tinte, Seiten darunter als Ringe (docs/design/README.md). Der Marker
// (Agent-Änderungen) bleibt frei, bis Records die Herkunft „Agent“ tragen.
import { type Box, fitGraph, overviewOf, placeLabel, projectOverview } from "./graphOverview.js";
import { BasedButton, BasedCheck, BasedField, BasedIconButton, BasedPicker, BasedShowMore, BasedSwitcher } from "@based/ui/astryx";
import { graphStep } from "./graphKeys.js";
import { useAreaSidebarShown } from "../shell/areaSidebar.js";
import { LibraryTabs } from "../components/LibraryTabs.js";
import { Switch } from "@astryxdesign/core/Switch";
import { GRAPH_EDGE_KINDS, graphAdjacency, type GraphEdgeKind, type GraphFilter, type GraphNode, type PageGraph } from "@based/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons.js";
import { AreaActions } from "../shell/AreaActions.js";
import { NativeGraph } from "../mobile/NativeGraph.js";
import { netOf, type SentNet } from "../mobile/graphNet.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { fromSwift, relative } from "../shell/format.js";
import { isGuest } from "../shell/guest.js";
import { movedToTrash } from "../shell/pageUndo.js";
import { LoadFailure } from "../shell/useSnapshot.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { forgetPositions, rememberPositions, startLayout, type GraphLayout } from "../worker/layoutClient.js";
import type { GraphResult } from "../worker/protocol.js";
import "./graph.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  onOpenPage: (id: string) => void;
  /** BSD-281: Reiter Pages/Graph. */
  onSwitch?: (to: "library" | "graph" | "meetings" | "customers") => void;
}

const ALL = "all";
const EDGE_LABEL: Record<GraphEdgeKind, string> = { child: "Sub-pages", mention: "Mentions and links", relation: "Relations" };
const KIND_LABEL: Record<GraphNode["kind"], string> = { page: "Page", database: "Database", row: "Row" };
const FRAME_BUDGET_MS = 7;
/** Zählt über alle Graphen hinweg: Die iPhone-App erkennt Neues daran, dass die Zahl steigt, auch nach dem Zurückkommen. */
let beats = 0;
const MAX_LABELS = 64;
const NONE: readonly string[] = [];
interface Projection { graph: PageGraph; counts: Map<string, number>; isolated: number }

/** Farben und Schrift aus den Tokens (zur Laufzeit gelesen; ändern sich mit Theme, Stil, Marker). */
interface Paint {
  ink: string; ink2: string; muted: string; line: string; bg: string; surface: string; selected: string;
  font: string; fontStrong: string; labelSize: number;
}
function readPaint(): Paint {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  const size = parseFloat(v("--type-meta-size")) || 12;
  const family = v("--font-sans") || "sans-serif";
  return {
    ink: v("--ink"), ink2: v("--ink-2"), muted: v("--muted"), line: v("--line"), bg: v("--bg"), surface: v("--surface-soft"), selected: v("--selected"),
    font: `${v("--type-meta-weight") || 500} ${size}px ${family}`, fontStrong: `${v("--weight-heading") || 600} ${size}px ${family}`, labelSize: size,
  };
}

interface View { k: number; x: number; y: number }

/** Alles, was die Zeichenschleife braucht (außerhalb von React, damit Frames nichts neu rendern). */
interface Scene {
  graph: PageGraph;
  counts: Map<string, number>;
  layout: GraphLayout;
  neighbors: number[][];
  index: Map<string, number>;
  links: [number, number][];
  radius: Float32Array;
  /** Knoten nach Grad absteigend (für Beschriftungen von weit weg). */
  byDegree: number[];
}

function buildScene({ graph, counts }: Projection, previous: GraphLayout | undefined): Scene {
  const adj = graphAdjacency(graph);
  const layout = startLayout(graph.nodes.map((n) => n.id), adj.links, previous);
  const radius = new Float32Array(graph.nodes.length);
  graph.nodes.forEach((n, i) => {
    const deg = adj.neighbors[i]!.length + (counts.get(n.id) ?? 0);
    const base = n.kind === "row" ? 2.6 : 3.6;
    radius[i] = Math.min(counts.has(n.id) ? 8 : 13, base + Math.sqrt(deg) * 1.5 + (n.top ? 1.4 : 0));
  });
  const degree = (i: number) => adj.neighbors[i]!.length + (counts.get(graph.nodes[i]!.id) ?? 0);
  const byDegree = graph.nodes.map((_, i) => i).sort((a, b) => degree(b) - degree(a) || a - b);
  return { graph, counts, layout, neighbors: adj.neighbors, index: adj.index, links: adj.links, radius, byDegree };
}

/** Gleiche Knoten in gleicher Reihenfolge und gleiche Kanten: das Layout kann bleiben, nur Titel sind neu. */
export function sameShape(scene: Pick<Scene, "graph" | "links">, next: PageGraph): boolean {
  const a = scene.graph.nodes, b = next.nodes;
  if (a.length !== b.length || a.some((n, i) => n.id !== b[i]!.id || n.kind !== b[i]!.kind || n.top !== b[i]!.top)) return false;
  const links = graphAdjacency(next).links;
  return links.length === scene.links.length && links.every((l, i) => l[0] === scene.links[i]![0] && l[1] === scene.links[i]![1]);
}

export function Graph({ client, state, onOpenPage, onSwitch }: Props) {
  const [got, setResult] = useState<{ result: GraphResult; section: string } | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [section, setSection] = useState(ALL);
  const [connectedOnly, setConnectedOnly] = useState(false);
  const [kinds, setKinds] = useState<readonly GraphEdgeKind[]>(GRAPH_EDGE_KINDS);
  const [focus, setFocus] = useState<string | undefined>();
  const [depth, setDepth] = useState(1);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const [hovered, setHovered] = useState<string | undefined>();
  const [full, setFull] = useState(false);
  const sections = state.outline?.sections ?? [];
  const activeSection = section !== ALL && sections.some((s) => s.id === section) ? section : ALL;
  // Nur, was zum gewählten Teamspace gehört: Beim Wechsel ginge sonst die gleichnamige Seite aus dem vorigen auf (Astra, 27.12.2026, E14-018).
  const source = got?.section === activeSection ? got.result : undefined;
  const graph = source?.graph;
  const plan = useMemo(() => graph && !focus ? overviewOf(graph) : undefined, [graph, focus]);
  const reveal = selected && (plan?.parent.has(selected) || plan?.isolated.has(selected)) ? selected : undefined;
  const result: Projection | undefined = useMemo(() => !graph ? undefined : plan && !full
    ? projectOverview(graph, plan, reveal)
    : { graph, counts: new Map<string, number>(), isolated: 0 }, [graph, plan, reveal, full]);
  const [settled, setSettled] = useState(false);
  // iPhone-App: SwiftUI zeichnet (mobile/NativeGraph.tsx). Diese Datei bleibt dieselbe Quelle für Auswahl, Filter und Plätze.
  const native = nativeScreens();
  const [sent, setSent] = useState<SentNet | undefined>();
  const lastNet = useRef("");
  const [arranging, setArranging] = useState<number | undefined>();
  const [turn, setTurn] = useState(0);
  const [fits, setFits] = useState(0);
  const [visit] = useState(() => ++beats);
  const [goal, setGoal] = useState<{ id: string; rev: number } | undefined>();
  const [tries, setTries] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | undefined>(undefined);
  const drag = useRef<{ kind: "pan" | "node"; node: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | undefined>(undefined);
  /** Während des Ziehens angekommener Graph: erst beim Loslassen übernehmen. */
  const pending = useRef<Projection | undefined>(undefined);
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const autoFit = useRef(true);
  const revealOnLayout = useRef<string | undefined>(undefined);
  const dirty = useRef(true);
  const paint = useRef<Paint | undefined>(undefined);
  const hover = useRef(-1);
  const live = useRef({ selected: undefined as string | undefined, matches: new Set<number>(), query: "" });
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const settledRef = useRef(false);
  /** Messwerte der letzten Frames (ms) für Tests und Diagnose. */
  const stats = useRef({ frames: 0, layoutMs: 0, drawMs: 0, maxFrameMs: 0 });

  const filter: GraphFilter = useMemo(() => {
    const f: GraphFilter = { connectedOnly, kinds: [...kinds] };
    if (activeSection !== ALL) f.section = activeSection;
    if (focus) { f.focus = focus; f.depth = depth; }
    return f;
  }, [connectedOnly, kinds, activeSection, focus, depth]);

  // Graph aus dem Worker; bei Änderungen im Workspace nach kurzer Pause neu (Tippen ändert Titel bei jedem Zeichen).
  const first = useRef(true);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      client.graph(filter).then((r) => {
        if (!alive) return;
        setFailed(undefined);
        setResult({ result: r, section: filter.section ?? ALL });
      }, (e: Error) => alive && setFailed(e.message));
    }, first.current ? 0 : 350);
    first.current = false;
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [client, filter, state.outline, state.titles, tries]);

  // Neuer Graph: Layout mit den bisherigen Plätzen fortsetzen.
  // Mac-Test 12.12.2026 („extrem langsam, Ziehen buggy“): Jede Titeländerung im Workspace (Tippen, Agenten, Sync)
  // baute Szene und Layout neu – auch mitten im Ziehen; das Bild lief wieder an und der gezogene Index zeigte auf
  // einen anderen Knoten. Jetzt: während des Ziehens wartet der neue Graph bis zum Loslassen, und bleiben Knoten und
  // Kanten gleich (nur Titel geändert), läuft das Layout einfach weiter.
  /** Welche Punkte leuchten. Als Kennungen gemerkt und bei jedem Tausch der Szene neu zugeordnet: Die Plätze ändern sich (Astra, E14-035). */
  const wanted = useRef({ selected: undefined as string | undefined, query: "", ids: [] as readonly string[] });
  const relight = useCallback(() => {
    const s = scene.current, { ids, ...rest } = wanted.current;
    live.current = { ...rest, matches: new Set(ids.flatMap((id) => s?.index.get(id) ?? [])) };
    dirty.current = true;
  }, []);
  const apply = useCallback((r: Projection) => {
    const cur = scene.current;
    if (cur && cur.counts.size === r.counts.size && [...r.counts].every(([id, count]) => cur.counts.get(id) === count) && sameShape(cur, r.graph)) {
      scene.current = { ...cur, graph: r.graph };
      relight();
      return;
    }
    const prev = cur?.layout;
    scene.current = buildScene(r, prev);
    prev?.dispose();
    hover.current = -1;
    setHovered(undefined);
    settledRef.current = scene.current.layout.settled;
    setSettled(settledRef.current);
    relight();
  }, [relight]);
  useEffect(() => {
    // Der neue Teamspace kam nicht: Das Bild des vorigen verschwindet, statt unter der falschen Auswahl stehen zu bleiben.
    if (!result && failed && scene.current) {
      scene.current.layout.dispose();
      scene.current = undefined;
      const canvas = canvasRef.current;
      canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    }
    if (!result) return;
    if (drag.current?.kind === "node") { pending.current = result; return; }
    apply(result);
  }, [result, apply, failed]);
  // In der App geht das Netz erst hinüber, wenn alles liegt: einmal, nicht Bild für Bild. Wer länger wartet, liest warum.
  useEffect(() => {
    if (!native || !result) return;
    let t: ReturnType<typeof setTimeout> | undefined, waited = false;
    const began = performance.now();
    const look = () => {
      const s = scene.current;
      if (!s) return;
      s.layout.tick(FRAME_BUDGET_MS * 3);
      if (!s.layout.settled) {
        waited = true;
        if (performance.now() - began > 400) setArranging(s.graph.nodes.length);
        t = setTimeout(look, 30);
        return;
      }
      if (waited) rememberPositions(s.layout.positions());
      setArranging(undefined);
      // Der Workspace ändert sich oft, ohne dass es den Graph betrifft: dann bleibt das Netz, das schon drüben ist.
      const next = netOf(s, ++beats), text = JSON.stringify({ ...next.net, rev: 0 });
      if (text === lastNet.current) return;
      lastNet.current = text;
      setSent(next);
    };
    look();
    return () => clearTimeout(t);
  }, [native, result, turn]);
  useEffect(() => (native ? () => scene.current?.layout.dispose() : undefined), [native]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!graph || !q) return [];
    // Audit A13: alle Treffer werden markiert und sind erreichbar (vorher höchstens 200, gelistet 8)
    return graph.nodes.filter((n) => n.title.toLowerCase().includes(q));
  }, [graph, query]);

  useEffect(() => {
    // Eine Seite in einer Gruppe leuchtet mit ihrer Gruppe, solange sie nicht selbst dasteht.
    const there = new Set(result?.graph.nodes.map((n) => n.id));
    wanted.current = { selected, query: query.trim(), ids: matches.map((m) => (there.has(m.id) ? m.id : plan?.parent.get(m.id) ?? m.id)) };
    relight();
  }, [selected, matches, query, result, plan, relight]);

  const fit = useCallback(() => {
    const s = scene.current;
    const { w, h } = size.current;
    if (!s || w === 0 || h === 0) return;
    view.current = fitGraph(s.layout.bounds(), w, h);
    dirty.current = true;
  }, []);

  const centerOn = useCallback((id: string) => {
    const s = scene.current;
    const i = s?.index.get(id);
    revealOnLayout.current = undefined;
    if (!s || i === undefined) {
      // A search result inside a group becomes an individual node on the next layout.
      revealOnLayout.current = id;
      autoFit.current = true;
      return;
    }
    const { w, h } = size.current;
    const k = Math.max(view.current.k, 1.1);
    view.current = { k, x: w / 2 - s.layout.x[i]! * k, y: h / 2 - s.layout.y[i]! * k };
    autoFit.current = false;
    dirty.current = true;
  }, []);

  const zoomBy = useCallback((factor: number, cx?: number, cy?: number) => {
    const { w, h } = size.current;
    const px = cx ?? w / 2, py = cy ?? h / 2;
    const v = view.current;
    const minZoom = scene.current && v.k * factor < 0.02 ? Math.min(0.02, fitGraph(scene.current.layout.bounds(), w, h).k) : 0.02;
    const k = Math.min(6, Math.max(minZoom, v.k * factor));
    revealOnLayout.current = undefined;
    hover.current = -1;
    setHovered(undefined);
    view.current = { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    autoFit.current = false;
    dirty.current = true;
  }, []);

  // BSD-238 Teil 3: Tastatur auf der Fläche – Pfeile wandern zwischen Knoten, Enter öffnet, +/−/0 zoomen, Esc hebt auf.
  const onCanvasKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const s = scene.current;
    const dir = e.key === "ArrowUp" ? "up" : e.key === "ArrowDown" ? "down" : e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : undefined;
    if (dir && source && s && s.graph.nodes.length) {
      e.preventDefault();
      const cur = selected !== undefined ? s.index.get(selected) : undefined;
      const next = cur === undefined ? (s.byDegree[0] ?? 0) : graphStep(s.layout.x, s.layout.y, cur, dir);
      if (next < 0) return;
      const id = s.graph.nodes[next]!.id;
      setSelected(id);
      centerOn(id);
    } else if (e.key === "Enter" && source && selected && s?.index.has(selected)) {
      e.preventDefault();
      onOpenPage(selected);
    } else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomBy(1.4); }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomBy(1 / 1.4); }
    else if (e.key === "0") { e.preventDefault(); autoFit.current = true; fit(); }
    else if (e.key === "Escape" && selected) { e.preventDefault(); setSelected(undefined); }
  };

  // Zeichenschleife: Layout im Budget weiterrechnen, nur zeichnen, wenn sich etwas geändert hat.
  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    paint.current = readPaint();
    const themeWatch = new MutationObserver(() => {
      paint.current = readPaint();
      dirty.current = true;
    });
    themeWatch.observe(document.documentElement, { attributes: true });
    const resize = () => {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: r.width, h: r.height, dpr };
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      if (autoFit.current) fit();
      dirty.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const s = scene.current;
      if (!s) return;
      const t0 = performance.now();
      s.layout.tick(FRAME_BUDGET_MS);
      if (s.layout.takeChanged()) {
        if (autoFit.current) fit();
        dirty.current = true;
      }
      if (s.layout.settled && revealOnLayout.current && s.index.has(revealOnLayout.current)) centerOn(revealOnLayout.current);
      const t1 = performance.now();
      if (s.layout.settled !== settledRef.current) {
        settledRef.current = s.layout.settled;
        setSettled(settledRef.current);
        // BSD-262: fertiges Layout merken, damit das nächste Öffnen sofort dasselbe Bild zeigt
        if (settledRef.current) rememberPositions(s.layout.positions());
      }
      if (!dirty.current) return;
      dirty.current = false;
      draw(ctx, s, view.current, size.current, paint.current!, hover.current, live.current);
      const t2 = performance.now();
      const st = stats.current;
      st.frames += 1;
      st.layoutMs = t1 - t0;
      st.drawMs = t2 - t1;
      st.maxFrameMs = Math.max(st.maxFrameMs, t2 - t0);
    };
    raf = requestAnimationFrame(frame);
    // Für E2E-Tests: Bildschirmposition eines Knotens.
    (canvas as HTMLCanvasElement & { __basedGraph?: unknown }).__basedGraph = {
      stats: () => ({ ...stats.current }),
      /** Seiten, die gerade als Treffer leuchten. */
      lit: () => [...live.current.matches].map((i) => scene.current?.graph.nodes[i]?.id),
      position(id: string) {
        const s = scene.current;
        const i = s?.index.get(id);
        if (!s || i === undefined) return undefined;
        const v = view.current;
        return { x: s.layout.x[i]! * v.k + v.x, y: s.layout.y[i]! * v.k + v.y };
      },
      /** Lage im Layout (ohne Ansicht) – BSD-262: bleibt beim erneuten Öffnen gleich. */
      layoutPosition(id: string) {
        const s = scene.current;
        const i = s?.index.get(id);
        return s && i !== undefined ? { x: s.layout.x[i]!, y: s.layout.y[i]! } : undefined;
      },
    };
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      themeWatch.disconnect();
      scene.current?.layout.dispose();
    };
  }, [fit, centerOn]);

  // Zeiger: Überfahren, Ziehen (Knoten oder Fläche), Klick öffnet.
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pick = (x: number, y: number): number => {
    const s = scene.current;
    if (!s || !source) return -1;
    const v = view.current;
    // Hit-test the circles as rendered, rather than a large invisible disk at high zoom.
    let best = -1, nearest = Infinity;
    const scale = Math.min(1.6, Math.sqrt(v.k));
    for (let i = 0; i < s.radius.length; i++) {
      const dx = x - (s.layout.x[i]! * v.k + v.x), dy = y - (s.layout.y[i]! * v.k + v.y);
      const distance = dx * dx + dy * dy;
      const hit = Math.max(v.k < 0.5 ? 4 : 9, s.radius[i]! * scale + 2);
      if (distance <= hit * hit && distance < nearest) { best = i; nearest = distance; }
    }
    return best;
  };
  const setHover = (i: number) => {
    if (i === hover.current) return;
    hover.current = i;
    setHovered(i >= 0 ? scene.current?.graph.nodes[i]?.id : undefined);
    dirty.current = true;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const p = local(e);
    const i = pick(p.x, p.y);
    drag.current = { kind: i >= 0 ? "node" : "pan", node: i, sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = local(e);
    const d = drag.current;
    if (!d) { setHover(pick(p.x, p.y)); return; }
    if (!d.moved && Math.hypot(p.x - d.sx, p.y - d.sy) < 4) return;
    d.moved = true;
    revealOnLayout.current = undefined;
    autoFit.current = false;
    const s = scene.current;
    if (d.kind === "pan") view.current = { ...view.current, x: d.vx + p.x - d.sx, y: d.vy + p.y - d.sy };
    else if (s) {
      const v = view.current;
      s.layout.pin(d.node, (p.x - v.x) / v.k, (p.y - v.y) / v.k);
    }
    dirty.current = true;
  };
  // Fenster schließt oder App geht in den Hintergrund, bevor das Layout ruht: das aktuelle Bild merken.
  useEffect(() => {
    const keep = () => { const s = scene.current; if (s) rememberPositions(s.layout.positions()); };
    const hidden = () => { if (document.visibilityState === "hidden") keep(); };
    window.addEventListener("pagehide", keep);
    document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("pagehide", keep); document.removeEventListener("visibilitychange", hidden); };
  }, []);
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = undefined;
    const s = scene.current;
    if (s && d?.kind === "node" && d.moved) {
      s.layout.pin(-1, 0, 0);
      // Gezogenen Knoten sofort merken, nicht erst, wenn das Layout ruht: wer danach schließt oder neu lädt, findet ihn
      // dort, wo er ihn hingelegt hat (Mac-Test 12.12.2026, „Positionen synchron speichern“).
      rememberPositions(s.layout.positions());
    }
    if (pending.current) { const r = pending.current; pending.current = undefined; apply(r); }
    if (!d || d.moved || d.kind !== "node" || !s) return;
    const node = s.graph.nodes[d.node];
    if (node && e.type === "pointerup") onOpenPage(node.id);
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // nicht passiv: das Rad zoomt den Graph statt die Seite zu rollen
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  const nodeByID = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const shownID = hovered ?? selected;
  const shown = shownID ? nodeByID.get(shownID) : undefined;
  const degree = useMemo(() => {
    if (!graph || !shown) return { in: 0, out: 0 };
    let i = 0, o = 0;
    for (const e of graph.edges) {
      if (e.t === shown.id) i += 1;
      if (e.s === shown.id) o += 1;
    }
    return { in: i, out: o };
  }, [graph, shown]);
  const sideShown = useAreaSidebarShown();
  const focusNode = focus ? nodeByID.get(focus) : undefined;
  const sectionName = (id: string) => sections.find((s) => s.id === id)?.name ?? "Private";
  const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
  const nodes = graph?.nodes.length ?? 0, edges = graph?.edges.length ?? 0;
  const cut = source !== undefined && nodes < source.totalNodes;
  const grouped = nodes - (result?.graph.nodes.length ?? nodes) - (result?.isolated ?? 0);
  const resetView = () => {
    revealOnLayout.current = undefined;
    autoFit.current = true;
    setHover(-1);
    fit();
    if (native) setFits(++beats);
  };
  /** Gemerktes Layout verwerfen und neu anordnen (BSD-262). */
  const arrange = () => {
    if (!result) return;
    forgetPositions();
    scene.current?.layout.dispose();
    scene.current = buildScene(result, undefined);
    setHover(-1);
    settledRef.current = scene.current.layout.settled;
    setSettled(settledRef.current);
    autoFit.current = true;
    dirty.current = true;
  };

  if (native) {
    const around = (id: string | undefined) => { setFocus(id); setDepth(1); if (id) setSelected(id); resetView(); };
    return <NativeGraph graph={graph} nodes={nodeByID} total={source?.totalNodes ?? 0} failed={failed} sent={sent} arranging={arranging} parent={full ? undefined : plan?.parent} counts={result?.counts}
      detail={plan ? { full, grouped, hidden: result?.isolated ?? 0 } : undefined} sections={sections} section={activeSection} sectionName={sectionName} all={ALL}
      kinds={kinds} connectedOnly={connectedOnly} focus={focus} depth={depth} query={query} matches={matches} selected={selected} visit={visit} fit={fits} goal={goal}
      favorites={state.outline?.favorites ?? NONE} readOnly={state.status.state === "readonly" || isGuest()} onArea={onSwitch}
      onSelect={setSelected} onShow={(id) => { setSelected(id); setGoal({ id, rev: ++beats }); }} onOpen={onOpenPage} onAround={around}
      onQuery={setQuery} onFull={(v) => { setFull(v); resetView(); }} onSection={(id) => { setSection(id); setFocus(undefined); setSelected(undefined); resetView(); }}
      onConnected={() => { setConnectedOnly((on) => !on); resetView(); }} onKind={(kind) => { setKinds((now) => GRAPH_EDGE_KINDS.filter((k) => (k === kind) !== now.includes(k))); resetView(); }} onDepth={(n) => { setDepth(n); resetView(); }}
      onArrange={() => { arrange(); setTurn(turn + 1); setFits(++beats); }} onClear={() => { setSection(ALL); setConnectedOnly(false); setKinds(GRAPH_EDGE_KINDS); setFocus(undefined); resetView(); }}
      onRetry={() => { setFailed(undefined); setTries(tries + 1); }} onFavorite={(id, on) => void client.command({ op: "favorite", ids: [id], on })} onDuplicate={(id) => void client.command({ op: "duplicate", ids: [id] })}
      onTrash={(id) => { if (selected === id) setSelected(undefined); if (focus === id) setFocus(undefined); void client.command({ op: "trash", ids: [id] }).then(() => movedToTrash([id], undefined, client)); }} />;
  }

  return (
    <div className="gx" data-testid="graph">
      <section className="gx-stage" aria-label="Page graph">
        <div className="gx-title">
          <AreaActions count={<span className="t-meta area-count" role="status" data-testid="graph-stats" data-head-count="">
              {failed ? "Couldn’t build the graph" : !source ? "Building…" : `${count(nodes, "page")}${cut ? ` of ${source.totalNodes.toLocaleString("en-US")}` : ""} · ${count(edges, "link")}`}
            </span>} />
          {onSwitch && !sideShown ? <span className="gx-switch"><LibraryTabs value="graph" onNavigate={onSwitch} /></span> : null}
        </div>
        <div className="gx-zoom" role="group" aria-label="Zoom">
          <BasedIconButton label="Zoom in" icon={<Icon name="plus" size={16} />} onClick={() => zoomBy(1.4)} />
          <BasedIconButton label="Zoom out" icon={<span className="gx-minus" aria-hidden="true" />} onClick={() => zoomBy(1 / 1.4)} />
          <BasedButton label="Fit" onClick={resetView} />
          {/* BSD-262: gemerktes Layout verwerfen und neu anordnen */}
          <BasedButton label="Re-layout" onClick={arrange} />
        </div>
        <div ref={wrapRef} className="gx-canvas">
          <canvas
            ref={canvasRef}
            role="img"
            tabIndex={0}
            aria-label={`Graph of ${count(nodes, "page")} and ${count(edges, "link")}. Arrow keys move between pages, Enter opens, + and − zoom, 0 fits, Esc clears.`}
            onKeyDown={onCanvasKey}
            data-testid="graph-canvas"
            data-nodes={nodes}
            data-edges={edges}
            data-visible-nodes={result?.graph.nodes.length ?? 0}
            data-settled={settled ? "" : undefined}
            data-hovered={hovered}
            className={hovered ? "pointing" : undefined}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => { if (!drag.current) setHover(-1); }}
          />
          {failed && !source ? <div className="gx-empty"><LoadFailure label="the graph" retry={() => { setFailed(undefined); setTries(tries + 1); }} /></div> : null}
          {source !== undefined && nodes === 0 ? (
            <p className="gx-empty t-desc">{source.totalNodes === 0 ? "No pages yet." : !kinds.length && connectedOnly ? "All link types are off. Turn one on to see connected pages." : "No pages match these filters."}</p>
          ) : null}
        </div>
      </section>

      <aside className="gx-side" aria-label="Graph options">
        <div className="gx-block">
          <BasedField type="search" label="Find a page" placeholder="Find a page" value={query} onChange={setQuery} onEnter={() => { const at = matches.findIndex((x) => x.id === selected); const m = matches[(at + 1) % Math.max(1, matches.length)]; if (m) { setSelected(m.id); centerOn(m.id); } }} />
          {query.trim() ? (
            matches.length ? (
              <BasedShowMore items={matches} limit={8} noun="matches">{(list) => (
              <ul className="gx-results" aria-label={`Matching pages, ${matches.length}`}>
                {list.map((m) => (
                  <li key={m.id}>
                    <button type="button" className={"gx-result" + (selected === m.id ? " active" : "")} onClick={() => { setSelected(m.id); centerOn(m.id); }} onDoubleClick={() => onOpenPage(m.id)}>
                      <span className="gx-result-title">{m.title}</span>
                      <span className="t-desc">{KIND_LABEL[m.kind]}</span>
                    </button>
                  </li>
                ))}
                {matches.length > 8 && list.length <= 8 ? <li className="t-desc gx-more">{matches.length} matches · Enter goes to the next</li> : null}
              </ul>)}</BasedShowMore>
            ) : <p className="t-desc">No page with that title in this view.</p>
          ) : null}
        </div>

        {shown ? (
          <div className="gx-block" data-testid="graph-selected">
            <span className="t-meta">{hovered ? "Under the pointer" : "Selected"}</span>
            <h2 className="t-heading gx-name">{shown.icon ? `${shown.icon} ` : ""}{shown.title}</h2>
            <div className="gx-facts t-desc">
              <span>Type</span><span className="gx-fact">{KIND_LABEL[shown.kind]}</span>
              <span>In</span><span className="gx-fact">{sectionName(shown.section)}</span>
              <span>Links</span><span className="gx-fact">{degree.in} in · {degree.out} out</span>
              {result?.counts.has(shown.id) && <><span>Grouped</span><span className="gx-fact">{count(result.counts.get(shown.id)!, "child page")}</span></>}
              <span>Edited</span><span className="gx-fact">{relative(fromSwift(shown.edited))}</span>
            </div>
            {!hovered || selected === shown.id ? (
              <div className="gx-actions">
                <BasedButton label="Open page" variant="primary" onClick={() => onOpenPage(shown.id)} />
                {focus === shown.id
                  ? <BasedButton label="Show whole graph" onClick={() => { setFocus(undefined); resetView(); }} />
                  : <BasedButton label="Show neighbourhood" onClick={() => { setFocus(shown.id); autoFit.current = true; }} />}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="gx-block">
          <h2 className="t-section">Show</h2>
          {plan && <>
            <BasedSwitcher label="Graph detail" value={full ? "all" : "overview"}
              items={[{ id: "overview", label: "Overview" }, { id: "all", label: "All pages" }]}
              onChange={v => { setFull(v === "all"); resetView(); }} />
            {!full && <p className="t-desc gx-grouped" data-testid="graph-grouped">
              {grouped.toLocaleString("en-US")} sub-pages grouped.{result?.isolated ? " " + result.isolated.toLocaleString("en-US") + " unlinked pages hidden." : ""} Search includes every page.
            </p>}
          </>}
          <BasedPicker
            label="Teamspace"
            defaultValue={ALL}
            value={activeSection}
            onChange={(v) => { setSection(v); setFocus(undefined); setSelected(undefined); resetView(); }}
            options={[{ id: ALL, label: "All pages" }, ...sections.map((s) => ({ id: s.id, label: s.name }))]}
          />
          <Switch label="Only connected pages" description="Hide pages without any link." value={connectedOnly} onChange={(v) => { setConnectedOnly(v); autoFit.current = true; }} />
          {focus ? (
            <div className="gx-focus">
              <span className="t-desc">Around “{focusNode?.title ?? "Selected page"}”</span>
              <BasedSwitcher label="Depth" value={String(depth)} onChange={v => { setDepth(Number(v)); resetView(); }}
                items={[{ id: "1", label: "1 step" }, { id: "2", label: "2 steps" }, { id: "3", label: "3 steps" }]} />
              <BasedButton label="Show whole graph" variant="ghost" onClick={() => { setFocus(undefined); autoFit.current = true; }} />
            </div>
          ) : null}
        </div>

        <div className="gx-block">
          <h2 className="t-section">Links</h2>
          {GRAPH_EDGE_KINDS.map((k) => (
            <BasedCheck key={k} label={EDGE_LABEL[k]} checked={kinds.includes(k)}
              onChange={on => { setKinds(on ? GRAPH_EDGE_KINDS.filter(x => x === k || kinds.includes(x)) : kinds.filter(x => x !== k)); resetView(); }} />
          ))}
        </div>

        <ul className="gx-legend t-desc" aria-label="Legend">
          <li><span className="gx-key filled" aria-hidden="true" />Top-level pages and databases</li>
          <li><span className="gx-key ring" aria-hidden="true" />Pages inside them</li>
          <li><span className="gx-key dot" aria-hidden="true" />Database rows</li>
        </ul>
        <p className="t-desc">Click a page to open it. Drag to move, scroll to zoom.</p>
      </aside>
    </div>
  );
}

function draw(ctx: CanvasRenderingContext2D, s: Scene, v: View, size: { w: number; h: number; dpr: number }, p: Paint, hover: number, live: { selected: string | undefined; matches: Set<number>; query: string }) {
  const { w, h, dpr } = size;
  const { layout, graph, radius, neighbors } = s;
  const n = graph.nodes.length;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (n === 0) return;
  const X = (i: number) => layout.x[i]! * v.k + v.x;
  const Y = (i: number) => layout.y[i]! * v.k + v.y;
  const sel = live.selected !== undefined ? (s.index.get(live.selected) ?? -1) : -1;
  // Hervorgehoben: der Knoten unter dem Zeiger (sonst der gewählte) mit Nachbarn; bei einer Suche die Treffer.
  const center = hover >= 0 ? hover : sel;
  const searching = live.query !== "";
  let lit: Set<number> | undefined;
  if (center >= 0) lit = new Set([center, ...neighbors[center]!]);
  else if (searching) lit = live.matches;
  const dim = lit !== undefined;
  // Knoten wachsen beim Hineinzoomen nur gedämpft
  const scale = Math.min(1.6, Math.sqrt(v.k));
  const dot = (i: number) => Math.max(0.6, radius[i]! * scale);
  const visible = (i: number, m = 20) => { const x = X(i), y = Y(i); return x > -m && x < w + m && y > -m && y < h + m; };

  // Kanten
  ctx.lineWidth = 1;
  ctx.strokeStyle = p.muted;
  ctx.globalAlpha = (dim ? 0.14 : 0.55) * Math.min(1, scale * 1.5, 40 / Math.sqrt(s.links.length || 1));
  ctx.beginPath();
  for (const [a, b] of s.links) {
    if (center >= 0 && (a === center || b === center)) continue;
    if (Math.max(X(a), X(b)) < 0 || Math.max(Y(a), Y(b)) < 0 || Math.min(X(a), X(b)) > w || Math.min(Y(a), Y(b)) > h) continue;
    ctx.moveTo(X(a), Y(a));
    ctx.lineTo(X(b), Y(b));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (center >= 0) {
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = Math.min(1, 12 / Math.sqrt(neighbors[center]!.length || 1));
    ctx.strokeStyle = p.ink2;
    ctx.beginPath();
    for (const b of neighbors[center]!) {
      ctx.moveTo(X(center), Y(center));
      ctx.lineTo(X(b), Y(b));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Knoten in drei Durchgängen (je Stil ein Pfad): Zeilen als Punkte, Seiten als Ringe, oberste Ebene gefüllt.
  const pass = (want: (node: GraphNode) => boolean, alpha: number, only: ((i: number) => boolean) | undefined, style: () => void) => {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (!want(graph.nodes[i]!) || (only && !only(i)) || !visible(i)) continue;
      const r = dot(i);
      ctx.moveTo(X(i) + r, Y(i));
      ctx.arc(X(i), Y(i), r, 0, Math.PI * 2);
    }
    style();
    ctx.globalAlpha = 1;
  };
  const isRow = (x: GraphNode) => x.kind === "row";
  const isRing = (x: GraphNode) => x.kind !== "row" && !x.top;
  const isTop = (x: GraphNode) => x.kind !== "row" && x.top;
  const rows = () => { ctx.fillStyle = p.muted; ctx.fill(); };
  const rings = () => { ctx.fillStyle = p.bg; ctx.fill(); ctx.lineWidth = Math.min(1.4, scale * 2); ctx.strokeStyle = p.muted; ctx.stroke(); };
  const tops = () => { ctx.fillStyle = p.ink; ctx.fill(); };
  if (dim) {
    const off = (i: number) => !lit!.has(i), on = (i: number) => lit!.has(i);
    pass(isRow, 0.22, off, rows); pass(isRing, 0.22, off, rings); pass(isTop, 0.22, off, tops);
    pass(isRow, 1, on, rows); pass(isRing, 1, on, rings); pass(isTop, 1, on, tops);
  } else {
    pass(isRow, 0.8, undefined, rows); pass(isRing, 1, undefined, rings); pass(isTop, 1, undefined, tops);
  }

  // Gewählter Knoten und Knoten unter dem Zeiger: kräftiger Ring in Tinte
  for (const i of new Set([sel, hover])) {
    if (i < 0 || i >= n) continue;
    const r = dot(i) + 3;
    ctx.beginPath();
    ctx.arc(X(i), Y(i), r, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.ink;
    ctx.stroke();
  }

  // Reserve a box before painting each label. Search and keyboard selection
  // take precedence over hub labels. Never draw text on top of other text.
  const used: Box[] = [], obstacles: Box[] = [];
  // Keep the text clear of the most prominent nodes, including all hubs
  // on compact graphs. Bound the candidate work for large ungrouped views.
  for (const i of s.byDegree) {
    if (obstacles.length >= 250) break;
    if (!visible(i, 0)) continue;
    const r = dot(i) + 1;
    obstacles.push({ x: X(i) - r, y: Y(i) - r, w: 2 * r, h: 2 * r });
  }
  const cap = Math.min(MAX_LABELS, Math.max(4, Math.floor(w * h / 10000)));
  const detail = v.k >= 1.15;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = (i: number) => {
    if (i < 0 || i >= n || !visible(i, 0)) return;
    const node = graph.nodes[i]!;
    const count = s.counts.get(node.id);
    const strong = i === center || i === sel || !!count || (node.top && node.kind !== "row");
    ctx.font = strong ? p.fontStrong : p.font;
    const suffix = count ? "  +" + count.toLocaleString("en-US") : "";
    const letters = Array.from(node.title || "Untitled");
    const max = Math.min(w - 20, p.labelSize * (strong ? 18 : 14));
    if (max <= 0) return;
    let length = Math.min(34, letters.length);
    const title = () => letters.slice(0, length).join("") + (length < letters.length ? "…" : "") + suffix;
    while (length > 1 && ctx.measureText(title()).width > max) length = Math.max(1, length - 3);
    const text = title();
    const width = ctx.measureText(text).width + 12;
    const box = placeLabel(used, w, h, X(i), Y(i), dot(i) + 4, width, p.labelSize + 8, obstacles)
      ?? (i === center || i === sel ? placeLabel(used, w, h, X(i), Y(i), dot(i) + 4, width, p.labelSize + 8) : undefined);
    if (!box) return;
    ctx.fillStyle = p.surface;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, 5);
    ctx.fill();
    ctx.fillStyle = strong ? p.ink : p.ink2;
    ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2);
  };
  label(center);
  if (sel !== center) label(sel);
  let tried = 0;
  for (const i of lit ?? s.byDegree) {
    if (used.length >= cap || tried >= MAX_LABELS) break;
    if (i === center || i === sel || i < 0 || !visible(i, 0)) continue;
    if (!lit && !detail && n > 60 && neighbors[i]!.length === 0 && !s.counts.has(graph.nodes[i]!.id)) break;
    tried++;
    label(i);
  }
}
