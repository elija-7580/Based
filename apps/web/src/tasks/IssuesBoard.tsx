// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasks → GitHub issues (Elijá, 22.12.2026, Vorbild Multicas Board): New · Needs you · Working · Review · Closed.
// Eine Karte ist ein Issue. Enter öffnet es im Seitenblatt (Ergebnis, Lauf, Schließen), A gibt es einem Agenten,
// O öffnet es auf GitHub. Aktionen der gewählten Karte stehen oben rechts wie bei Runs. Spalten und
// Karten sind dieselben Bausteine wie dort (team.css), gerechnet in ./issues.ts. Nichts hier schreibt ohne einen Klick
// nach GitHub: Schließen geht nur über IssueReview mit eigener Bestätigung.
import { AgentText } from "../components/AgentText.js";
import { untouchedIssue, type AgentSnapshot, type Assignee } from "@based/brain";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { StatusCircle, type CircleState } from "@based/ui";
import { BasedButton, BasedField, BasedMenu, BasedPicker, BasedSheet, BasedFaces } from "@based/ui/astryx";
import { personalIssueIDs } from "../shell/storage.js";
import { useSyncExternalStore, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { openExternal } from "../desktop.js";
import { useNow } from "../home/hooks.js";
import { IssueReview } from "../home/IssueReview.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { idleFocus } from "../shell/idleFocus.js";
import { assignmentOptions } from "../team/assignment.js";
import { boardStart, columnCount, moveOnBoard, type BoardCursor } from "../team/board.js";
import type { StoreClient } from "../worker/client.js";
import { ISSUE_COLUMNS, issueColumns, issueRepos, issueURL, type IssueCard, type IssueColumnID } from "./issues.js";
import { PLAN_HINT, planIssue } from "./planIssue.js";
import "../team/team.css";

const ALL = "all";
/** Kreis im Spaltenkopf: ein Ergebnis zum Ansehen wartet wie eine Frage auf dich. */
const ISSUE_CIRCLE: Record<IssueColumnID, CircleState> = { new: "open", needsYou: "needs", working: "running", review: "needs", closed: "done" };
const labelOf = (c: IssueCard) => ISSUE_COLUMNS.find((x) => x.id === c.column)!.label;

export function IssuesBoard({ client, snap, writable }: { client: StoreClient; snap: AgentSnapshot; writable: boolean }) {
  const personal = useSyncExternalStore(personalIssueIDs.subscribe, personalIssueIDs.get);
  const now = useNow(60_000);
  const [query, setQuery] = useState("");
  const [repo, setRepo] = useState(ALL);
  const [picked, setPicked] = useState<string>();
  const [opened, setOpened] = useState<string>();
  // Je Issue seine Meldung: eine späte zu A steht nicht im Blatt von B (Astra, E2-023).
  const [error, setError] = useState<{ id: string; text: string }>();
  const attempt = useRef(0);
  const board = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const assign = useRef<HTMLSpanElement>(null);
  const repos = useMemo(() => issueRepos(snap.tasks), [snap.tasks]);
  const shownRepo = repos.includes(repo) ? repo : ALL;
  const cols = useMemo(() => issueColumns(snap, now, { personal, query, ...(shownRepo === ALL ? {} : { repo: shownRepo }) }), [snap, now, query, shownRepo, personal]);
  const sizes = cols.map((c) => c.cards.length);
  // Die Auswahl hängt am Issue: wechselt es die Spalte, bleibt es gewählt.
  const at = useMemo<BoardCursor | undefined>(() => {
    for (let col = 0; col < cols.length; col++) {
      const row = cols[col]!.cards.findIndex((c) => c.taskID === picked);
      if (row >= 0) return { col, row };
    }
    return boardStart(cols.map((c) => c.cards.length));
  }, [cols, picked]);
  const selected = at ? cols[at.col]?.cards[at.row] : undefined;
  const cards = cols.flatMap((c) => c.cards);
  const detail = cards.find((c) => c.taskID === opened);
  const detailTask = snap.tasks.find((t) => t.id === opened);
  const adopted = detailTask?.data.personalIssue ?? (!!detail && personal.includes(detail.taskID));
  // Im Blatt steht das ganze Ergebnis, auf der Karte nur seine erste Zeile.
  const result = (detail?.runID ? snap.runs.find((r) => r.id === detail.runID)?.data.result : detailTask?.data.answer) ?? detail?.preview;

  const focusCard = (id: string | undefined) => {
    if (!id) return;
    setPicked(id);
    const el = board.current?.querySelector<HTMLElement>(`[data-issue="${CSS.escape(id)}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const paneActive = useContext(ActivePane);
  const any = sizes.some((n) => n > 0);
  useEffect(() => { if (any && paneActive && idleFocus(document.activeElement)) focusCard(selected?.taskID); }, [any, paneActive]);

  const open = (c: IssueCard) => { setError(undefined); setPicked(c.taskID); setOpened(c.taskID); };
  // Zurück zur Karte, auch wenn sie inzwischen in einer anderen Spalte steht. Wer schon weiter ist, behält seine Auswahl.
  const closeSheet = () => {
    const id = opened;
    setOpened(undefined);
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (idleFocus(now) || now?.closest("[role=dialog], dialog")) focusCard(id);
    });
  };
  const github = (c: IssueCard) => { void openExternal(issueURL(c)); };
  const give = (c: IssueCard, to: Assignee) => {
    const mine = ++attempt.current;
    const say = (text: string) => { if (mine === attempt.current) setError({ id: c.taskID, text }); };
    setError(undefined);
    client.agents<{ duplicate: boolean }>({ op: "assignIssue", id: c.taskID, to }).then((r) => {
      // Je Stand des Issues ein Lauf pro Agent: nicht still nichts tun.
      if (r.duplicate) say(`#${c.number} already went to this agent. Open the run to continue, or choose another agent.`);
    }).catch((e: unknown) => say(`#${c.number} was not assigned. ${e instanceof Error ? e.message : "Try again."}`));
  };
  const targets = (c: IssueCard) => assignmentOptions(snap, "auto", c.title).options.slice(1);
  const assignItems = (c: IssueCard) => targets(c).map((t) => ({
    label: t.label, ...("description" in t && t.description ? { description: t.description } : {}),
    onSelect: () => { const to = assignmentOptions(snap, t.id, c.title).target?.to; if (to) give(c, to); },
  }));
  const canAssign = (c: IssueCard | undefined): c is IssueCard => !!c && writable && c.column !== "closed" && c.column !== "working";

  const live = useRef({ selected, canAssign, github, focusCard, sheet: false });
  live.current = { selected, canAssign, github, focusCard, sheet: !!detail };
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey) return;
      const o = live.current;
      if (e.repeat || e.metaKey || e.ctrlKey || ownsPlainKeys(e.target) || o.sheet || !o.selected || e.isComposing) return;
      // Nach einem Klick in die Leiste steht der Fokus noch dort: H/J/K/L holen ihn aufs Board (dort bewegt onBoardKey).
      if (/^[hjkl]$/.test(e.key)) { e.preventDefault(); o.focusCard(o.selected.taskID); return; }
      if (e.key === "a" && o.canAssign(o.selected)) { e.preventDefault(); assign.current?.querySelector("button")?.click(); }
      else if (e.key === "o") { e.preventDefault(); o.github(o.selected); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paneActive]);

  const onBoardKey = (e: ReactKeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !at) return;
    const next = moveOnBoard(sizes, at, e.key);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    focusCard(cols[next.col]?.cards[next.row]?.taskID);
  };

  return (
    <section className="runs issues" aria-label="GitHub issues" data-testid="issues">
      <div className="runs-bar">
        <span className="runs-search">
          <BasedField label="Search issues" labelHidden type="search" value={query} onChange={setQuery} placeholder="Search title, number or agent" inputRef={search}
            onKeyDown={(e) => { if (e.key === "Escape" || e.key === "ArrowDown") { e.preventDefault(); focusCard(selected?.taskID); } }} />
        </span>
        {repos.length > 1 ? <BasedPicker label="Repository" options={[{ id: ALL, label: "All repositories" }, ...repos.map((r) => ({ id: r, label: r }))]} value={shownRepo} onChange={setRepo} defaultValue={ALL} testID="issues-repo" /> : null}
        {selected ? <span className="runs-selected" data-testid="issues-selected">
          <span className="t-desc runs-selected-text">#{selected.number}</span>
          {/* Das offene Menü gehört zu genau einem Issue: wechselt die Auswahl, schließt es, statt ein anderes zu vergeben. */}
          {canAssign(selected) ? <span ref={assign}><BasedMenu key={selected.taskID} label="Assign" keys={ACTION_KEYS.assign} align="end" items={assignItems(selected)} /></span> : null}
          <BasedButton label="Open on GitHub" variant="ghost" keys="O" onClick={() => github(selected)} />
        </span> : null}
      </div>
      {error && !detail ? <p className="t-desc plan-error" role="alert">{error.text}</p> : null}
      <div className="runs-board" ref={board} role="group" aria-label="Issues by state" data-arrow-nav="off" onKeyDown={onBoardKey}>
        {cols.map((col) => (
          <section key={col.id} className="runs-col" aria-label={`${col.label}: ${col.total}`} data-testid={`issues-${col.id}`}>
            <header className="runs-col-head"><StatusCircle state={ISSUE_CIRCLE[col.id]} size={16} /><span className="runs-col-title">{col.label}</span><span className="t-meta">{columnCount(col)}</span></header>
            {col.cards.length === 0 ? <p className="t-meta runs-col-empty">{query || shownRepo !== ALL ? "No match." : col.empty}</p> : null}
            {col.cards.map((c) => (
              <div key={c.taskID} className="runs-card" role="button" data-issue={c.taskID} data-status={c.failed ? "failed" : c.column === "needsYou" ? "needsYou" : c.column === "working" ? "running" : c.column === "closed" ? "cancelled" : "done"}
                tabIndex={selected?.taskID === c.taskID ? 0 : -1} aria-current={selected?.taskID === c.taskID ? "true" : undefined} aria-label={`${c.repo} #${c.number}: ${c.title}, ${labelOf(c)}, ${c.personalLabel ? c.personalLabel + ", " : ""}${c.state}${c.people.length ? `, ${c.people.join(", ")}` : ""}`}
                onFocus={() => setPicked(c.taskID)} onClick={() => open(c)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); open(c); } }}>
                <span className="t-meta runs-card-who"><span className="runs-card-agent">{repos.length > 1 ? `${c.repo} ` : ""}#{c.number}{c.personalLabel && " · " + c.personalLabel}</span></span>
                {/* Am Handy steht die Karte in einer Zeile: Ohne diese Punkte hieße sie „#131Export button“. */}
                <span className="issue-dot"> · </span>
                <span className="runs-card-title">{c.title}</span>
                <span className="issue-dot"> · </span>
                {c.preview ? <span className="runs-card-preview t-desc">{c.preview}</span> : null}
                <span className="runs-card-foot"><span className="t-meta runs-card-state">{c.state}</span>{c.people.length ? <><span className="issue-dot"> · </span><BasedFaces names={c.people} /></> : null}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <BasedSheet open={!!detail} onClose={closeSheet} title={detail?.title ?? "Issue"} {...(detail ? { subtitle: `${detail.repo} #${detail.number} · ${labelOf(detail)} · ${detail.state}` } : {})} testID="issue-detail">
        {detail && detailTask ? <span className="issue-detail">
          {result ? <AgentText text={result} testID="issue-result" /> : null}
          {detail.people.length ? <span className="t-desc">{detail.column === "working" ? "Working on it: " : "Worked on by "}{detail.people.join(", ")}</span> : <span className="t-desc">Nobody works on this yet.</span>}
          {/* Das Board liegt hinter dem Blatt: die Meldung gehört dorthin, wo geklickt wurde. */}
          {error?.id === detail.taskID ? <span className="t-desc plan-error" role="alert">{error.text}</span> : null}
          <span className="task-actions">
            {canAssign(detail) ? <BasedMenu label="Assign" variant={detail.runID ? "secondary" : "primary"} items={assignItems(detail)} /> : null}
            {writable && detail.column === "new" && untouchedIssue(detailTask.data) ? <BasedButton label="Plan a response" onClick={() => { const id = detail.taskID, mine = ++attempt.current; setError(undefined); planIssue(client, detailTask).catch((e: unknown) => mine === attempt.current && setError({ id, text: e instanceof Error ? e.message : String(e) })); }} /> : null}
            {detail.runID ? <BasedButton label="Open run" onClick={() => { location.hash = "agent-" + detail.runID; }} /> : null}
            {snap.issueRows && !snap.issueRows.some(row => row.taskID === detail.taskID) ? <span className="t-meta">This issue has no linked task.</span> :
              detailTask.data.githubIssue?.assignedToAccount ? <span className="t-meta">Assigned to your GitHub account{adopted && " · Stays in My tasks if reassigned"}</span> :
              <BasedButton label={adopted ? "Remove from my tasks" : "Add to my tasks"} disabled={!writable} onClick={() => {
                setError(undefined);
                void client.agents({ op: "setPersonalIssue", id: detail.taskID, personal: !adopted })
                  .catch(() => setError({ id: detail.taskID, text: "Could not update My tasks. Try again." }));
              }} />}
            <BasedButton label="Open on GitHub" onClick={() => github(detail)} />
          </span>
          {writable && detail.column === "new" && untouchedIssue(detailTask.data) ? <span className="t-meta">{PLAN_HINT}.</span> : null}
          {detail.column === "new" || detail.column === "working" ? null : <IssueReview key={detail.taskID} titled={false} task={detailTask} writable={writable} />}
        </span> : null}
      </BasedSheet>
      <AreaKeys testID="issues-keys" hints={[{ keys: "H / J / K / L", label: "move" }, { keys: "Enter", label: "open" }, ...(canAssign(selected) ? [{ keys: ACTION_KEYS.assign, label: "assign" }] : []), { keys: "O", label: "open on GitHub" }, { keys: ACTION_KEYS.search, label: "search" }]} />
    </section>
  );
}
