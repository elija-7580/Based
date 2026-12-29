// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Plans (Agenten-Graph, 11.12.2026): oben die Pläne als Auswahlliste (j/k, Enter springt in den Graphen),
// darunter der gewählte Plan als Graph – Spalten = Wellen mit Kopf „Wave N“ und Kosten, Kacheln = Schritte mit Agent,
// Rolle, Stand und Kosten, Pfeile = Abhängigkeiten (SVG, ohne Bibliothek; Lage aus ./planGraph.ts). Ein Klick oder
// Enter auf eine Kachel öffnet den Lauf. Aktionen des Plans mit Tastenkappe: Start (⌘↵), Cancel (⇧⌫), Retry (⇧R),
// Budget (B; ist es aufgebraucht, steht ein Hinweis mit „Raise budget“ im Plan) und Delete (⌘⌫, mit Rückfrage).
// „New plan“ (N) sitzt im Kopf des Bereichs (TeamScreen, Dialog in ./PlanForms.tsx).
import { ProjectWorkflows } from "./ProjectWorkflows.js";
import { AcceptanceChecks } from "./AcceptanceChecks.js";
import { EmptyDesk } from "../screens/Desk.js";
import { runUndoable } from "../shell/pageUndo.js";
import { circleOf, StatusCircle } from "@based/ui";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { reviewRun } from "./runReview.js";
import type { AgentSnapshot } from "@based/brain";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedButton, BasedConfirm, BasedEmpty, BasedIconButton } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { Icon } from "../icons.js";
import { focusLater } from "../shell/lateFocus.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { useListKeys } from "../shell/listKeys.js";
import { routeToHash, type Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { BudgetForm, PlanStepsForm } from "./PlanForms.js";
import { TAB_KEYS } from "./tabs.js";
import { fitTileW, GRID, wavesInView, graphStart, layoutGraph, moveInGraph, planBudgetView, planColumns, planDeletable, planRows, raisedBudget, retryable, TILE_LABEL, type PlanRow, type PlanTile } from "./planGraph.js";

const euro = (n: number) => `€${n.toFixed(2)}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Positionen und Maße in Rastereinheiten; die Stile rechnen sie mit `--space-1` um. */
const at = (v: Record<string, number>) => Object.fromEntries(Object.entries(v).map(([k, n]) => [`--${k}`, n])) as CSSProperties;


export interface PlansViewProps {
  client: StoreClient;
  snap: AgentSnapshot | undefined;
  /** Plan aus der Adresse (#team-plan-<id>). */
  planID?: string | undefined;
  /** Seitentitel (Kontext-Paket des Projekts). */
  titles: ReadonlyMap<string, string>;
  onNavigate: (r: Route) => void;
  /** „New plan“ (Dialog im Kopf des Bereichs). */
  onNewPlan: () => void;
  readOnly?: boolean | undefined;
}

export function PlansView({ client, snap, planID, titles, onNavigate, onNewPlan, readOnly = false }: PlansViewProps) {
  const rows = useMemo(() => (snap ? planRows(snap) : []), [snap]);
  const list = useRef<HTMLUListElement>(null);
  const graph = useRef<HTMLDivElement>(null);
  const [place, setCursor] = useState<{ col: number; row: number }>();
  const [error, setError] = useState<string>();
  /** Rückfragen gelten dem Plan, für den sie gestellt wurden, nicht dem, der gerade gewählt ist. */
  const [cancelling, setCancelling] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  /** Budget-Dialog: Vorbelegung (bei „Raise budget“ ein Vorschlag). */
  const [budgets, setBudgets] = useState<ReadonlyMap<string, { initial: number | undefined }>>(new Map());
  /** Schritte eines Entwurfs bearbeiten (E, Codex-Review F17). */
  const [steps, setSteps] = useState<readonly string[]>([]);
  /** Der Graph hat den Fokus: die Tastenleiste zeigt seine Tasten. */
  const [inGraph, setInGraph] = useState(false);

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
    // ein neuer Plan („New plan“): die Liste hat den Fokus, sobald der Dialog zu ist
    return focusLater(() => list.current?.focus({ preventScroll: true }), 200);
  }, [planID, setIndex]);
  // Der Reiter ist offen: die Liste hat den Fokus, damit j/k sofort wirken
  const hasRows = rows.length > 0;
  useEffect(() => { if (hasRows) list.current?.focus({ preventScroll: true }); }, [hasRows]);

  // Ordnet sich die Liste neu, meint die alte Zeilennummer ein Bild lang einen fremden Plan: das schlösse ein offenes
  // Formular samt Text (Prüfung 26.12.2026, C05-2). Bis der Index stimmt, gilt der gewählte Plan.
  const moved = useRef(keys.index);
  const stays = moved.current === keys.index ? rows.find((r) => r.id === chosen.current) : undefined;
  useEffect(() => { moved.current = keys.index; }, [keys.index]);
  const row = stays ?? rows[keys.index] ?? rows[0];
  const plan = row ? snap?.plans?.find((p) => p.id === row.id) : undefined;
  const cols = useMemo(() => (plan && snap ? planColumns(plan.data, snap.runs, snap.agents ?? []) : []), [plan, snap]);
  // Nach „Edit steps“ kann die Kachel weg sein: dann gilt wieder der Anfang (Astra Runde 2, E5-027).
  const cursor = place && cols[place.col]?.tiles[place.row] ? place : undefined;
  // Platz der Fläche in Rastereinheiten: danach richtet sich die Breite der Kacheln und welche Wellen zu sehen sind.
  const phone = useIsPhone();
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState<{ room: number; left: number }>();
  useEffect(() => {
    if (!pane || phone) { setView(undefined); return; }
    const measure = () => {
      const unit = pane.querySelector<HTMLElement>(".plan-graph")!.offsetHeight / layoutRef.current.height || 4;
      const pad = Number.parseFloat(getComputedStyle(pane).paddingLeft) * 2 || 0;
      const next = { room: Math.floor((pane.clientWidth - pad) / unit), left: Math.round(pane.scrollLeft / unit) };
      setView((v) => (v?.room === next.room && v.left === next.left ? v : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    pane.addEventListener("scroll", measure, { passive: true });
    return () => { observer.disconnect(); pane.removeEventListener("scroll", measure); };
  }, [pane, phone]);
  const tileW = fitTileW(cols.length, view?.room);
  const layout = useMemo(() => layoutGraph(cols, tileW), [cols, tileW]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const waves = view && layout.width > view.room ? wavesInView(cols.length, tileW, view.left, view.room) : undefined;
  const showWave = (i: number) => {
    const step = pane && layout.width ? (tileW + GRID.colGap) * (pane.querySelector<HTMLElement>(".plan-graph")!.offsetWidth / layout.width) : 0;
    pane?.scrollTo({ left: i * step });
  };
  const retry = useMemo(() => (plan && !readOnly ? retryable(plan.data, cols).flatMap(tile => {
    const info = reviewRun(snap, tile.runID);
    return info?.retry ? [info] : [];
  }) : []), [plan, cols, snap, readOnly]);
  const cancellable = (r: PlanRow) => r.status !== "done" && snap?.plans?.find((p) => p.id === r.id)?.data.status === "started";
  const canStart = !readOnly && row?.status === "draft";
  const canCancel = !readOnly && !!row && cancellable(row);
  // ein gescheiterter Plan, der noch läuft, wird erst abgebrochen (eine Aktion mit Folgen zur Zeit)
  const deletable = (r: PlanRow) => planDeletable(r.status) && !cancellable(r);
  const canDelete = !readOnly && !!row && deletable(row);
  // Verschwindet der Plan inzwischen oder ändert sich sein Stand, schließt sich die Rückfrage.
  const toCancel = rows.find((r) => r.id === cancelling && cancellable(r));
  const toDelete = rows.find((r) => r.id === deleting && deletable(r));
  useEffect(() => {
    if (cancelling && !toCancel) setCancelling(undefined);
    if (deleting && !toDelete) setDeleting(undefined);
  }, [cancelling, toCancel, deleting, toDelete]);
  const budget = useMemo(() => (plan && snap ? planBudgetView(plan, snap.runs) : undefined), [plan, snap]);
  const project = plan?.data.projectID ? snap?.projects.find((p) => p.id === plan.data.projectID) : undefined;
  const contextPages = (project?.data.contextPages ?? []).map((id) => titles.get(id)).filter((t): t is string => t !== undefined);
  useEffect(() => { setCursor(undefined); setError(undefined); }, [row?.id]);
  // Das Formular gehört seinem Plan: Bei einem anderen ist es nur verdeckt und steht beim Zurückkommen wieder da (E5-008).
  const planOf = (id: string) => snap?.plans?.find((p) => p.id === id);
  const stepping = !!row && steps.includes(row.id);
  const budgeting = row ? budgets.get(row.id) : undefined;
  const setStepping = (id: string, on: boolean) => setSteps((all) => (on ? [...all.filter((x) => x !== id), id] : all.filter((x) => x !== id)));
  const setBudgeting = (id: string, open: { initial: number | undefined } | undefined) => setBudgets((all) => { const next = new Map(all); if (open) next.set(id, open); else next.delete(id); return next; });

  const focusTile = useCallback((c: { col: number; row: number }) => {
    setCursor(c);
    const key = cols[c.col]?.tiles[c.row]?.key;
    const el = key ? graph.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(key)}"]`) : null;
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cols]);
  const focusGraph = () => { if (cols.length) focusTile(cursor ?? graphStart(cols)); };

  // Der zweite Tastendruck kommt an, bevor der Knopf gesperrt gezeichnet ist (E5-018).
  const pending = useRef(false);
  const act = (f: () => Promise<unknown>) => {
    if (pending.current) return;
    pending.current = true;
    setError(undefined);
    setBusy(true);
    f().catch((e: unknown) => setError(message(e))).finally(() => { pending.current = false; setBusy(false); });
  };
  const start = () => { if (plan && canStart) act(() => client.agents({ op: "startPlan", id: plan.id })); };
  const cancel = () => {
    const plan = toCancel && snap?.plans?.find((p) => p.id === toCancel.id);
    setCancelling(undefined);
    if (!plan || !snap) return;
    // Läufe, die in diesem Tab arbeiten, sofort anhalten; den Rest bricht der Store ab
    const rt = tasksRuntime(client);
    for (const t of planColumns(plan.data, snap.runs, snap.agents ?? []).flatMap((c) => c.tiles)) if (t.runID && t.status === "running") rt.agents.cancel(t.runID);
    act(() => client.agents({ op: "cancelPlan", id: plan.id }));
  };
  // Nach einem Dialog zurück in die Liste – erst wenn der Dialog seinen Fokus zurückgegeben hat
  const focusListSoon = () => { focusLater(() => list.current?.focus({ preventScroll: true }), 200); };
  const askBudget = () => { if (plan && budget && !readOnly) setBudgeting(plan.id, { initial: budget.notice === "stop" ? raisedBudget(budget.spentEUR, budget.budgetEUR) : budget.budgetEUR }); };
  const remove = async () => {
    const plan = toDelete;
    if (!plan) return;
    // danach den Nachbarn wählen (darunter, sonst darüber)
    const i = rows.indexOf(plan), next = rows[i + 1]?.id ?? rows[i - 1]?.id;
    const was = chosen.current;
    if (was === plan.id) chosen.current = next;
    try { await runUndoable(client, { op: "agents", q: { op: "deletePlan", id: plan.id } }, `Deleted ${plan.name || "plan"}`); } catch (e) { chosen.current = was; setError(message(e)); }
    focusListSoon();
  };
  const retryAll = () => { if (retry.length) act(async () => {
    // Jeder Schritt bekommt seinen Versuch; was nicht ging, steht mit Grund da (E5-019).
    const failed: string[] = [];
    for (const t of retry) await client.agents({ op: "retryRun", id: t.id, attempt: t.attempt }).catch((e: unknown) => {
      failed.push(`${cols.flatMap((c) => c.tiles).find((x) => x.runID === t.id)?.title ?? "Step"}: ${message(e)}`);
    });
    if (failed.length) throw new Error(retry.length === 1 ? failed[0]!.replace(/^.*?: /, "") : `${failed.length} of ${retry.length} steps could not be retried. ${failed.join(" · ")}`);
  }); };

  // Tasten des Plans, solange der Reiter offen ist und niemand tippt: ⌘↵ Start, ⇧⌫ Cancel, ⇧R Retry, B Budget, ⌘⌫ Delete
  const canEdit = !readOnly && plan?.data.status === "draft" && !plan.data.workflow;
  const keyState = { start, ask: () => setCancelling(row?.id), retryAll, askBudget, askDelete: () => setDeleting(row?.id), askSteps: () => { if (row) setStepping(row.id, true); }, canStart, canCancel, canDelete, canEdit, hasPlan: !!plan && !readOnly, retry: retry.length };
  const ref = useRef(keyState);
  ref.current = keyState;
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.altKey || ownsPlainKeys(e.target) || (e.target as Element).closest?.(".based-form")) return;
      const o = ref.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key === "Enter" && o.canStart) { e.preventDefault(); o.start(); }
      else if (!mod && e.shiftKey && e.key === "Backspace" && o.canCancel) { e.preventDefault(); o.ask(); }
      else if (!mod && e.shiftKey && (e.key === "R" || e.key === "r") && o.retry) { e.preventDefault(); o.retryAll(); }
      else if (!mod && !e.shiftKey && e.key === "b" && o.hasPlan) { e.preventDefault(); o.askBudget(); }
      else if (!mod && !e.shiftKey && e.key === ACTION_KEYS.edit && o.canEdit) { e.preventDefault(); o.askSteps(); }
      else if (mod && !e.shiftKey && e.key === "Backspace" && o.canDelete) { e.preventDefault(); o.askDelete(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paneActive]);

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
      {!readOnly && <ProjectWorkflows client={client} snap={snap} onNavigate={onNavigate} />}
      <BasedEmpty figure={<EmptyDesk area="projects" />} title="No plans yet" testID="team-plans-empty"
        description="A plan splits a goal into steps for several agents, in waves. The main agent makes one when you ask for bigger work, or any agent with the create_plan tool."
        {...(readOnly ? {} : { action: { label: "New plan", onClick: onNewPlan } })} /* die Kappe N trägt der Knopf im Kopf – eine Taste, eine Kappe */ secondary={{ label: "Ask the main agent", onClick: () => onNavigate({ name: "chat", id: "main" }) }} />
      <AreaKeys testID="team-keys" hints={[{ keys: "N", label: "new plan" }, { keys: TAB_KEYS, label: "switch tab" }]} />
      </>
    );
  }

  const filling = stepping || !!budgeting;
  const nameOf = (key: string) => cols.flatMap((c) => c.tiles).find((t) => t.key === key)?.title ?? key;
  const focus = cursor ?? graphStart(cols);
  return (
    <section className="plans" aria-label="Plans" data-testid="team-plans">
      <ul className="plan-list" data-has-selected={rows[keys.index] ? "" : undefined} role="listbox" aria-label="Plans" ref={list} {...keys.props} data-testid="team-plan-list">
        {rows.map((r, i) => (
          <li key={r.id} className="plan-row" role="option" aria-selected={i === keys.index} data-status={r.status} onClick={() => { setIndex(i); list.current?.focus(); }}>
            <StatusCircle state={circleOf(r.status)} />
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
            {filling || readOnly ? null : <span className="plan-actions">
              {canDelete ? <BasedButton label="Delete plan" variant="danger" keys="Mod+Backspace" onClick={() => setDeleting(row.id)} disabled={busy} /> : null}
              {canEdit ? <BasedButton label="Edit steps" keys={ACTION_KEYS.edit} onClick={() => setStepping(row.id, true)} disabled={busy} /> : null}
              {budget?.notice === "stop" ? null /* „Raise budget“ im Hinweis trägt B */ : <BasedButton label="Set budget" keys="B" onClick={askBudget} disabled={busy} />}
              {retry.length ? <BasedButton label={retry.length === 1 ? "Retry" : `Retry ${retry.length}`} keys="Shift+R" onClick={retryAll} disabled={busy} /> : null}
              {canCancel ? <BasedButton label="Cancel plan" variant="danger" keys="Shift+Backspace" onClick={() => setCancelling(row.id)} disabled={busy} /> : null}
              {canStart ? <BasedButton label="Start" variant="primary" keys="Mod+Enter" onClick={start} busy={busy} /> : null}
            </span>}
          </header>
          {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
          {budget?.notice === "stop" ? (
            <p className="plan-notice" data-level="stop" role="status" data-testid="team-plan-budget-notice">
              <StatusCircle state="needs" />
              <span className="plan-notice-text"><strong>Budget used up</strong> – {budget.waiting} {budget.waiting === 1 ? "step waits" : "steps wait"}. {euro(budget.spentEUR)} of {euro(budget.budgetEUR ?? 0)} spent.</span>
              {readOnly ? null : <BasedButton label="Raise budget" keys="B" onClick={askBudget} disabled={busy} />}
            </p>
          ) : budget?.notice === "low" ? (
            <p className="plan-notice" data-level="low" role="status" data-testid="team-plan-budget-notice">
              <StatusCircle state="open" />
              <span className="plan-notice-text"><strong>Budget almost used</strong> – {euro(budget.spentEUR)} of {euro(budget.budgetEUR ?? 0)}. The next steps run on the low model.</span>
            </p>
          ) : null}
          {project ? (
            <p className="t-meta plan-context" data-testid="team-plan-context" title={contextPages.join(", ")}>
              Project {project.name}{contextPages.length ? ` · Context: ${contextPages.join(", ")}` : " · No context pages"}
            </p>
          ) : null}
          {!readOnly && !filling && <ProjectWorkflows key={"workflow-" + plan.id} plan={plan} snap={snap} client={client} onNavigate={onNavigate} />}
          {!readOnly && !filling && <AcceptanceChecks key={plan.id} client={client} planID={plan.id} />}
          {[...budgets].map(([id, open]) => {
            const p = planOf(id);
            return p ? <div key={id} hidden={id !== plan.id}><BudgetForm client={client} planID={id} spentEUR={planBudgetView(p, snap.runs).spentEUR} initialEUR={open.initial}
              started={p.data.status === "started"} onClose={() => { setBudgeting(id, undefined); focusListSoon(); }} /></div> : null;
          })}
          {steps.map((id) => {
            const p = planOf(id);
            return p ? <div key={id} hidden={id !== plan.id}><PlanStepsForm client={client} snap={snap} plan={{ ...p, name: rows.find((r) => r.id === id)?.name ?? p.name }}
              onClose={() => { setStepping(id, false); focusListSoon(); }} /></div> : null;
          })}
          {stepping ? null : <>
          {waves ? <div className="plan-waves" data-testid="team-plan-waves">
            <span className="t-desc" role="status">{waves.first === waves.last ? `Wave ${waves.first + 1}` : `Waves ${waves.first + 1}–${waves.last + 1}`} of {cols.length}</span>
            <BasedIconButton label="Previous wave" icon={<Icon name="back" size={16} />} disabled={waves.first === 0} onClick={() => showWave(waves.first - 1)} />
            <BasedIconButton label="Next wave" icon={<Icon name="forward" size={16} />} disabled={waves.last === cols.length - 1} onClick={() => showWave(waves.first + 1)} />
          </div> : null}
          <div ref={setPane} className="plan-graph-scroll" onFocus={() => setInGraph(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setInGraph(false); }}>
            <div className="plan-graph" role="group" aria-label={`Graph of ${row.name}: ${cols.length} ${cols.length === 1 ? "wave" : "waves"}, ${row.total} steps`} ref={graph}
              data-arrow-nav="off" onKeyDown={onGraphKey} style={at({ w: layout.width, h: layout.height, tw: tileW, th: GRID.tileH })} data-testid="team-plan-graph">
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
                // Budget aufgebraucht: ein bereiter Schritt wartet aufs Budget, nicht auf den Runner
                const label = budget?.notice === "stop" && t.tone === "queued" ? "Waits for budget" : TILE_LABEL[t.tone];
                const why = t.tone === "blocked" && t.blockedBy.length ? ` · ${t.blockedBy.map(nameOf).join(", ")} failed` : t.tone === "waiting" ? ` · after ${t.deps.length} ${t.deps.length === 1 ? "step" : "steps"}` : "";
                const tip = `${t.title} · ${t.agent} · ${label}${t.runID ? " (Enter opens the run)" : ""}`;
                const body = (
                  <>
                    <span className="plan-tile-title">{t.title}</span>
                    <span className="plan-tile-who t-desc">{t.agent}{t.role && t.role.toLowerCase() !== t.agent.toLowerCase() ? <span className="plan-tile-role"> · {cap(t.role)}</span> : null}</span>
                    <span className="plan-tile-foot">
                      <StatusCircle state={circleOf(t.tone)} size={16} />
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
          </>}
        </section>
      ) : null}

      {/* Höchstens sechs Tasten: in der Liste bewegen, öffnen, die eine Aktion des Stands, Budget, neu, Reiter; im Graphen seine Tasten */}
      <AreaKeys testID="team-keys" hints={[
        ...(inGraph
          ? [{ keys: "H / L", label: "waves" }, { keys: "J / K", label: "steps" }, { keys: "Enter", label: "open run" }, { keys: "Esc", label: "back to plans" }]
          : [{ keys: "J / K", label: "move" }, { keys: "Enter", label: "graph" }]),
        ...(canStart ? [{ keys: "Mod+Enter", label: "start" }, ...(inGraph ? [] : [{ keys: ACTION_KEYS.edit, label: "edit steps" }])]
          : budget?.notice === "stop" ? [{ keys: "B", label: "raise budget" }]
          : retry.length ? [{ keys: "Shift+R", label: "retry" }]
          : canCancel ? [{ keys: "Shift+Backspace", label: "cancel" }]
          : canDelete ? [{ keys: "Mod+Backspace", label: "delete" }] : []),
        ...(budget?.notice === "stop" ? [] : [{ keys: "B", label: "budget" }]),
        ...(inGraph ? [] : [{ keys: "N", label: "new plan" }, { keys: TAB_KEYS, label: "switch tab" }]),
      ].slice(0, 6)} />
      <BasedConfirm open={!!toCancel} onClose={() => setCancelling(undefined)} title={`Cancel ${toCancel?.name ?? "plan"}?`}
        description="Steps that wait or run stop now. Finished steps keep their results." actionLabel="Cancel plan"
        onConfirm={cancel} />
      <BasedConfirm open={!!toDelete} onClose={() => setDeleting(undefined)} title={`Delete ${toDelete?.name ?? "plan"}?`}
        description={toDelete?.status === "draft" ? "The draft and its steps go away. You can undo this." : "The plan goes away. Its runs and their results stay under Recent tasks."} actionLabel="Delete plan"
        onConfirm={remove} />
    </section>
  );
}
