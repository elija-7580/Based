// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, type AgentSnapshot, type ChatImage } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { brainSettings } from "../brain/settings.js";
import { PictureDraft } from "../components/PictureDraft.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { serverRuntime } from "./serverRuntime.js";

const byWorkspace = new WeakMap<object, Map<string, PictureDraft>>();
export function agentPictureDraft(client: object, key: string) {
  let drafts = byWorkspace.get(client);
  if (!drafts) byWorkspace.set(client, drafts = new Map());
  let draft = drafts.get(key);
  if (!draft) drafts.set(key, draft = new PictureDraft());
  return draft;
}

// A server login can change even when the URL stays the same. Keep its token out of the key.
const sessions = new WeakMap<object, number>();
let sessionID = 0;
function session(server: object | undefined) {
  if (!server) return;
  if (!sessions.has(server)) sessions.set(server, ++sessionID);
  return sessions.get(server);
}

export function pictureTarget(snap: AgentSnapshot | undefined, projectID: string, overrideModel?: string) {
  const lead = projectID ? snap?.projects.find(p => p.id === projectID)?.data.lead : undefined;
  const profile = lead ? snap?.agents?.find(a => a.id === lead.agentID)?.data : snap?.main;
  const server = syncConfig.get();
  const target = { projectID, agentID: lead?.agentID ?? MAIN_AGENT_ID, squadID: lead?.squadID,
    model: overrideModel ?? (profile?.model || (server && serverRuntime().serverModel()?.ref)), account: profile?.account };
  return { key: JSON.stringify([session(server), target]), target, login: session(server), overrideModel };
}

const attempts = new WeakMap<readonly ChatImage[], { key: string; text: string; context: string | undefined; id: string }>();
const uncertain = "Check the conversation before retrying. Pictures kept in this window.";

/** A lost response must not create a second run. A different batch has a different identity. */
export async function sendAgentPictures(draft: PictureDraft, caption: string, destination: ReturnType<typeof pictureTarget> | undefined, context?: string) {
  if (!destination || !draft.matches(destination.key)) throw new Error("Recipient or model changed. Remove and paste the pictures again.");
  if (destination.overrideModel) throw new Error("Choose the agent default to send pictures.");
  if (pastedSecret(caption) || caption.trimStart().startsWith("/")) throw new Error("Remove any keys and commands before sending pictures.");
  const server = syncConfig.get();
  const { target, key } = destination;
  if (!server || session(server) !== destination.login || !target.model || !serverRuntime().owns() || isGuest())
    throw new Error("Connect a server that runs your agents and choose an image model. Pictures kept.");
  const images = draft.snapshot().images;
  const text = caption.trim() || "Describe the attached images.";
  let attempt = attempts.get(images);
  const retry = !!attempt;
  if (attempt && (attempt.key !== key || attempt.text !== text)) throw new Error(uncertain);
  if (!attempt) {
    attempt = { key, text, context, id: crypto.randomUUID() };
    attempts.set(images, attempt);
  }
  const { id } = attempt;
  const endpoint = server.url.replace(/\/+$/, "") + "/agents/v1/picture-turns";
  const headers = { Authorization: "Bearer " + server.token, "Content-Type": "application/json" };
  try {
    const status = () => fetch(endpoint + "/" + id, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000) });
    // Check a lost receipt before re-uploading. A retry always keeps the original run ID.
    let reply = retry ? await status() : undefined;
    if (!reply || reply.status === 404) {
      // A different view can recover the receipt, never resubmit with a different context.
      if (syncConfig.get() !== server || attempt.context !== context) throw new Error(uncertain);
      reply = await fetch(endpoint, { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ ...target, images, text, id, context, keepDecisions: brainSettings().getState().memories.decide !== false }) });
    }
    for (let i = 0; i < 960; i++) {
      if (!reply.ok) break;
      const state = await reply.json() as { id?: string; status?: string };
      if (state.id !== id) break;
      if (state.status === "done" || state.status === "needsYou") { attempts.delete(images); return; }
      if (state.status === "failed" || state.status === "cancelled") {
        attempts.delete(images);
        throw new Error(uncertain);
      }
      if (state.status !== "running" && state.status !== "queued") break;
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (syncConfig.get() !== server) break;
      reply = await status();
    }
  } catch { throw new Error(uncertain); }
  throw new Error("Check your server version, model and conversation before retrying. Pictures kept.");
}
