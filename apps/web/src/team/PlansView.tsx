// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Plans (Agenten-Graph, 11.12.2026): oben die Pläne als Auswahlliste (j/k, Enter springt in den Graphen),
// darunter der gewählte Plan als Graph – Spalten = Wellen mit Kopf „Wave N“ und Kosten, Kacheln = Schritte mit Agent,
// Rolle, Stand und Kosten, Pfeile = Abhängigkeiten (SVG, ohne Bibliothek; Lage aus ./planGraph.ts). Ein Klick oder
// Enter auf eine Kachel öffnet den Lauf. Aktionen des Plans mit Tastenkappe: Start (⌘↵), Cancel (⇧⌫), Retry (⇧R).
import type { AgentSnapshot } from "@based/brain";
import { BasedButton, BasedConfirm, BasedEmpty, BasedHints } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import { Icon } from "../icons.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { useListKeys } from "../shell/listKeys.js";
import { routeToHash, type Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { GRID, graphStart, layoutGraph, moveInGraph, planColumns, planRows, retryable, TILE_LABEL, type PlanTile, type TileTone } from "./planGraph.js";

const euro = (n: number) => `€${n.toFixed(2)}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Positionen und Maße in Rastereinheiten; die Stile rechnen sie mit `--space-1` um. */
const at = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, n]) => [`--${k}`, n])) as CSSProperties;

const DOT: Record<TileTone, string> = {
  draft: "dot", queued: "dot", waiting: "dot", blocked: "dot error-dot", running: "dot agent plan-dot-running", needsYou: "dot error-dot", done: "dot synced-dot", failed: "dot error-dot", cancelled: "dot",
};
const PLAN_DOT = { draft: "dot", running: "dot agent", needsYou: "dot error-dot", done: "dot synced-dot", failed: "dot error-dot", cancelled: "dot" } as const;

export interface PlansViewProps {
  client: StoreClient;
  snap: AgentSnapshot | undefined;
  /** Plan aus der Adresse (#team-plan-<id>). */
  planID?: string | undefined;
  onNavigate: (r: Route) => void;
}

export function PlansView({ client, snap, planID, onNavigate }: PlansViewProps) {
  const rows = useMemo(() => (snap ? planRows(snap) : []), [snap]);
  const list = useRef<HTMLUListElement>(null);
  const graph = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ col: number; row: number }>();
  const [error, setError] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);

  const keys = useListKeys({
    count: rows.length,
    initial: Math.max(0, rows.findIndex((r) => r.id === planID)),
    onOpen: () => focusGraph(),
  });
  const { setIndex } = keys;
  // Die Auswahl hängt am Plan, nicht an der Zeile: ändert sich die Reihenfolge (ein Plan wird fertig), bleibt sie stehen
  const chosen = useRef<string | undefined>(planID);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => { const id = rows[keys.index]?.id; if (id) chosen.current = id; }, [keys.index]);
  useEffect(() => {
    const i = chosen.current ? rows.findIndex((r) => r.id === chosen.current) : -1;
    if (i >= 0 && i !== keys.index) setIndex(i);
  }, [rows]);
  // Immer ist ein Plan gewählt (auch nach Esc oder wenn der erste Plan erst mit dem Snapshot kommt)
  useEffect(() => { if (rows.length && keys.index < 0) setIndex(Math.max(0, rows.findIndex((r) => r.id === chosen.current))); }, [rows, keys.index, setIndex]);
  // Ein Link auf einen Plan (#team-plan-<id>, „Open plan“ am Lauf) wählt ihn
  useEffect(() => {
    if (!planID) return;
    chosen.current = planID;
    const i = rowsRef.current.findIndex((r) => r.id === planID);
    if (i >= 0) setIndex(i);
  }, [planID, setIndex]);
  // Der Reiter ist offen: die Liste hat den Fokus, damit j/k sofort wirken
  const hasRows = rows.length > 0;
  useEffect(() => { if (hasRows) list.current?.focus({ preventScroll: true }); }, [hasRows]);

  const row = rows[keys.index] ?? rows[0];
  const plan = row ? snap?.plans?.find((p) => p.id === row.id) : undefined;
  const cols = useMemo(() => (plan && snap ? planColumns(plan.data, snap.runs, snap.agents ?? []) : []), [plan, snap]);
  const layout = useMemo(() => layoutGraph(cols), [cols]);
  const retry = useMemo(() => (plan ? retryable(plan.data, cols) : []), [plan, cols]);
  const canStart = row?.status === "draft";
  const canCancel = plan?.data.status === "started" && row?.status !== "done";
  useEffect(() => { setCursor(undefined); setError(undefined); }, [row?.id]);

  const focusTile = useCallback((c: { col: number; row: number }) => {
    setCursor(c);
    const key = cols[c.col]?.tiles[c.row]?.key;
    const el = key ? graph.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(key)}"]`) : null;
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cols]);
  const focusGraph = () => { if (cols.length) focusTile(cursor ?? graphStart(cols)); };

  const act = (f: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    f().catch((e: unknown) => setError(message(e))).finally(() => setBusy(false));
  };
  const start = () => { if (plan && canStart) act(() => client.agents({ op: "startPlan", id: plan.id })); };
  const cancel = () => {
    if (!plan) return;
    setCancelling(false);
    // Läufe, die in diesem Tab arbeiten, sofort anhalten; den Rest bricht der Store ab
    const rt = tasksRuntime(client);
    for (const t of cols.flatMap((c) => c.tiles)) if (t.runID && t.status === "running") rt.agents.cancel(t.runID);
    act(() => client.agents({ op: "cancelPlan", id: plan.id }));
  };
  const retryAll = () => { if (retry.length) act(async () => { for (const t of retry) await client.agents({ op: "retryRun", id: t.runID! }); }); };

  // Tasten des Plans, solange der Reiter offen ist und niemand tippt: ⌘↵ Start, ⇧⌫ Cancel, ⇧R Retry
  const ref = useRef({ start, ask: () => setCancelling(true), retryAll, canStart, canCancel, retry: retry.length });
  ref.current = { start, ask: () => setCancelling(true), retryAll, canStart, canCancel, retry: retry.length };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || ownsPlainKeys(e.target)) return;
      const o = ref.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key === "Enter" && o.canStart) { e.preventDefault(); o.start(); }
      else if (!mod && e.shiftKey && e.key === "Backspace" && o.canCancel) { e.preventDefault(); o.ask(); }
      else if (!mod && e.shiftKey && (e.key === "R" || e.key === "r") && o.retry) { e.preventDefault(); o.retryAll(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const onGraphKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); list.current?.focus(); return; }
    const next = moveInGraph(cols.map((c) => c.tiles.length), cursor ?? graphStart(cols), e.key);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusTile(next);
  };

  const open = (t: PlanTile) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; // ⌘-Klick: neuer Tab des Browsers
    e.preventDefault();
    onNavigate({ name: "agent", id: t.runID! });
  };

  if (!snap) return null;
  if (!rows.length) {
    return (
      <>
      <BasedEmpty icon={<Icon name="graph" />} title="No plans yet" testID="team-plans-empty"
        description="A plan splits a goal into steps for several agents, in waves. The main agent makes one when you ask for bigger work, or any agent with the create_plan tool."
        action={{ label: "Ask the main agent", onClick: () => onNavigate({ name: "chat" }) }} />
      <BasedHints testID="team-keys" hints={[{ keys: "1–5", label: "switch tab" }]} />
      </>
    );
  }

  const nameOf = (key: string) => cols.flatMap((c) => c.tiles).find((t) => t.key === key)?.title ?? key;
  const focus = cursor ?? graphStart(cols);
  return (
    <section className="plans" aria-label="Plans" data-testid="team-plans">
      <ul className="plan-list" role="listbox" aria-label="Plans" ref={list} {...keys.props} data-testid="team-plan-list">
        {rows.map((r, i) => (
          <li key={r.id} className="plan-row" role="option" aria-selected={i === keys.index} data-status={r.status} onClick={() => { setIndex(i); list.current?.focus(); }}>
            <span className={PLAN_DOT[r.status]} aria-hidden="true" />
            <span className="plan-row-name" title={r.name}>{r.name}</span>
            <span className="t-desc plan-row-detail">{r.detail}</span>
            {r.needsYou ? <span className="t-meta plan-row-needs">{r.needsYou} need{r.needsYou === 1 ? "s" : ""} you</span> : null}
          </li>
        ))}
      </ul>

      {plan && row ? (
        <section className="plan-detail" aria-label={row.name} data-testid="team-plan">
          <header className="plan-head">
            <span className="team-text">
              <strong className="t-section" title={row.name}>{row.name}</strong>
              <span className="t-desc" data-testid="team-plan-status">{row.detail}{row.goal ? ` · ${row.goal}` : ""}</span>
            </span>
            <span className="plan-actions">
              {retry.length ? <BasedButton label={retry.length === 1 ? "Retry" : `Retry ${retry.length}`} keys="Shift+R" onClick={retryAll} disabled={busy} /> : null}
              {canCancel ? <BasedButton label="Cancel plan" variant="danger" keys="Shift+Backspace" onClick={() => setCancelling(true)} disabled={busy} /> : null}
              {canStart ? <BasedButton label="Start" variant="primary" keys="Mod+Enter" onClick={start} busy={busy} /> : null}
            </span>
          </header>
          {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
          <div className="plan-graph-scroll">
            <div className="plan-graph" role="group" aria-label={`Graph of ${row.name}: ${cols.length} ${cols.length === 1 ? "wave" : "waves"}, ${row.total} steps`} ref={graph}
              data-arrow-nav="off" onKeyDown={onGraphKey} style={at({ w: layout.width, h: layout.height, tw: GRID.tileW, th: GRID.tileH })} data-testid="team-plan-graph">
              <svg className="plan-edges" viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="none" aria-hidden="true" data-testid="team-plan-edges">
                {layout.edges.map((e) => (
                  <g key={`${e.from}>${e.to}`} className="plan-edge" data-tone={e.tone} data-edge={`${e.from}>${e.to}`}>
                    <path d={e.path} vectorEffect="non-scaling-stroke" />
                    <path d={e.head} vectorEffect="non-scaling-stroke" />
                  </g>
                ))}
              </svg>
              {cols.map((c, ci) => (
                <span key={c.wave} className="plan-wave-head" style={at({ x: layout.headers[ci]!.x })} data-testid="team-plan-wave">
                  <span className="plan-wave-title">Wave {c.wave}</span>
                  <span className="t-meta">{c.done} of {c.tiles.length} · {euro(c.costEUR)}</span>
                </span>
              ))}
              {cols.map((c, ci) => c.tiles.map((t, ri) => {
                const box = layout.tiles.find((b) => b.key === t.key)!;
                const label = TILE_LABEL[t.tone];
                const why = t.tone === "blocked" && t.blockedBy.length ? ` · ${t.blockedBy.map(nameOf).join(", ")} failed` : t.tone === "waiting" ? ` · after ${t.deps.length} ${t.deps.length === 1 ? "step" : "steps"}` : "";
                const tip = `${t.title} · ${t.agent} · ${label}${t.runID ? " (Enter opens the run)" : ""}`;
                const body = (
                  <>
                    <span className="plan-tile-title">{t.title}</span>
                    <span className="plan-tile-who t-desc">{t.agent}{t.role && t.role.toLowerCase() !== t.agent.toLowerCase() ? <span className="plan-tile-role"> · {cap(t.role)}</span> : null}</span>
                    <span className="plan-tile-foot">
                      <span className={DOT[t.tone]} aria-hidden="true" />
                      <span className="t-meta plan-tile-state">{label}{why}</span>
                      {t.costEUR ? <span className="t-meta plan-tile-cost">{euro(t.costEUR)}</span> : null}
                    </span>
                  </>
                );
                const common = { className: "plan-tile", "data-tile": t.key, "data-tone": t.tone, style: at({ x: box.x, y: box.y }), title: tip, tabIndex: ci === focus.col && ri === focus.row ? 0 : -1, onFocus: () => setCursor({ col: ci, row: ri }) };
                return t.runID
                  ? <a key={t.key} {...common} href={"#" + routeToHash({ name: "agent", id: t.runID })} onClick={open(t)} aria-label={`${t.title}, ${t.agent}, ${label}${why}`}>{body}</a>
                  : <div key={t.key} {...common} aria-label={`${t.title}, ${t.agent}, ${label}`}>{body}</div>;
              }))}
            </div>
          </div>
        </section>
      ) : null}

      <BasedHints testID="team-keys" hints={[
        { keys: "J / K", label: "move" }, { keys: "Enter", label: "graph, open run" }, { keys: "H / L", label: "waves" }, { keys: "Esc", label: "back to plans" },
        ...(canStart ? [{ keys: "Mod+Enter", label: "start" }] : retry.length ? [{ keys: "Shift+R", label: "retry" }] : canCancel ? [{ keys: "Shift+Backspace", label: "cancel" }] : []),
        { keys: "1–5", label: "switch tab" },
      ]} />
      <BasedConfirm open={cancelling} onClose={() => setCancelling(false)} title={`Cancel ${row?.name ?? "plan"}?`}
        description="Steps that wait or run stop now. Finished steps keep their results." actionLabel="Cancel plan"
        onConfirm={cancel} />
    </section>
  );
}
