// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Runs (Elija 11.12.2026, Vorbild Orcas Agent Dashboard, nur das Verhalten): alle Läufe der Agenten als
// Board – Needs you · Working · Done · Failed. Jede Karte zeigt Agent, Titel, den letzten Stand und woher der Lauf
// kommt; nur „Needs you“ und „Failed“ sind eingefärbt (Farbe heißt „schau hier hin“), ein arbeitender Lauf trägt den
// Marker-Strich. Oben Suche (⌘F) und Agent-Filter. Das Board ist ein Tab-Stopp: H/L wechseln die Spalte, J/K die
// Karte, Enter öffnet den Lauf, R startet einen gescheiterten neu, ⇧⌫ hält einen offenen an. Gerechnet in ./board.ts.
import type { AgentSnapshot } from "@based/brain";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedButton, BasedEmpty, BasedField, BasedPicker } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { routeToHash, type Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { boardColumns, boardStart, canRetry, canStop, columnCount, moveOnBoard, unreadIn, bulkOf, type BoardCard, type BoardCursor } from "./board.js";
import { agentRows } from "./model.js";
import { idleFocus } from "../shell/idleFocus.js";

const ALL = "all";
const euro = (n: number) => `€${n.toFixed(2)}`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DOT: Record<BoardCard["status"], string> = {
  running: "dot agent plan-dot-running", queued: "dot", needsYou: "dot error-dot", done: "dot synced-dot", failed: "dot error-dot", cancelled: "dot",
};

export interface RunsBoardProps {
  client: StoreClient;
  snap: AgentSnapshot | undefined;
  now: number;
  onNavigate: (r: Route) => void;
  /** Leeres Board: „Assign task“ fokussiert die Eingabe in Agents. */
  onAssign: () => void;
  /** Tastenleiste: Reiter wechseln („1–7“). */
  tabKeys: string;
}

export function RunsBoard({ client, snap, now, onNavigate, onAssign, tabKeys }: RunsBoardProps) {
  const [query, setQuery] = useState("");
  const [agentID, setAgentID] = useState(ALL);
  const [cursor, setCursor] = useState<BoardCursor>();
  const [error, setError] = useState<string>();
  const [inBoard, setInBoard] = useState(false);
  /** Mehrfachauswahl (Vorbild Orca): X oder ⌘-Klick nimmt eine Karte dazu; die Leiste darunter wirkt auf alle. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const board = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const cols = useMemo(() => (snap ? boardColumns(snap, now, { query, ...(agentID === ALL ? {} : { agentID }) }) : []), [snap, now, query, agentID]);
  const sizes = cols.map((c) => c.cards.length);
  const agents = useMemo(() => (snap ? agentRows(snap, now) : []), [snap, now]);
  const total = cols.reduce((n, c) => n + c.total, 0);
  // Die Auswahl hängt am Lauf, nicht an der Stelle: wechselt ein Lauf die Spalte (wird fertig), bleibt er gewählt
  const chosen = useRef<string | undefined>(undefined);
  const at = cursor && cols[cursor.col]?.cards[cursor.row] ? cursor : boardStart(sizes);
  const selected = at ? cols[at.col]?.cards[at.row] : undefined;
  const allCards = cols.flatMap((c) => c.cards);
  const pickedCards = allCards.filter((c) => picked.has(c.runID));
  const bulk = bulkOf(pickedCards);
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const focusCard = useCallback((c: BoardCursor) => {
    setCursor(c);
    const id = cols[c.col]?.cards[c.row]?.runID;
    chosen.current = id;
    const el = id ? board.current?.querySelector<HTMLElement>(`[data-run="${CSS.escape(id)}"]`) : null;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [cols]);

  // Läufe wandern zwischen den Spalten: den gewählten wiederfinden
  useEffect(() => {
    const id = chosen.current;
    if (!id) return;
    for (let col = 0; col < cols.length; col++) {
      const row = cols[col]!.cards.findIndex((c) => c.runID === id);
      if (row >= 0) {
        if (cursor?.col !== col || cursor.row !== row) setCursor({ col, row });
        // Die Karte steht jetzt in einer anderen Spalte (neu gezeichnet): der Fokus geht mit, wenn er nirgends sonst ist
        const doc = board.current?.ownerDocument;
        if (doc && idleFocus(doc.activeElement)) board.current?.querySelector<HTMLElement>(`[data-run="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
        return;
      }
    }
  }, [cols]);
  // Der Reiter ist offen: das Board hat den Fokus, damit die Tasten sofort wirken
  const hasCards = sizes.some((n) => n > 0);
  useEffect(() => { if (hasCards) { const s = boardStart(sizes); if (s) focusCard(s); } }, [hasCards]);

  const act = (f: () => Promise<unknown>) => { setError(undefined); f().catch((e: unknown) => setError(message(e))); };
  const retry = (c: BoardCard) => act(() => client.agents({ op: "retryRun", id: c.runID, attempt: c.attempt ?? 0 }));
  const stop = (c: BoardCard) => act(async () => {
    tasksRuntime(client).agents.cancel(c.runID);
    await client.agents({ op: "updateRun", id: c.runID, patch: { status: "cancelled", lease: null } });
  });
  // Öffnen liest die Benachrichtigungen zum Lauf (Vorbild Orca: angesehen = gelesen)
  const retryAll = (list: readonly BoardCard[]) => act(async () => { for (const c of list) await client.agents({ op: "retryRun", id: c.runID, attempt: c.attempt ?? 0 }); setPicked(new Set()); });
  const stopAll = (list: readonly BoardCard[]) => act(async () => {
    for (const c of list) { tasksRuntime(client).agents.cancel(c.runID); await client.agents({ op: "updateRun", id: c.runID, patch: { status: "cancelled", lease: null } }); }
    setPicked(new Set());
  });
  const readAll = (ids: readonly string[]) => act(async () => { await client.agents({ op: "inboxSeen", ids: [...ids] }); setPicked(new Set()); });
  const open = (c: BoardCard) => {
    if (c.unread.length) void client.agents({ op: "inboxSeen", ids: c.unread }).catch(() => undefined);
    onNavigate({ name: "agent", id: c.runID });
  };
  // Agent stumm (Vorbild Orca): „fertig“/„gescheitert“ dieses Agenten melden sich nicht mehr; „braucht dich“ schon
  const muted = agentID !== ALL && (snap?.inboxPrefs?.mutedAgents ?? []).includes(agentID);
  const agentLabel = agents.find((a) => a.id === agentID)?.name ?? "agent";
  const toggleMute = () => { if (agentID !== ALL) act(() => client.agents({ op: "inboxMuteAgent", agentID, muted: !muted })); };

  // ⌘F sucht (wie Orcas Feed-Filter); im Suchfeld führen Esc und ↓ zurück aufs Board
  const keyState = { selected, retry, stop, toggleMute, filtered: agentID !== ALL, bulk, picking: picked.size > 0, retryAll, stopAll, togglePick, clearPicks: () => setPicked(new Set()), toBoard: () => { const s = at ?? boardStart(sizes); if (s) focusCard(s); return !!s; } };
  const ref = useRef(keyState);
  ref.current = keyState;
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); search.current?.focus(); search.current?.select(); return; }
      if (e.repeat || e.metaKey || e.ctrlKey || ownsPlainKeys(e.target)) return;
      const o = ref.current;
      // Nach einem Klick in die Leiste steht der Fokus noch dort: H/J/K/L holen ihn aufs Board (dort bewegt onBoardKey).
      if (/^[hjkl]$/.test(e.key) && !e.isComposing) { if (o.toBoard()) e.preventDefault(); return; }
      if (!e.shiftKey && e.key === "m" && o.filtered) { e.preventDefault(); o.toggleMute(); return; }
      // Mehrfachauswahl: R und ⇧⌫ wirken auf alle gewählten, Esc hebt die Auswahl auf
      if (o.picking) {
        if (e.key === "Escape") { e.preventDefault(); o.clearPicks(); return; }
        if (!e.shiftKey && e.key === "r" && o.bulk.retry.length) { e.preventDefault(); o.retryAll(o.bulk.retry); return; }
        if (e.shiftKey && e.key === "Backspace" && o.bulk.stop.length) { e.preventDefault(); o.stopAll(o.bulk.stop); return; }
      }
      const c = o.selected;
      if (!c) return;
      if (!e.shiftKey && e.key === "r" && canRetry(c)) { e.preventDefault(); ref.current.retry(c); }
      else if (e.shiftKey && e.key === "Backspace" && canStop(c)) { e.preventDefault(); ref.current.stop(c); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paneActive]);

  const onBoardKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !at) return;
    if (e.key === "Enter" && selected && (e.target as HTMLElement).dataset.run) { e.preventDefault(); open(selected); return; }
    if (e.key === "x" && selected) { e.preventDefault(); e.stopPropagation(); togglePick(selected.runID); return; }
    const next = moveOnBoard(sizes, at, e.key);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusCard(next);
  };
  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" || e.key === "ArrowDown") {
      const s = at ?? boardStart(sizes);
      if (s) { e.preventDefault(); focusCard(s); }
    }
  };
  const click = (c: BoardCard) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0) return;
    // ⌘-Klick nimmt die Karte zur Auswahl dazu (Vorbild Orca), statt sie zu öffnen
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); togglePick(c.runID); return; }
    if (e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(c);
  };

  if (!snap) return null;
  if (!snap.runs.some((r) => r.data.kind !== "chat" && r.data.kind !== "request")) {
    return (
      <>
        <BasedEmpty icon={<Icon name="agent" />} title="No runs yet" description="Every task an agent works on shows up here: what needs you, what runs, what is done and what failed." testID="team-runs-empty"
          action={{ label: "Assign task", onClick: onAssign }} />
        <AreaKeys testID="team-keys" hints={[{ keys: tabKeys, label: "switch tab" }]} />
      </>
    );
  }

  return (
    <section className="runs" aria-label="Runs" data-testid="team-runs">
      <div className="runs-bar">
        <span className="runs-search">
          <BasedField label="Search runs" labelHidden type="search" value={query} onChange={setQuery} placeholder="Search title, agent or result" inputRef={search} onKeyDown={onSearchKey} />
        </span>
        <BasedPicker label="Agent" options={[{ id: ALL, label: "All agents" }, ...agents.map((a) => ({ id: a.id, label: a.name }))]} value={agentID} onChange={setAgentID} defaultValue={ALL} testID="team-runs-agent" />
        {agentID !== ALL ? <BasedButton label={muted ? `Unmute ${agentLabel}` : `Mute ${agentLabel}`} variant="ghost" keys="M" onClick={toggleMute} /> : null}
        {query || agentID !== ALL ? <span className="t-meta runs-found" data-testid="team-runs-found">{total} {total === 1 ? "run" : "runs"}</span> : null}
        {/* Aktionen der gewählten Karte stehen fest rechts in der Leiste, nicht unter dem Board (22.12.2026). */}
        {picked.size ? (
          <span className="runs-selected" data-testid="team-runs-bulk">
            <span className="t-desc runs-selected-text">{picked.size} selected</span>
            {bulk.unread.length ? <BasedButton label="Mark read" variant="ghost" onClick={() => readAll(bulk.unread)} /> : null}
            {bulk.retry.length ? <BasedButton label={`Retry ${bulk.retry.length}`} keys="R" onClick={() => retryAll(bulk.retry)} /> : null}
            {bulk.stop.length ? <BasedButton label={`Stop ${bulk.stop.length}`} variant="danger" keys="Shift+Backspace" onClick={() => stopAll(bulk.stop)} /> : null}
            <BasedButton label="Clear" variant="ghost" keys="Esc" onClick={() => setPicked(new Set())} />
          </span>
        ) : selected && (canRetry(selected) || canStop(selected)) ? (
          <span className="runs-selected" data-testid="team-runs-selected">
            <span className="t-desc runs-selected-text">{selected.title}</span>
            {canRetry(selected) ? <BasedButton label="Retry" keys="R" ariaLabel={`Retry ${selected.title}`} onClick={() => retry(selected)} /> : null}
            {canStop(selected) ? <BasedButton label="Stop" variant="danger" keys="Shift+Backspace" ariaLabel={`Stop ${selected.title}`} onClick={() => stop(selected)} /> : null}
          </span>
        ) : null}
      </div>
      {error ? <p className="t-desc plan-error" role="alert">{error}</p> : null}
      <div className="runs-board" ref={board} role="group" aria-label="Runs by state" data-arrow-nav="off" onKeyDown={onBoardKey}
        onFocus={() => setInBoard(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setInBoard(false); }} data-testid="team-runs-board">
        {cols.map((col, ci) => (
          <section key={col.id} className="runs-col" aria-label={`${col.label}: ${col.total}`} data-col={col.id} data-testid={`team-runs-${col.id}`}>
            <header className="runs-col-head">
              <span className="runs-col-title">{col.label}</span>
              <span className="t-meta">{columnCount(col)}{unreadIn(col) ? <span className="runs-col-new"> · {unreadIn(col)} new</span> : null}</span>
            </header>
            {col.cards.length === 0 ? <p className="t-meta runs-col-empty">{query || agentID !== ALL ? "No match." : col.empty}</p> : null}
            {col.cards.map((c, ri) => {
              const isAt = at?.col === ci && at.row === ri;
              return (
                <a key={c.runID} className="runs-card" data-run={c.runID} data-status={c.status} data-unread={c.unread.length ? "" : undefined} data-picked={picked.has(c.runID) ? "" : undefined} aria-selected={picked.has(c.runID)} href={"#" + routeToHash({ name: "agent", id: c.runID })} onClick={click(c)}
                  tabIndex={isAt ? 0 : -1} onFocus={() => { chosen.current = c.runID; setCursor({ col: ci, row: ri }); }} aria-current={isAt && inBoard ? "true" : undefined}
                  aria-label={`${c.unread.length ? "New: " : ""}${c.title}, ${c.agent}, ${c.state}${c.preview ? `. ${c.preview}` : ""}`} title={`${c.title} · ${c.agent} (Enter opens the run)`}>
                  <span className="runs-card-who t-desc"><span className={DOT[c.status]} aria-hidden="true" /><span className="runs-card-agent">{c.agent}</span>{c.unread.length ? <span className="runs-card-new" title="New" aria-hidden="true" /> : null}</span>
                  <span className="runs-card-title">{c.title}</span>
                  {c.preview ? <span className="runs-card-preview t-desc">{c.preview}</span> : null}
                  <span className="runs-card-foot">
                    <span className="t-meta runs-card-state">{c.state}{c.origin ? ` · ${c.origin}` : ""}</span>
                    {c.costEUR ? <span className="t-meta runs-card-cost">{euro(c.costEUR)}</span> : null}
                  </span>
                </a>
              );
            })}
          </section>
        ))}
      </div>
      {/* Höchstens sechs Tasten: bewegen, Spalte, öffnen, die eine Aktion der Karte, Suche, Reiter */}
      <AreaKeys testID="team-keys" hints={[
        { keys: "H / J / K / L", label: "move" }, { keys: "Enter", label: "open" }, { keys: "X", label: "select" },
        ...(picked.size ? [] : selected && canRetry(selected) ? [{ keys: "R", label: "retry" }] : selected && canStop(selected) ? [{ keys: "Shift+Backspace", label: "stop" }] : []),
        { keys: "Mod+F", label: "search" }, { keys: tabKeys, label: "switch tab" },
      ].slice(0, 6)} />
    </section>
  );
}
