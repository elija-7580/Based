// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isGuest } from "../shell/guest.js";
import { ChatSchedule, useScheduleForm } from "./ChatSchedule.js";
import { isRunFinished } from "@based/brain";
import { taskCard } from "@based/brain/home";
import { BasedButton, BasedEmpty, BasedLinkRow, BasedNavRow, BasedShowMore } from "@based/ui/astryx";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { Composer } from "../components/Composer.js";
import { RestoreProject } from "../home/deleteProject.js";
import { PlannerControls } from "../home/PlannerControls.js";
import { Icon } from "../icons.js";
import { HistoryButtons } from "../shell/AreaTopbar.js";
import { AreaActions } from "../shell/AreaActions.js";
import { AreaSection, AreaSidebar } from "../shell/areaSidebar.js";
import { relative } from "../shell/format.js";
import type { History } from "../shell/router.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { WrittenPages } from "../home/WrittenPages.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { AiSettingsSection } from "./AiSettingsSection.js";
import { ChatMark, ChatScope } from "./ChatScope.js";
import { projectThread } from "./projectThread.js";
import { AnswerMarkdown } from "./ChatMessages.js";
import { NativeProjectChat } from "../mobile/NativeProjectChat.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { ArtifactDock, ArtifactMenu, ArtifactText, ArtifactWorkspace } from "./ArtifactWorkspace.js";
import "./chat.css";

/** The main agent has durable project requests, not an unscoped chat transcript.
 *  Re-open the same decisions and results as Home, without copying them to a second store. */
export function ProjectChat({ client, history, projectID }: { client: StoreClient; history: History; projectID: string }) {
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const snap = state.agents;
  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [draft, setDraft] = useState("");
  const scheduling = useScheduleForm(), scheduled = scheduling.form;
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(false);
  const inputID = useId();
  const thread = useRef<HTMLDivElement>(null);
  const project = snap?.projects.find((p) => p.id === projectID);
  const writable = state.ready && state.status.state !== "readonly" && !isGuest() && project?.data.status === "active";
  const entries = useMemo(() => project && snap ? projectThread(snap, projectID) : [], [snap, project, projectID]);
  const sources = useMemo(() => entries.flatMap(({ request }) =>
    request?.data.state === "done" ? [request.data.answer || request.data.result || ""] : []).reverse(), [entries]);
  const choose = (id: string) => history.navigate(id ? { name: "chat", projectID: id } : { name: "chat" });
  const setup = () => setSettings(true);
  const act = async (id: string, action: () => Promise<unknown>) => {
    if (pending || !writable || saving) return;
    setPending(id);
    setError(undefined);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setPending(undefined); }
  };
  const projectName = (id: string) => snap?.projects.find((p) => p.id === id)?.name;
  const disabled = !!pending || saving;
  const trashed = project ? undefined : snap?.trashedProjects?.find((p) => p.id === projectID);
  const status = !state.ready ? "Connecting…" : state.status.state === "readonly" ? "Read-only workspace"
    : !snap ? "Loading project…" : trashed ? `“${trashed.name}” is in the Trash.` : !project ? "This project is unavailable. Choose another context."
      : project.data.status === "paused" ? "This project is paused." : project.data.status === "done" ? "This project is complete." : undefined;
  // iPhone-App: Wo nichts zu schreiben ist, zeichnet iOS den Chat; ein laufendes Projekt steht weiter hier.
  const app = useIsPhone() && nativeScreens(), native = app && state.ready && !!snap && !!status;
  return <ArtifactWorkspace project history={history} inputID={writable && !disabled ? inputID : undefined}
    markdown={text => <AnswerMarkdown text={text} streaming={false} />} client={client} scope={projectID} sources={settings ? [] : sources}>
  {native ? <NativeProjectChat snap={snap} projectID={projectID} entries={entries} status={status} history={history} choose={choose} /> :
  <section className="chat-view chat-page project-chat" data-testid="chat-page" aria-label="Main agent">
    {project && <span hidden data-native-title={project.name} />}
    <AreaSidebar label="Main agent">
      <BasedNavRow label="General chat" icon={<Icon name="chat" />} onClick={() => choose("")} />
      <AreaSection label="Projects">
        {snap?.projects.filter((p) => p.id === projectID || p.data.status === "active").map((p) =>
          <BasedNavRow key={p.id} label={p.name} current={p.id === projectID} icon={<Icon name="folder" />} onClick={() => choose(p.id)} />)}
      </AreaSection>
    </AreaSidebar>
    {app ? <header className="chat-head" data-app="">
      {/* iOS zeichnet den Kopf: Hier steht nur, was er zu sagen und zu drücken hat. */}
      {settings && <span data-native-back=""><BasedButton label="Back to project" onClick={() => setSettings(false)} /></span>}
      <AreaActions {...(project && !settings ? { more: [{ label: "Open project", onSelect: () => history.navigate({ name: "project", id: projectID }) }] } : {})}>{settings ? null : <ArtifactMenu />}</AreaActions>
    </header> : <header className="chat-head">
      {document.documentElement.hasAttribute("data-phone") ? null : <span className="chat-history-buttons"><HistoryButtons history={history} /></span>}
      <ChatMark />
      <span className="chat-title t-section">Main agent</span>
      <ArtifactMenu />
      {settings ? <BasedButton label="Back to project" onClick={() => setSettings(false)} /> : project && <BasedButton label="Project" variant="ghost" icon={<Icon name="folder" size={16} />}
        onClick={() => history.navigate({ name: "project", id: projectID })} />}
    </header>}
    {writable && !isGuest() && snap && scheduled !== undefined && <ChatSchedule key={scheduled.n} held={scheduling.held} client={client} snap={snap} projectID={projectID}
      initial={scheduled.text} close={scheduling.close} manage={id => {
        scheduling.close();
        history.navigate({ name: "team", tab: "routines", ...(id ? { item: id } : {}) });
      }} />}
    {scheduling.confirm}
    <div className="chat-body">
      <div className="chat-main">
        {settings ? <div className="chat-scroll"><AiSettingsSection compact /></div> : <>
        <div ref={thread} className="chat-scroll" data-testid="project-thread">
          {project && (!app || project.data.goal) && <header className="thread-intro">
            {app ? null : <h2 className="t-section">{project.name}</h2>}
            {project.data.goal && <p className="t-desc">{project.data.goal}</p>}
          </header>}
          {trashed ? <div className="thread-intro">
            <p role="status">{status}</p>
            {state.status.state !== "readonly" && !isGuest() && <div className="thread-actions"><RestoreProject client={client} project={trashed} /></div>}
          </div> : loadError ?? (status && <p className="t-desc" role="status">{status}</p>)}
          {writable && !entries.length && <BasedEmpty icon={<Icon name="chat" />} title="What should Based work on?"
            description="Give the main agent a task. Questions, delegated steps and results will appear here." />}
          <BasedShowMore items={entries} limit={8} noun="requests">
            {(shown) => shown.map(({ request, runs, key, updatedAt, needsYou }) => {
              const card = request && taskCard(request, runs, projectName);
              const said = card && (card.answer || card.result || card.error);
              const deciding = card?.phase === "question" || card?.phase === "proposal";
              return <article key={key} className="thread-entry" data-needs={needsYou || undefined} aria-busy={pending === request?.id && !!pending}>
                <div className="thread-meta t-meta">
                  <span>{card?.head ?? (needsYou ? "Needs your input" : "Agent update")}</span>
                  <span>{relative(new Date((updatedAt + 978_307_200) * 1000))}</span>
                </div>
                {card && <p className="thread-input"><MentionText text={card.input} /></p>}
                {card && deciding && <>
                  {card.plan.map((step) => <div key={step.id} className={card.danger ? undefined : "t-desc"}>{step.label}{step.blocked && " · Blocked"}
                    {step.graph && <PlanGraphSteps waves={step.graph} />}</div>)}
                  {card.reasons.map((reason, i) => <p key={i} className="t-desc">{reason}</p>)}
                </>}
                {runs.map(({ id, name, data }) => <BasedLinkRow key={id} label={data.title || name}
                  meta={data.status === "needsYou" ? "Review" : data.status}
                  icon={<Icon name={data.status === "needsYou" ? "back" : "forward"} size={16} />}
                  onClick={() => history.navigate(data.kind === "request" ? { name: "notifications", request: id } : { name: "agent", id })} />)}
                <div className="thread-actions">
                  {runs.map((run) => isRunFinished(run.data.status) ? <WrittenPages key={run.id} client={client} run={run} skip={run.data.taskRowID} onOpen={(id) => history.navigate({ name: "page", id })} /> : null)}
                </div>
                {card && <>
                  {request?.data.state === "done" && (card.answer || card.result)
                    ? <ArtifactText text={card.answer || card.result!} render={text => <AgentText text={text} className="thread-result" />} />
                    : said && !(card.phase === "question" && card.question?.text.includes(said)) && <AgentText text={said} className="thread-result" />}
                  {request?.data.goalReview?.state === "complete" && <AgentText text={request.data.goalReview.text} className="thread-result" />}
                  {card.question && card.phase === "question" && <AgentQuestion text={card.question.text} />}
                  {writable && <div className="thread-actions">
                    {card.phase === "question" && card.question?.options.filter((o) => o !== "File as note").map((o) =>
                      <BasedButton key={o} label={o} disabled={disabled} onClick={() => void act(card.id, () => rt.runner.answer(card.id, o))} />)}
                    {card.phase === "proposal" && card.canConfirm && <BasedButton label={card.confirmLabel} variant={card.danger ? "danger" : "secondary"} disabled={disabled} onClick={() => void act(card.id, () => rt.runner.confirm(card.id))} />}
                    {deciding && <BasedButton label={card.dismissLabel} variant="ghost" disabled={disabled} onClick={() => void act(card.id, () => rt.runner.dismiss(card.id))} />}
                    {request?.data.state === "failed" && <BasedButton label="Retry" disabled={disabled} onClick={() => void act(card.id, () => rt.runner.retry(card.id))} />}
                    {card.canUndo && <BasedButton label="Undo" variant="ghost" disabled={disabled} onClick={() => void act(card.id, () => rt.runner.undo(card.id))} />}
                  </div>}
                  {card.pageID && <BasedButton label="Open page" variant="ghost" onClick={() => history.navigate({ name: "page", id: card.pageID! })} />}
                </>}
              </article>;
            })}
          </BasedShowMore>
        </div>
        </>}
        <div className="chat-composer">
          {error && <p className="chat-error t-desc" role="alert">{error}</p>}
          <div className="chat-contexts">
            <ChatScope snap={snap} history={history} projectID={projectID} />
            {writable && !isGuest() && !settings && <BasedButton label="Schedule" variant="ghost" icon={<Icon name="calendar" size={16} />} disabled={disabled} onClick={() => scheduling.open(draft)} />}
            {writable && <PlannerControls ready={ui.ready} client={client} snap={snap} projectID={projectID} setProject={choose} hideProject
              setup={settings ? undefined : setup} onError={setError} onSaving={setSaving} />}
          </div>
          {writable && <p className="t-meta thread-hint">{ui.ready ? "Each message starts a new request." : "Requests wait until the planner is ready."}</p>}
          <Composer client={client} inputID={inputID} draftKey={JSON.stringify(["project-chat", projectID])}
            label="Ask the main agent" onDraftChange={setDraft} showDetails={false} disabled={!writable || disabled}
            placeholder="Give the main agent a task"
            onSubmit={async (text) => {
              if (!writable || disabled) return false;
              setError(undefined);
              await rt.submit(text, { projectID });
              setSettings(false);
              if (thread.current) thread.current.scrollTop = 0;
            }} />
        </div>
      </div>
      <ArtifactDock />
    </div>
  </section>}
  </ArtifactWorkspace>;
}
