// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, directPlan, hasAttachedDocument, isProjectTurn, type AgentSnapshot } from "@based/brain";
import { BasedPicker } from "@based/ui/astryx";
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { usePictures } from "../components/PictureDraft.js";
import { useDocumentDraft } from "../components/DocumentDraft.js";
import { composerDraft } from "../shell/composerDraft.js";
import { isGuest } from "../shell/guest.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { agentPictureDraft } from "./agentPictures.js";
import { projectFollowUp, projectThread } from "./projectThread.js";
import { requestContext } from "./requestContext.js";
import { sendProjectTurn } from "./sendMainTurn.js";
import { serverRuntime } from "./serverRuntime.js";

// Home and ProjectChat may mount in the same frame. Keep the choice with this
// workspace and project, including while its field is moving between views.
type Selection = { confirmation?: boolean; target?: string | undefined; openCode?: string | undefined };
const choices = new WeakMap<StoreClient, Map<string, ReturnType<typeof selection>>>();
function selection(projectID: string) {
  const draft = composerDraft(JSON.stringify(["project-chat", projectID]));
  // A restored draft has no reliable reply ID. Never attach it to the latest result by accident.
  let hasText = !!draft.read().trim(), hasFiles = false;
  let value: Selection = hasText ? { target: "review" } : {};
  const listeners = new Set<() => void>();
  return {
    read: () => value,
    listen(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    draftChanged(text: string | undefined, id: string, files = hasFiles) {
      const wasWriting = hasText || hasFiles;
      hasFiles = files;
      if (text !== undefined) hasText = !!text.trim();
      const confirmation = text === undefined ? !!value.confirmation : !!directPlan(text, projectID);
      const target = hasText || hasFiles ? value.target ?? id : wasWriting ? undefined : value.target;
      if (target !== value.target || confirmation !== !!value.confirmation) this.update({ target, confirmation });
    },
    update(change: Selection) {
      value = { ...value, ...change };
      for (const fn of listeners) fn();
    },
  };
}

function choiceFor(client: StoreClient, projectID: string) {
  let projects = choices.get(client);
  if (!projects) choices.set(client, projects = new Map());
  let choice = projects.get(projectID);
  if (!choice) projects.set(projectID, choice = selection(projectID));
  return choice;
}

function projectTargets(entries: ReturnType<typeof projectThread>, projectID: string, lead: { agentID: string; squadID?: string } | undefined) {
  const matches = (reply: ReturnType<typeof projectFollowUp>) =>
    !!reply && reply.agentID === (lead?.agentID ?? MAIN_AGENT_ID) && reply.squadID === lead?.squadID;
  const replies = entries.flatMap(entry => {
    const reply = projectFollowUp([entry], projectID);
    return reply && matches(reply) ? [{ ...reply, key: entry.key }] : [];
  });
  const latest = projectFollowUp(entries, projectID);
  const candidates = entries.filter(e => e.request ? !e.request.data.githubIssue : e.runs[0] && isProjectTurn(e.runs[0].data));
  // If a question starts while a single result is pending, remember that entry.
  // An unrelated completion must never move already typed text.
  const latestKey = latest && matches(latest) ? replies.find(r => r.replyTo === latest.replyTo)?.key : undefined;
  const target = latestKey ?? (!candidates.length ? "new" : !latest && candidates.length === 1 ? candidates[0]!.key : "review");
  return { replies, target };
}

/** Select the exact lead from the main conversation. An unsent project draft keeps its recipient. */
export function selectProjectReply(client: StoreClient, projectID: string, runID: string) {
  const snap = client.getState().agents;
  const project = snap?.projects.find(p => p.id === projectID);
  if (!snap || !project || !requestContext(snap, projectID)) return false;
  const target = projectTargets(projectThread(snap, projectID), projectID, project.data.lead).replies.find(r => r.replyTo === runID);
  const key = JSON.stringify(["project-chat", projectID]);
  const pictures = agentPictureDraft(client, key).snapshot();
  if (!target || composerDraft(key).read().trim() || pictures.images.length || pictures.busy) return false;
  choiceFor(client, projectID).update({ target: target.key });
  return true;
}

export function useProjectDelivery(client: StoreClient, projectID: string, snap: AgentSnapshot | undefined) {
  const project = projectID ? snap?.projects.find(p => p.id === projectID) : undefined;
  const lead = project?.data.lead;
  const choice = choiceFor(client, projectID);
  const selected = useSyncExternalStore(choice.listen, choice.read);
  const scope = JSON.stringify([projectID, lead?.agentID, lead?.squadID]);
  const server = serverRuntime();
  const runtime = useSyncExternalStore(server.subscribe, server.getState);
  const available = !!lead && runtime.executes && runtime.reachable && server.providerList().some(p => p.id === "opencode" && p.ready);
  const attachments = projectID ? agentPictureDraft(client, JSON.stringify(["project-chat", projectID])) : undefined;
  const pictures = usePictures(attachments);
  const documents = useDocumentDraft(attachments).state;
  const entries = useMemo(() => project && snap ? projectThread(snap, projectID) : [], [snap, project, projectID]);
  const { replies, target } = useMemo(() => projectTargets(entries, projectID, lead), [entries, projectID, lead]);
  const id = selected.target ?? target;
  // A file can be the first part of the draft. Keep its reply target even without a caption.
  const hasFiles = !!(pictures.images.length || pictures.busy || pictures.rejected || documents.files.length);
  useLayoutEffect(() => { if (projectID) choice.draftChanged(undefined, id, hasFiles); }, [projectID, choice, id, hasFiles]);
  // A direct planner command still goes through its existing confirmation card.
  // Never interpret that command as a reply or infer approval from a repeated message.
  const confirmation = !lead && !!selected.confirmation;
  const reply = confirmation ? undefined : replies.find(r => r.key === id);
  const openCode = !!lead && id === "new" && selected.openCode === scope;
  const previous = reply && snap?.runs.find(r => r.id === reply.replyTo)?.data;
  const replyModel = reply ? previous?.modelRef ?? previous?.model ?? "Original model" : undefined;
  const waiting = !confirmation && !reply && entries.some(e => e.key === id && (e.status === "running" || e.status === "queued" || e.needsYou || (e.request && e.request.data.state !== "done")));
  const changed = !confirmation && !reply && id !== "new" && !waiting;
  const reason = changed ? "Choose a result to reply to or start a new request."
    : waiting ? "Wait for the result or choose New request."
    : confirmation && (pictures.images.length || documents.files.length) ? "Remove the attachments before requesting confirmation."
    : reply && pictures.images.length ? "Remove the pictures or choose New request to send them."
    : reply && previous?.projectFolderAtDispatch !== undefined && previous.projectFolderAtDispatch !== (project?.data.codeFolder ?? null) ? "Project folder changed. Review it before starting a new request."
    : openCode && !available ? "Reconnect OpenCode or choose the agent default."
    : openCode && !project?.data.codeFolder?.trim() ? "Open the project and set a code folder for OpenCode."
    : undefined;
  // Gibt es nichts zu wählen und nichts zu sagen, steht auch nichts da.
  const choosing = entries.length > 0 || changed || waiting, runWith = id === "new" && !!lead && (available || openCode);
  const notice = project && (confirmation || choosing || runWith || reason) && <div className="thread-actions">
    {confirmation ? <span className="t-meta">Project deletion · Confirmation required</span> : choosing ? <BasedPicker label="Send as" value={id} testID="project-delivery"
      options={[
        ...(waiting || changed ? [{ id, label: waiting ? "Waiting for a result" : "Choose a request" }] : []),
        ...replies.map(r => ({ id: r.key, label: "Reply to “" + r.title + "”" })),
        { id: "new", label: "New request" },
      ]} onChange={target => choice.update({ target })} /> : null}
    {runWith && <BasedPicker label="Run with" value={openCode ? "opencode" : "default"}
      options={[{ id: "default", label: "Agent default" }, { id: "opencode", label: available ? "OpenCode" : "OpenCode unavailable" }]}
      onChange={value => choice.update({ openCode: value === "opencode" ? scope : undefined })} />}
    {reason && <span className="t-desc" role="status">{reason}</span>}
  </div>;

  const onDraftChange = (value: string) => { if (projectID) choice.draftChanged(value, id); };
  const send = async (text: string) => {
    const current = client.getState();
    const active = current.agents;
    const destination = active && requestContext(active, projectID);
    const currentLead = active?.projects.find(p => p.id === projectID)?.data.lead;
    if (!project || !active || !destination || !current.ready || current.status.state === "readonly" || isGuest() ||
      (!lead && !!directPlan(text, projectID) !== confirmation) || (choice.read().target ?? target) !== id || currentLead?.agentID !== lead?.agentID ||
      currentLead?.squadID !== lead?.squadID || (id === "new" && choice.read().openCode === scope) !== openCode)
      throw new Error("Check the project and recipient before sending.");
    if (reason) throw new Error(reason);
    const fresh = projectTargets(projectThread(active, projectID), projectID, currentLead);
    if (reply && !fresh.replies.some(r => r.key === id && r.replyTo === reply.replyTo))
      throw new Error("Check the selected result before sending.");
    const recipient = reply
      ? { agentID: reply.agentID, ...(reply.squadID ? { squadID: reply.squadID } : {}), replyTo: reply.replyTo }
      : lead;
    if (recipient || hasAttachedDocument(text)) await sendProjectTurn(client, projectID, text, recipient ?? { agentID: MAIN_AGENT_ID }, openCode);
    else await tasksRuntime(client).submit(text, { projectID });
  };
  return { entries, openCode, replyModel, send, composer: { notice, overrideModel: openCode ? "opencode/auto" : undefined, sendDisabled: !!reason, onDraftChange } };
}
