// BSD-133 (Mockup v10, AgentV10): Agent-Detail – Klick auf eine laufende Karte. Breadcrumb, Status, Titel mit Tags,
// Kennzahlen, Timeline je Beteiligtem, Schritte (Werkzeug-Aufrufe aus dem Transkript) und Live-Protokoll; rechts
// Needs you, „Who works here“, „Result lands in“ und „Started from“ (die ursprüngliche Auftragskarte). Alles aus den
// Records; Pause gibt es im Kern nicht und fehlt deshalb.
import { IssueReview } from "./IssueReview.js";
import { reviewRun } from "../team/runReview.js";
import { RunReplies } from "./HomeMailReview.js";
import { WorkspaceAction } from "../components/WorkspaceAction.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { guarded } from "../shell/ViewBoundary.js";
import { BasedApproval } from "@based/ui/astryx";
import { BreadcrumbItem, Breadcrumbs } from "@astryxdesign/core/Breadcrumbs";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { causeOf, isRunFinished, toMs, type StoredChatEvent } from "@based/brain";
import { agentDetail, runLanes } from "@based/brain/home";
import { BasedButton, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { Icon } from "../icons.js";
import { chatController, openChatPanel } from "../chat/runtime.js";
import type { Route } from "../shell/router.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { TeamSidebar } from "../team/TeamSidebar.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Connected } from "../components/Connected.js";
import { clock, useNow } from "./hooks.js";
import { Timeline } from "./Timeline.js";
import { RunLanesView } from "./RunLanes.js";
import { ResultReview } from "./ResultReview.js";
import { composeFollowUp, type ResultNote } from "./resultNotes.js";
import { ApprovalDetails } from "./ApprovalDetails.js";
import { canAlwaysAllow } from "./projectPolicy.js";
import "./home.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  runID: string;
  onNavigate: (r: Route) => void;
  onOpenPage: (id: string) => void;
}

export const AgentDetailScreen = guarded("AgentDetailScreen", AgentDetailScreenContent);
function AgentDetailScreenContent({ client, state, runID, onNavigate, onOpenPage }: Props) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = state.agents;
  const now = useNow(1000);
  const [events, setEvents] = useState<readonly StoredChatEvent[]>([]);
  const [error, setError] = useState<string>();
  /** Nachfrage an den beendeten Lauf (Vorbild Orca): Text und ob sie gerade abgeschickt wird. */
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState(false);
  /** Notizen an Stellen des Ergebnisses (Vorbild Orca „Review AI output“), gehen mit der Nachfrage hinaus. */
  const [notes, setNotes] = useState<ResultNote[]>([]);
  useEffect(() => { setNotes([]); setAsk(""); }, [runID]);

  useEffect(() => {
    if (state.ready && !snap) void client.agentSnapshot().catch(() => undefined);
  }, [state.ready, snap, client]);

  const [reporting, setReporting] = useState(false);
  const d = snap ? agentDetail(runID, snap, now, (id) => state.titles.get(id)) : undefined;
  const chatID = d?.run.data.chatID;
  const finished = d ? isRunFinished(d.run.data.status) : false;
  // Schritte aus dem Transkript: der Runner sichert es nach Werkzeug-Ergebnissen, also auch während des Laufs (alle 2 s nachladen)
  useEffect(() => {
    if (!chatID) return;
    let live = true;
    const load = () => client.chatLoad(chatID).then((c) => { if (live) setEvents(c.events as StoredChatEvent[]); }).catch(() => undefined);
    void load();
    const timer = finished ? undefined : setInterval(load, 2000);
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [client, chatID, finished]);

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
      if (ownsPlainKeys(e.target)) return;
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

  if (!snap) return <div className="detail"><p className="t-desc">Loading…</p></div>;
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
  const canRemember = (a: typeof approvals[number]) =>
    r.approval?.callID === a.callID && canAlwaysAllow(d.run, a.name, snap.main.permissions.rules);
  const openChat = (id: string) => act(async () => { await chatController(client).open(id); openChatPanel(); });
  const continueInChat = () => act(async () => {
    if (!d.task) return;
    const chat = await client.chatCreate(d.task.title.slice(0, 80));
    const events: StoredChatEvent[] = [{ type: "userMessage", text: d.task.data.input, at: Date.now() }];
    if (r.result) events.push({ type: "text", text: r.result }, { type: "result", text: r.result, isError: false });
    await client.chatSave(chat.id, 0, events);
    openChat(chat.id);
  });

  const info = reviewRun(snap, runID);
  const retryable = state.status.state !== "readonly" && info?.retry;
  const followUp = () => {
    const text = composeFollowUp(ask, notes);
    if (!text || asking) return;
    setAsking(true);
    setError(undefined);
    client.agents({ op: "followUp", id: runID, text }).then((n) => { setAsk(""); setNotes([]); onNavigate({ name: "agent", id: (n as { id: string }).id }); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setAsking(false));
  };
  const canFollowUp = finished && (r.kind === "subagent" || r.kind === "schedule");
  // Läufe aus Home (mit Auftragskarte, Chat) kommen aus Home zurück, alle anderen vom Lauf-Board (Agents → Runs)
  const fromHome = !!d.task || r.kind === "chat" || r.kind === "request";
  const back = () => onNavigate(fromHome ? { name: "home" } : { name: "team", tab: "runs" });
  const retry = () => act(() => client.agents({ op: "retryRun", id: runID, attempt: info!.attempt }));
  const stop = () => act(async () => { rt.agents.cancel(runID); await client.agents({ op: "updateRun", id: runID, patch: { status: "cancelled", lease: null } }); });
  const askFocus = () => root.current?.querySelector<HTMLTextAreaElement>("[data-testid=agent-follow-up] textarea")?.focus();
  keys.current = { back, ...(retryable ? { retry } : {}), ...(!finished ? { stop } : {}), ...(canFollowUp ? { ask: askFocus } : {}) };

  return (
    <div className="detail" data-object={"run:" + runID} data-testid="agent-detail" ref={root}>
      {fromHome ? null : <TeamSidebar snap={snap} now={now} current="runs" onTab={(t) => onNavigate(t === "agents" ? { name: "team" } : { name: "team", tab: t })} />}
      <div className="detail-inner">
        <Breadcrumbs label="Agent location">
          <BreadcrumbItem onClick={back}>{fromHome ? "Home" : "Runs"}</BreadcrumbItem>
          {d.project ? <BreadcrumbItem onClick={() => onNavigate({ name: "project", id: d.project!.id })}>{d.project.name}</BreadcrumbItem> : null}
          <BreadcrumbItem isCurrent>{d.title}</BreadcrumbItem>
        </Breadcrumbs>
        <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
          <span className="t-meta" data-testid="agent-status" style={{ display: "inline-flex", gap: "var(--space-2)", alignItems: "center" }}>
            <span className={r.status === "running" && !waiting ? "pulse" : r.status === "needsYou" ? "pulse needs" : r.status === "failed" ? "dot error-dot" : r.status === "done" ? "dot synced-dot" : "dot"} aria-hidden="true" />
            {waiting ? "Waiting for specialists" : r.status === "running" && here ? "running in this tab" : d.status}
          </span>
          <Heading level={1}>{d.title}</Heading>
          {(info?.status === "failed" || info?.status === "cancelled") && info.blocked && <p className="t-desc" role="status" style={{ overflowWrap: "anywhere" }}>Retry blocked · {info.blocked}</p>}
          {info && <span className="t-desc">{[info.trigger, info.attempt ? "Attempt " + (info.attempt + 1) : "", info.missed ? info.missed + " missed" : ""].filter(Boolean).join(" · ")}</span>}
          {r.external && r.status !== "cancelled" && <BasedButton label="Update external run…" onClick={() => setReporting(true)} />}
          {reporting && <WorkspaceAction key={runID} client={client} id={runID} job="update_run" close={() => setReporting(false)} />}
          <span className="detail-tags">
            <span className="tag">{d.kindLabel}</span>
            {d.project ? <span className="tag"><button type="button" onClick={() => onNavigate({ name: "project", id: d.project!.id })}>{d.project.name}</button></span> : null}
            {r.model ? <span className="tag mono">{r.model}</span> : null}
            {d.task ? <span className="tag">{`asked by you${d.task.data.source === "composer" ? " on Home" : d.task.data.source ? ` via ${d.task.data.source}` : ""} · `}<span className="home-mono">{clock(toMs(d.task.data.createdAt))}</span></span> : null}
          </span>
          <span className="task-actions">
            {r.chatID && finished ? <Button variant="secondary" label="Open transcript" onClick={() => openChat(r.chatID!)} /> : null}
            {mailTask ? <BasedButton label="Open task" onClick={() => onNavigate({ name: "page", id: mailTask })} /> : null}
            {triage ? <RunReplies key={runID} client={client} accountID={typeof cause.mailAccountID === "string" ? cause.mailAccountID : undefined} mail={() => onNavigate({ name: "mail" })} /> : null}
            {r.planID ? <BasedButton label="Open plan" ariaLabel="Open the plan this step belongs to" icon={<Icon name="graph" size={16} />} onClick={() => onNavigate({ name: "team", plan: r.planID! })} /> : null}
            {retryable ? <BasedButton label="Retry" keys="R" onClick={retry} /> : null}
            {!finished ? <BasedButton label="Stop" keys="Shift+Backspace" onClick={stop} /> : null}
          </span>
          <AreaKeys testID="agent-keys" hints={[
            ...(approvals.length && r.kind !== "request" ? [{ keys: "A / D", label: "allow or deny" }] : []),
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
            <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
              <h2 className="t-section">Who did what, when</h2>
              <Timeline data={d.timeline} />
            </section>
            <RunLanesView lanes={runLanes(events, { startMs: toMs(r.startedAt), endMs: r.endedAt !== undefined ? toMs(r.endedAt) : undefined, nowMs: now })} />
            <section aria-label="Live" style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
              <h2 className="t-section">Live</h2>
              <ol className="plain-list" data-testid="agent-live">
                {d.live.map((l, i) => (
                  <li key={i}><span className="home-mono">{clock(l.atMs)}</span><span className="grow"><span className="live-verb">{l.verb}</span>{l.text ? ` ${l.text}` : ""}</span></li>
                ))}
              </ol>
              {r.result && finished
                ? canFollowUp ? <ResultReview result={r.result} notes={notes} onChange={setNotes} /> : <p className="t-desc" style={{ margin: 0 }} data-testid="agent-result">{r.result}</p>
                : null}
            </section>
          </div>

          <aside className="detail-col" aria-label="About this run">
            {d.task?.data.githubIssue && <IssueReview task={d.task} writable={state.status.state !== "readonly"} />}
            {approvals.map((a) => (
              <section key={a.callID} className="panel-box needs" aria-label="Needs you">
                <strong>Needs you</strong>
                <ApprovalDetails input={a.input} />
                {r.kind === "request"
                  ? <BasedButton label="Review in Inbox" onClick={() => onNavigate({ name: "notifications", request: runID })} />
                  : <BasedApproval testID="run-approval" denyLabel="No"
                    always={canRemember(a)}
                    text={`${d.title} wants to use ${a.name.replace(/_/g, " ")}.`}
                    onAnswer={async (choice) => {
                      if (choice === "always") {
                        const rules = snap.main.permissions.rules;
                        if (!canRemember(a)) throw new Error("Only a one-time approval is available.");
                        try {
                          await client.agents({ op: "saveMain", patch: { rules: `${rules ? rules + "\n" : ""}allow based.${a.name}` } });
                        } catch (e) {
                          setError(e instanceof Error ? e.message : String(e));
                          throw e;
                        }
                      }
                      await rt.agents.approve(runID, a.callID, choice !== "deny");
                    }} />}
              </section>
            ))}
            <section className="panel-box" aria-label="Who works here">
              <strong>Who works here</strong>
              <ul className="plain-list who-tree">
                {d.tree.map((n) => (
                  <li key={n.id} style={{ ["--depth" as string]: n.depth }}>
                    <span className={n.status === "running" && !(waiting && n.id === runID) ? "pulse" : n.status === "needsYou" ? "pulse needs" : n.status === "failed" ? "dot error-dot" : n.status === "done" ? "dot synced-dot" : "dot"} aria-hidden="true" />
                    <span className="grow">{n.id === runID ? <strong>{n.label}</strong> : <button type="button" className="arc-link" onClick={() => onNavigate({ name: "agent", id: n.id })}>{n.label}</button>}</span>
                    {n.status === "queued" && <span className="t-meta">Queued</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel-box" aria-label="Result lands in">
              <strong>Result lands in</strong>
              <ul className="plain-list">
                {d.lands.map((l) => (
                  <li key={l.label}>
                    {l.pageID ? <button type="button" className="arc-link" onClick={() => onOpenPage(l.pageID!)}>{l.label}</button>
                      : l.projectID ? <button type="button" className="arc-link" onClick={() => onNavigate({ name: "project", id: l.projectID! })}>{l.label}</button>
                      : <span className="t-desc">{l.label}</span>}
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel-box" aria-label="Connected to the run"><Connected client={client} id={runID} title={r.title || d.run.name} /></section>
            {canFollowUp ? (
              <form className="panel-box agent-follow-up" aria-label="Follow up" data-testid="agent-follow-up" onSubmit={(e) => { e.preventDefault(); followUp(); }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); followUp(); } }}>
                <strong>Follow up</strong>
                <span className="t-desc">{r.status === "done" ? "Give the agent a next step. It gets this task and its result as context." : "Tell the agent what to do differently. It gets this task and what went wrong."}</span>
                {notes.length ? <span className="t-meta" data-testid="agent-follow-up-notes">{notes.length === 1 ? "1 note on the result goes along" : `${notes.length} notes on the result go along`}</span> : null}
                <BasedTextArea label="Next step" value={ask} onChange={setAsk} rows={3} placeholder={r.status === "done" ? "Now turn this into a short summary for the team" : "Try again with only the first part"} />
                <span className="task-actions"><BasedButton label="Send follow-up" variant="primary" keys="Mod+Enter" busy={asking} disabled={!ask.trim() && !notes.length} onClick={followUp} /></span>
              </form>
            ) : null}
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
