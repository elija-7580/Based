// BSD-133 (Mockup v10, AgentV10): Agent-Detail – Klick auf eine laufende Karte. Status, Titel mit Tags, Kennzahlen;
// links Needs you, Ergebnis, Nachfrage, Live-Protokoll, Timeline je Beteiligtem und Schritte (Werkzeug-Aufrufe aus dem
// Transkript); der Pfad steht in der Kopfzeile. Rechts „Who works here“, „Result lands in“ und „Started from“ (die ursprüngliche Auftragskarte). Alles aus den
// Records; Pause gibt es im Kern nicht und fehlt deshalb.
import { useSnapshot } from "../shell/useSnapshot.js";
import { composerDraft } from "../shell/composerDraft.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import { circleOf, StatusCircle } from "@based/ui";
import { ModelName } from "../connections/ConnectionIcon.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { IssueReview } from "./IssueReview.js";
import { reviewRun } from "../team/runReview.js";
import { RunReplies } from "./HomeMailReview.js";
import { WorkspaceAction } from "../components/WorkspaceAction.js";
import { AreaActions } from "../shell/AreaActions.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { causeOf, isRunFinished, runPages, toMs, type StoredChatEvent } from "@based/brain";
import { agentDetail, runLanes } from "@based/brain/home";
import { BasedButton, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { chatController, openChatPanel } from "../chat/runtime.js";
import type { Navigate } from "../shell/router.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { TeamSidebar } from "../team/TeamSidebar.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Connected } from "../components/Connected.js";
import { clock, useNow, useRunEvents } from "./hooks.js";
import { Timeline } from "./Timeline.js";
import { RunLanesView } from "./RunLanes.js";
import { RunResultPage } from "./RunResultPage.js";
import { RunWait } from "./RunWait.js";
import { RunApproval } from "./RunApproval.js";
import "./home.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  runID: string;
  onNavigate: Navigate;
  onOpenPage: (id: string) => void;
}

export const AgentDetailScreen = guarded("AgentDetailScreen", AgentDetailScreenContent);
function AgentDetailScreenContent({ client, state, runID, onNavigate, onOpenPage }: Props) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = state.agents;
  const now = useNow(1000);
  const [error, setError] = useState<string>();
  /** Nachfrage an den beendeten Lauf (Vorbild Orca): Text und ob sie gerade abgeschickt wird. */
  const [ask, setAsk] = useKeptDraft("follow:" + runID);
  const [asking, setAsking] = useState(false);
  /** Abgeschickt, während schon der nächste Text entstand: man bleibt beim Text, der neue Lauf ist einen Klick entfernt. */
  const [followed, setFollowed] = useState<string>();
  const typed = useRef(ask);
  typed.current = ask;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const opening = useRef(false);

  const loadError = useSnapshot(client, "agents", state.ready && !snap);

  const [reporting, setReporting] = useState(false);
  const d = snap ? agentDetail(runID, snap, now, (id) => state.titles.get(id)) : undefined;
  const chatID = d?.run.data.chatID;
  const finished = d ? isRunFinished(d.run.data.status) : false;
  const events = useRunEvents(client, chatID, finished);
  // Was der Lauf wirklich geschrieben hat, steht verlinkt unter „Result lands in“.
  const pages = useMemo(() => runPages(events), [events]);
  const lands: { label: string; pageID?: string; projectID?: string }[] = !d || !pages.length ? d?.lands ?? [] : [
    ...pages.map((p) => ({ label: p.label || state.titles.get(p.pageID) || "Page it added to", pageID: p.pageID })),
    ...d.lands.filter((l) => (l.pageID && !pages.some((x) => x.pageID === l.pageID)) || l.projectID),
  ];

  // Tasten der Lauf-Seite (12.12.2026, sichtbar in der Leiste unter den Knöpfen): R noch einmal, ⇧⌫ anhalten,
  // F schreibt die Nachfrage, Esc führt dorthin zurück, wo der Lauf herkommt. A/D an der Freigabe macht BasedApproval.
  const root = useRef<HTMLDivElement>(null);
  const keys = useRef<{ retry?: () => void; stop?: () => void; ask?: () => void; back?: () => void }>({});
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape" && e.target instanceof HTMLTextAreaElement && root.current?.contains(e.target)) { e.target.blur(); return; }
      if (e.repeat || ownsPlainKeys(e.target)) return;
      const k = keys.current;
      const run = (f: (() => void) | undefined) => { if (f) { e.preventDefault(); f(); } };
      if (!e.shiftKey && e.key === "r") run(k.retry);
      else if (e.shiftKey && e.key === "Backspace") run(k.stop);
      else if (!e.shiftKey && e.key === "f") run(k.ask);
      else if (e.key === "Escape") run(k.back);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paneActive]);

  if (!snap) return <div className="detail">{loadError ?? <p className="t-desc">Loading…</p>}</div>;
  if (!d) {
    return (
      <div className="detail"><div className="detail-inner">
        <Heading level={1}>This agent run no longer exists</Heading>
        <span><Button label="Back to Home" variant="secondary" onClick={() => onNavigate({ name: "home" })} /></span>
      </div></div>
    );
  }

  const act = (f: () => Promise<unknown> | unknown) => {
    setError(undefined);
    Promise.resolve().then(f).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  const r = d.run.data;
  const cause = causeOf(r);
  const triage = cause?.mailTriage === true;
  const mailTask = triage && typeof r.mailTaskID === "string" ? r.mailTaskID : undefined;
  const here = ui.active.includes(runID);
  const waiting = r.kind === "main" && r.status === "running" && d.task?.data.state === "delegated";
  const approvals = ui.approvals.filter((a) => a.runID === runID);
  const showChat = async (id: string) => { await chatController(client).open(id); openChatPanel(); };
  const openChat = (id: string) => act(() => showChat(id));
  const continueInChat = () => act(async () => {
    // Ein zweiter Klick, während der erste noch öffnet, legte sonst eine zweite Unterhaltung an (Astra, E1-021).
    if (!d.task || opening.current) return;
    opening.current = true;
    try {
      const chat = await client.chatCreate(d.task.title.slice(0, 80));
      const events: StoredChatEvent[] = [{ type: "userMessage", text: d.task.data.input, at: Date.now() }];
      if (r.result) events.push({ type: "text", text: r.result }, { type: "result", text: r.result, isError: false });
      await client.chatSave(chat.id, 0, events);
      await showChat(chat.id);
    } finally { opening.current = false; }
  });

  const info = reviewRun(snap, runID);
  const retryable = state.status.state !== "readonly" && info?.retry;
  const followUp = () => {
    const text = ask.trim();
    if (!text || asking) return;
    const sent = ask;
    setAsking(true);
    setError(undefined);
    setFollowed(undefined);
    client.agents<{ id: string }>({ op: "followUp", id: runID, text }).then((n) => {
      // Nur die abgeschickte Fassung verschwindet; was seither getippt wurde, bleibt samt der Ansicht (Astra, E1-004).
      if (!mounted.current) return composerDraft("follow:" + runID).acknowledge(sent);
      if (typed.current !== sent) return setFollowed(n.id);
      setAsk("");
      onNavigate({ name: "agent", id: n.id });
    })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setAsking(false));
  };
  const canFollowUp = finished && !r.external && (r.kind === "subagent" || r.kind === "schedule");
  // Läufe aus Home (mit Auftragskarte, Chat) kommen aus Home zurück, alle anderen vom Lauf-Board (Agents → Runs)
  const fromHome = !!d.task || r.kind === "chat" || r.kind === "request";
  const back = () => onNavigate(fromHome ? { name: "home" } : { name: "team", tab: "runs" }, { up: true });
  const retry = () => act(() => client.agents({ op: "retryRun", id: runID, attempt: info!.attempt }));
  const stop = () => act(() => rt.stopRun(runID));
  const askFocus = () => root.current?.querySelector<HTMLTextAreaElement>("[data-testid=agent-follow-up] textarea")?.focus();
  keys.current = { back, ...(retryable ? { retry } : {}), ...(!finished ? { stop } : {}), ...(canFollowUp ? { ask: askFocus } : {}) };

  return (
    <div className="detail" data-object={"run:" + runID} data-testid="agent-detail" ref={root}>
      {fromHome ? null : <TeamSidebar current="runs" onTab={(t) => onNavigate(t === "agents" ? { name: "team" } : { name: "team", tab: t })} />}
      <div className="detail-inner">
        <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
          <span className="t-meta" data-testid="agent-status" style={{ display: "inline-flex", gap: "var(--space-2)", alignItems: "center" }}>
            <StatusCircle state={waiting ? "open" : circleOf(r.status)} />
            {waiting ? "Waiting for specialists" : r.status === "running" && here ? "Running in this tab" : d.status.charAt(0).toUpperCase() + d.status.slice(1)}
          </span>
          <Heading level={1}>{d.title}</Heading>
          {(info?.status === "failed" || info?.status === "cancelled") && info.blocked && <p className="t-desc" role="status" style={{ overflowWrap: "anywhere" }}>Retry blocked · {info.blocked}</p>}
          {info && <span className="t-desc">{[info.trigger === "subagent" || r.external ? "" : info.trigger, info.attempt ? "Attempt " + (info.attempt + 1) : "", info.missed ? info.missed + " missed" : ""].filter(Boolean).join(" · ")}</span>}
          {reporting && <WorkspaceAction key={runID} client={client} id={runID} job="update_run" close={() => setReporting(false)} />}
          <span className="detail-tags">
            <span className="tag">{d.kindLabel}</span>
            {d.project ? <span className="tag"><button type="button" onClick={() => onNavigate({ name: "project", id: d.project!.id })}>{d.project.name}</button></span> : null}
            {r.model ? <span className="tag mono"><ModelName model={r.model} /></span> : null}
            {d.task ? <span className="tag">{`asked by you${d.task.data.source === "composer" ? " on Home" : d.task.data.source ? ` via ${d.task.data.source}` : ""} · `}<span className="home-mono">{clock(toMs(d.task.data.createdAt))}</span></span> : null}
          </span>
          <span className="task-actions">
            {triage ? <RunReplies key={runID} client={client} accountID={typeof cause.mailAccountID === "string" ? cause.mailAccountID : undefined} mail={() => onNavigate({ name: "mail" })} /> : null}
          </span>
          <AreaActions main={retryable ? { label: "Retry", keys: "R", icon: null, onClick: retry } : !finished ? { label: "Stop", keys: "Shift+Backspace", icon: null, onClick: stop } : undefined}
            more={[
              ...(r.chatID && finished ? [{ label: "Open transcript", onSelect: () => openChat(r.chatID!) }] : []),
              ...(mailTask ? [{ label: "Open task", onSelect: () => onNavigate({ name: "page", id: mailTask }) }] : []),
              ...(r.planID ? [{ label: "Open plan", description: "The plan this step belongs to", onSelect: () => onNavigate({ name: "team", plan: r.planID! }) }] : []),
              ...(r.external && r.status !== "cancelled" ? [{ label: "Update external run…", description: "Report progress for an agent outside Based", onSelect: () => setReporting(true) }] : []),
            ]} />
          <AreaKeys testID="agent-keys" hints={[
            ...(approvals.length && r.kind !== "request" ? [{ keys: `${ACTION_KEYS.allow} / ${ACTION_KEYS.deny}`, label: "allow or deny" }] : []),
            ...(retryable ? [{ keys: "R", label: "retry" }] : []),
            ...(!finished ? [{ keys: "Shift+Backspace", label: "stop" }] : []),
            ...(canFollowUp ? [{ keys: "F", label: "follow up" }] : []),
            { keys: "Esc", label: fromHome ? "back to Home" : "back to Runs" },
          ]} />
          {error ? <p className="t-desc" role="alert" style={{ color: "var(--danger)", margin: 0 }}>{error}</p> : null}
        </section>

        <section className="metrics" aria-label="Key figures">
          {d.metrics.map((m) => (
            <span key={m.label} className="metric"><span className="t-meta">{m.label}</span><span className="v">{m.value}</span>{m.sub ? <span className="t-meta">{m.sub}</span> : null}</span>
          ))}
        </section>

        <div className="detail-grid">
          <div className="detail-col">
            {/* Reihenfolge folgt der Arbeit: entscheiden, Ergebnis lesen, nächster Schritt, dann der Ablauf. */}
            <RunWait run={r} now={now} />
            {approvals.map((a) => (
              <section key={a.callID} className="panel-box needs" aria-label="Needs you">
                <strong>Needs you</strong>
                <RunApproval client={client} snap={snap} run={d.run} approval={a} agents={rt.agents} onNavigate={onNavigate} onError={setError} />
              </section>
            ))}
            {r.result && finished ? (
              <section className="detail-part" aria-label="Result">
                <h2 className="t-section">Result</h2>
                <RunResultPage client={client} runID={runID} fallback={r.result} plain={r.status !== "done"} readOnly={state.status.state === "readonly"} onOpenPage={onOpenPage} />
              </section>
            ) : null}
            {canFollowUp ? (
              <form className="agent-follow-up" aria-label="Follow up" data-testid="agent-follow-up" onSubmit={(e) => { e.preventDefault(); followUp(); }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); followUp(); } }}>
                <h2 className="t-section">Follow up</h2>
                <span className="t-desc">{r.status === "done" ? "Give the agent a next step. It gets this task and its result as context." : "Tell the agent what to do differently. It gets this task and what went wrong."}</span>
                <BasedTextArea label="Next step" value={ask} onChange={setAsk} rows={3} placeholder={r.status === "done" ? "Now turn this into a short summary for the team" : "Try again with only the first part"} />
                <span className="task-actions"><BasedButton label="Send follow-up" variant="primary" keys="Mod+Enter" busy={asking} disabled={!ask.trim()} onClick={followUp} />
                  {followed ? <><span className="t-desc" role="status">Sent. Your new text is still here.</span><BasedButton label="Open follow-up" variant="ghost" onClick={() => onNavigate({ name: "agent", id: followed })} /></> : null}</span>
              </form>
            ) : null}
            <section aria-label="Live" className="detail-part">
              <h2 className="t-section">Live</h2>
              <ol className="plain-list" data-testid="agent-live">
                {d.live.map((l, i) => (
                  <li key={i}><span className="home-mono">{clock(l.atMs)}</span><span className="grow"><span className="live-verb">{l.verb}</span>{l.text ? ` ${l.text}` : ""}</span></li>
                ))}
              </ol>
            </section>
            {d.timeline.lanes.length > 1 ? <section className="detail-part">
              <h2 className="t-section">Who did what, when</h2>
              <Timeline data={d.timeline} />
            </section> : null}
            <RunLanesView lanes={runLanes(events, { startMs: toMs(r.startedAt), endMs: r.endedAt !== undefined ? toMs(r.endedAt) : undefined, nowMs: now })} />
          </div>

          <aside className="detail-col" aria-label="About this run">
            {d.task?.data.githubIssue && <IssueReview task={d.task} writable={state.status.state !== "readonly"} />}
            <section className="panel-box" aria-label="Who works here">
              <strong>Who works here</strong>
              <ul className="plain-list who-tree">
                {d.tree.map((n) => (
                  <li key={n.id} style={{ ["--depth" as string]: n.depth }}>
                    <StatusCircle state={waiting && n.id === runID ? "open" : circleOf(n.status)} size={16} />
                    <span className="grow">{n.id === runID ? <strong>{n.label}</strong> : <button type="button" className="arc-link" onClick={() => onNavigate({ name: "agent", id: n.id })}>{n.label}</button>}</span>
                    {n.status === "queued" && <span className="t-meta">Queued</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel-box" aria-label="Result lands in">
              <strong>Result lands in</strong>
              <ul className="plain-list">
                {lands.map((l) => (
                  <li key={l.label}>
                    {l.pageID ? <button type="button" className="arc-link" onClick={() => onOpenPage(l.pageID!)}>{l.label}</button>
                      : l.projectID ? <button type="button" className="arc-link" onClick={() => onNavigate({ name: "project", id: l.projectID! })}>{l.label}</button>
                      : <span className="t-desc">{l.label}</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel-box" aria-label="Connected to the run"><Connected client={client} id={runID} title={r.title || d.run.name} /></section>
            {d.task ? (
              <section className="panel-box agent" aria-label="Started from" data-testid="agent-started-from">
                <strong>Started from</strong>
                <span className="t-meta">{`Task card · `}<span className="home-mono">{clock(toMs(d.task.data.createdAt))}</span></span>
                <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{d.task.data.input}</span>
                <span className="task-actions"><Button variant="ghost" label="Continue in chat" onClick={continueInChat} /></span>
              </section>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}
