// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { type ReactNode, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { featureVisible } from "../shell/beta.js";
import { ProjectChatDiscussion } from "./ProjectChatDiscussion.js";
import { isGuest } from "../shell/guest.js";
import { useProjectDelivery } from "./projectDelivery.js";
import { useChatInput } from "./chatInput.js";
import { useProjectScroll } from "./useChatScroll.js";
import { ChatSchedule, useScheduleForm } from "./ChatSchedule.js";
import { BasedButton, BasedEmpty, BasedIconButton, BasedShowMore } from "@based/ui/astryx";
import { RequestComposer as Composer } from "../components/RequestComposer.js";
import { RestoreProject } from "../home/deleteProject.js";
import { requestContext } from "./requestContext.js";
import { PlannerControls } from "../home/PlannerControls.js";
import { Icon } from "../icons.js";
import { HistoryButtons } from "../shell/AreaTopbar.js";
import { AreaActions } from "../shell/AreaActions.js";
import type { History } from "../shell/router.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { AiSettingsSection } from "./AiSettingsSection.js";
import { ChatMark, ChatScope } from "./ChatScope.js";
import { ActivityToggle, ProjectActivity, useProjectActivity } from "./ProjectActivity.js";
import { RequestEntry } from "./RequestEntry.js";
import { AnswerMarkdown } from "./ChatMessages.js";
import { NativeProjectChat } from "../mobile/NativeProjectChat.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { ArtifactDock, ArtifactMenu, ArtifactWorkspace } from "./ArtifactWorkspace.js";
import "./chat.css";

/** The main agent has durable project requests, not an unscoped chat transcript.
 *  Re-open the same decisions and results as Home, without copying them to a second store. */
export function ProjectChat({ client, history, projectID, mode = "page", navigation, headerActions, onChoose, hiddenHistory }: {
  client: StoreClient; history: History; projectID: string; mode?: "page" | "panel";
  navigation?: ReactNode; headerActions?: ReactNode; hiddenHistory?: ReactNode; onChoose?: (id: string) => void;
}) {
  const panel = mode === "panel";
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
  const pageID = project?.data.pageID;
  const discussion = state.ready && pageID && state.titles.has(pageID) && featureVisible("sharing") ? pageID : undefined;
  const lead = project?.data.lead;
  const delivery = useProjectDelivery(client, projectID, snap);
  const { entries, openCode, replyModel } = delivery;
  const recipient = lead && snap?.agents?.find(a => a.id === lead.agentID);
  const showLead = recipient && !isGuest() ? () => history.navigate({ name: "team", tab: "agents", item: recipient.id }) : undefined;
  const leadName = lead ? recipient?.name ?? "Unavailable project agent" : "Main agent";
  const writable = state.ready && state.status.state !== "readonly" && !isGuest() && project?.data.status === "active";
  const sources = useMemo(() => entries.flatMap(({ request }) =>
    request?.data.state === "done" ? [request.data.answer || request.data.result || ""] : []).reverse(), [entries]);
  const choose = onChoose ?? ((id: string) => history.navigate(id ? { name: "chat", projectID: id } : { name: "chat" }));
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
  const destination = snap && requestContext(snap, projectID);
  const disabled = !!pending || saving || !destination;
  const trashed = project ? undefined : snap?.trashedProjects?.find((p) => p.id === projectID);
  const status = !state.ready ? "Connecting…" : state.status.state === "readonly" ? "Read-only workspace"
    : !snap ? "Loading project…" : trashed ? `“${trashed.name}” is in the Trash.` : !project ? "This project is unavailable. Choose another context."
      : project.data.status === "paused" ? "This project is paused." : project.data.status === "done" ? "This project is complete." : undefined;
  // iPhone-App: Wo nichts zu schreiben ist, zeichnet iOS den Chat; ein laufendes Projekt steht weiter hier.
  const phone = useIsPhone(), app = phone && nativeScreens(), native = app && state.ready && !!snap && !!status;
  const activity = useProjectActivity(state, projectID, !!project && !app && !panel && !isGuest());
  const draftKey = JSON.stringify(["project-chat", projectID]);
  useChatInput(client, draftKey, inputID, !native && !hiddenHistory);
  useProjectScroll(client, projectID, thread, !!snap && !settings && !hiddenHistory && !native);
  const [submitted, setSubmitted] = useState(0);
  useLayoutEffect(() => {
    const box = thread.current;
    if (!box || !submitted) return;
    // Show the newest request after sending. Its controls can otherwise sit
    // behind the composer when the project description and discussion are tall.
    const first = box.querySelector<HTMLElement>(".thread-entry");
    box.scrollTop = first?.offsetTop ?? 0;
  }, [submitted]);
  const openProject = () => history.navigate({ name: "project", id: projectID });
  const ScheduleButton = phone ? BasedButton : BasedIconButton;
  const schedule = writable && !isGuest() && !settings && <ScheduleButton label="Schedule" variant="ghost" icon={<Icon name="calendar" size={16} />} disabled={disabled} onClick={() => scheduling.open(draft)} />;
  const controls = <>
      <ChatScope snap={snap} history={history} projectID={projectID} onChoose={choose} />
      {phone && schedule}
      {writable && (lead || replyModel) && destination && <span className="t-meta request-context" data-testid="request-context">
        {destination.name} · {replyModel ?? (openCode ? "OpenCode" : recipient?.data.model || "Default model")} · {replyModel ? "Read-only reply" : destination.access}
      </span>}
      {writable && lead && !destination && <p role="alert" className="t-desc">Choose an available lead in the project.</p>}
      {writable && !lead && !replyModel && <PlannerControls ready={ui.ready} client={client} snap={snap} projectID={projectID} setProject={choose} hideProject
        setup={settings ? undefined : setup} onError={setError} onSaving={setSaving} />}
  </>;
  return <ArtifactWorkspace project history={history} inputID={writable && !disabled ? inputID : undefined}
    markdown={text => <AnswerMarkdown text={text} streaming={false} />} client={client} scope={projectID} sources={settings ? [] : sources}>
  {native ? <NativeProjectChat snap={snap} projectID={projectID} entries={entries} status={status} history={history} choose={choose} /> :
  <section className={`chat-view chat-${mode} project-chat`} data-testid={panel ? "chat-panel" : "chat-page"} data-compact={panel || undefined} aria-label={leadName}>
    {project && <span hidden data-native-title={project.name} />}
    {app ? <header className="chat-head" data-app="">
      {/* iOS zeichnet den Kopf: Hier steht nur, was er zu sagen und zu drücken hat. */}
      {settings && <span data-native-back=""><BasedButton label="Back to project" onClick={() => setSettings(false)} /></span>}
      <AreaActions {...(project && !settings ? { more: [...(showLead ? [{ label: "Project lead", onSelect: showLead }] : []), { label: "Open project", onSelect: () => history.navigate({ name: "project", id: projectID }) }] } : {})}>{settings ? null : <ArtifactMenu />}</AreaActions>
    </header> : <header className="chat-head">
      {panel || document.documentElement.hasAttribute("data-phone") ? null : <span className="chat-history-buttons"><HistoryButtons history={history} /></span>}
      {!panel && <ChatMark />}
      <span className="chat-title t-section" title={leadName}>{hiddenHistory ? "Chats" : !panel && showLead
        ? <BasedButton label={leadName} ariaLabel={"Open project lead " + leadName} variant="ghost" onClick={showLead} />
        : leadName}</span>
      <span className="chat-head-actions">
        {!settings && !hiddenHistory && <ActivityToggle activity={activity} />}
        {!hiddenHistory && <ArtifactMenu />}
        {settings ? <BasedButton label="Back to project" onClick={() => setSettings(false)} /> : project && !hiddenHistory &&
          (panel ? <BasedIconButton label="Open project" icon={<Icon name="folder" size={16} />} onClick={openProject} />
            : <BasedButton label="Project" variant="ghost" icon={<Icon name="folder" size={16} />} onClick={openProject} />)}
        {headerActions}
      </span>
    </header>}
    {writable && !isGuest() && snap && scheduled !== undefined && <ChatSchedule key={scheduled.n} held={scheduling.held} client={client} snap={snap} projectID={projectID}
      initial={scheduled.text} close={scheduling.close} manage={id => {
        scheduling.close();
        history.navigate({ name: "team", tab: "routines", ...(id ? { item: id } : {}) });
      }} />}
    {scheduling.confirm}
    <div className="chat-body">
      {navigation}
      <div className="chat-main">
        {hiddenHistory ?? <>
        {settings ? <div className="chat-scroll"><AiSettingsSection compact /></div> : <>
        <div ref={thread} className="chat-scroll" data-testid="project-thread">
          {project && (!app || project.data.goal) && <header className="thread-intro">
            {app ? null : <h2 className="t-section">{project.name}</h2>}
            {project.data.goal && <p className="t-desc">{project.data.goal}</p>}
          </header>}
          {discussion && snap && <ProjectChatDiscussion key={JSON.stringify([projectID, discussion])} client={client}
            projectID={projectID} pageID={discussion} snap={snap} writable={writable} />}
          {trashed ? <div className="thread-intro">
            <p role="status">{status}</p>
            {state.status.state !== "readonly" && !isGuest() && <div className="thread-actions"><RestoreProject client={client} project={trashed} /></div>}
          </div> : loadError ?? (status && <p className="t-desc" role="status">{status}</p>)}
          {writable && !entries.length && <BasedEmpty icon={<Icon name="chat" />} title="What should Based work on?"
            description={lead ? "Send work to " + leadName + ". Follow progress and results here." : "Give the main agent a task. Questions, delegated steps and results will appear here."} />}
          <BasedShowMore items={entries} limit={8} noun="requests">
            {(shown) => shown.map((entry) => <RequestEntry key={entry.key} entry={entry} client={client} runner={rt.runner} projectName={projectName} writable={writable}
              disabled={disabled} busy={pending === entry.request?.id && !!pending} act={(id, action) => void act(id, action)} onNavigate={(r) => history.navigate(r)} />)}
          </BasedShowMore>
        </div>
        </>}
        <div className="chat-composer">
          {error && <p className="chat-error t-desc" role="alert">{error}</p>}
          {phone && <div className="chat-contexts" role="group" aria-label="Message context">{controls}</div>}
          {writable && !lead && !replyModel && !ui.ready && <p className="t-meta thread-hint">Requests wait until the planner is ready.</p>}
          <Composer client={client} inputID={inputID} draftKey={draftKey} {...delivery.composer}
            label={lead ? "Message " + leadName : "Ask the main agent"} onDraftChange={value => { setDraft(value); delivery.composer.onDraftChange(value); }}
            showDetails={false} disabled={!writable || disabled} modelPicker={phone ? null : controls} tools={phone ? null : schedule}
            snap={snap} projectID={projectID} placeholder={"Message " + leadName + "…"}
            onSubmit={async (text) => {
              if (!writable || disabled) return false;
              setError(undefined);
              await delivery.send(text);
              setSettings(false);
              setSubmitted(n => n + 1);
            }} />
        </div>
        </>}
      </div>
      <ArtifactDock />
      {!settings && !hiddenHistory && snap && <ProjectActivity activity={activity} snap={snap} history={history} />}
    </div>
  </section>}
  </ArtifactWorkspace>;
}
