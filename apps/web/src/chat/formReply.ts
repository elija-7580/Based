// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, MAIN_CONVERSATION, type Rec, type RunData } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { derivedID } from "@based/core";
import type { StoreClient } from "../worker/client.js";

type Run = Rec<RunData>;
type Project = { id: string; name: string; agentID: string; squadID?: string };
// Only this window and workspace. Do not write unsubmitted form fields to the profile.
const drafts = new WeakMap<StoreClient, Map<string, string[][]>>();
export const reviewQuestion = "Can you review these answers without taking action?";

// Both clients derive the same run ID, even when they submit different answers.
// Keep the original question separate from the composer, its attachments and slash commands.
export function formReply(client: StoreClient, question: Run, runs: readonly Run[], project?: Project) {
  return (code: string) => {
    const key = derivedID("based-form-v1", project?.id ?? MAIN_CONVERSATION, question.id,
      String(question.data.retryCount ?? 0), code.trim().replaceAll("\r\n", "\n"));
    return {
      key, conversation: project ? "Project · " + project.name : "Main agent",
      answered: runs.some(r => r.id === key),
      draft: drafts.get(client)?.get(key),
      remember(values: string[][] | undefined) {
        if (!values) { drafts.get(client)?.delete(key); return; }
        let saved = drafts.get(client);
        if (!saved) drafts.set(client, saved = new Map());
        saved.set(key, values);
      },
      suffix: project ? "" : "\n\n" + reviewQuestion,
      async send(text: string) {
        if (pastedSecret(text) || question.data.status !== "done" || (!project && !text.endsWith("\n\n" + reviewQuestion))) return false;
        // A retry or cancellation may have arrived since the form was rendered.
        const current = await client.agents<Run | undefined>({ op: "run", id: question.id });
        if (!current || current.data.status !== "done" || current.data.pendingEffect
          || (current.data.retryCount ?? 0) !== (question.data.retryCount ?? 0)
          || current.data.result !== question.data.result || current.data.chatID !== question.data.chatID) return false;
        const expected = project && { agentID: project.agentID, replyTo: question.id, ...(project.squadID && { squadID: project.squadID }) };
        const saved = await (project && expected
          ? client.agents<Run>({ op: "messageProject", id: project.id, runID: key, text, expected })
          : client.agents<Run>({ op: "say", id: key, text, foreign: true }))
          .catch(() => client.agents<Run | undefined>({ op: "run", id: key }));
        if (saved?.id !== key || saved.data.instructions !== text || !saved.data.foreign) return false;
        const d = saved.data;
        return project ? d.kind === "subagent" && d.projectID === project.id && d.parentID === question.id
          && d.agentID === project.agentID && d.squadID === project.squadID && d.via === "project-reply"
          : d.kind === "chat" && d.conversation === MAIN_CONVERSATION && d.agentID === MAIN_AGENT_ID;
      },
    };
  };
}
