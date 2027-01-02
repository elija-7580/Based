// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { hasAttachedDocument, MAIN_AGENT_ID, type AgentSnapshot, type ChatImage } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { brainSettings } from "../brain/settings.js";
import { PictureDraft } from "../components/PictureDraft.js";
import { isGuest } from "../shell/guest.js";
import { syncConfig } from "../shell/storage.js";
import { attachmentLogin } from "./attachmentTarget.js";
import { ARRIVED_ELSEWHERE, nextDeliveryID, reportEnded } from "./knownDelivery.js";
import { serverRuntime } from "./serverRuntime.js";

const byWorkspace = new WeakMap<object, Map<string, PictureDraft>>();
export function agentPictureDraft(client: object, key: string) {
  let drafts = byWorkspace.get(client);
  if (!drafts) byWorkspace.set(client, drafts = new Map());
  let draft = drafts.get(key);
  if (!draft) drafts.set(key, draft = new PictureDraft());
  return draft;
}

export function pictureTarget(snap: AgentSnapshot | undefined, projectID: string, overrideModel?: string) {
  const lead = projectID ? snap?.projects.find(p => p.id === projectID)?.data.lead : undefined;
  const profile = lead ? snap?.agents?.find(a => a.id === lead.agentID)?.data : snap?.main;
  const server = syncConfig.get();
  const target = { projectID, agentID: lead?.agentID ?? MAIN_AGENT_ID, squadID: lead?.squadID,
    model: overrideModel ?? (profile?.model || (server && serverRuntime().serverModel()?.ref)), account: profile?.account };
  const login = attachmentLogin(server);
  return { key: JSON.stringify([login, target]), target, login, overrideModel };
}

const attempts = new WeakMap<readonly ChatImage[], { key: string; text: string; context: string | undefined; id: string; accepted?: boolean }>();
interface PictureDelivery {
  /** An ID the caller can derive again. After a restart the server finds the same message instead of running it twice. */
  id: string;
  /** Return once the server has the message. Its answer belongs to the conversation. */
  handOff?: true;
}
const uncertain = "Check the conversation before retrying. Pictures kept in this window.";

/** Only reject known limitations. Model names alone don't tell us about image support. */
export function pictureUnavailable(destination: ReturnType<typeof pictureTarget> | undefined) {
  if (destination?.overrideModel) return "Choose the agent default to send pictures.";
  if (isGuest()) return "Only workspace members can send pictures. Pictures kept.";
  const server = syncConfig.get();
  if (!server || attachmentLogin(server) !== destination?.login || !serverRuntime().owns())
    return "Connect a server that runs your agents. Pictures kept.";
  const model = destination?.target.model;
  if (!model?.includes("/")) return "Choose an image model. Pictures kept.";
  const provider = model.split("/")[0];
  const providers = serverRuntime().providerList().filter(p => p.id === provider);
  if (providers.length && !providers.some(p => p.ready)) return "Reconnect the selected provider. Pictures kept.";
}

// Never show a proxy response or provider text. It can contain private request data.
async function pictureProblem(reply: Response, upload: boolean): Promise<string> {
  const phase = upload ? "Picture upload" : "Picture status check";
  const prefix = phase + " (HTTP " + reply.status + "). ";
  if (reply.status === 401) return prefix + "Sign in to your server again.";
  if (reply.status === 403) return prefix + "This account cannot access picture messages.";
  if (reply.status === 404 || reply.status === 405) return prefix + (upload
    ? "Picture uploads are unavailable at this server address. Check the address and server version."
    : "The server could not find this picture message. Check the conversation before retrying.");
  if (reply.status === 413) return prefix + "The upload is too large. Try a smaller picture.";
  if (reply.status === 429) return prefix + "The server is busy. Wait before retrying.";
  if (upload && reply.status === 409) {
    const body = await reply.json().catch(() => undefined) as { error?: string } | undefined;
    if (body?.error === "A server that runs this queue is required.") return prefix + "This server cannot run picture messages right now.";
    if (body?.error === "This picture message already arrived with another model or account.") return ARRIVED_ELSEWHERE;
    return prefix + "Sync first, then check the recipient, account and model.";
  }
  if (upload && reply.status === 400) return prefix + "Check the selected model and use PNG or JPEG pictures.";
  return prefix + "Check the conversation before retrying.";
}

/** A lost response must not create a second run. A different batch has a different identity. */
export async function sendAgentPictures(draft: PictureDraft, caption: string, destination: ReturnType<typeof pictureTarget> | undefined, context?: string, delivery?: PictureDelivery): Promise<void> {
  if (!destination || !draft.matches(destination.key)) throw new Error("Recipient or model changed. Remove and paste the pictures again.");
  const unavailable = pictureUnavailable(destination);
  if (unavailable) throw new Error(unavailable);
  if (pastedSecret(caption) || caption.trimStart().startsWith("/")) throw new Error("Remove any keys and commands before sending pictures.");
  const server = syncConfig.get();
  const { target, key } = destination;
  if (!server) throw new Error("Reconnect your server. Pictures kept.");
  const images = draft.snapshot().images;
  const text = caption.trim() || "Describe the attached images.";
  const document = hasAttachedDocument(text);
  let attempt = attempts.get(images);
  const retry = !!attempt;
  if (attempt && (attempt.key !== key || attempt.text !== text)) throw new Error(uncertain);
  if (!attempt) {
    attempt = { key, text, context, id: delivery ? nextDeliveryID(delivery.id) : crypto.randomUUID() };
    attempts.set(images, attempt);
  }
  const { id } = attempt;
  const endpoint = server.url.replace(/\/+$/, "") + "/agents/v1/picture-turns";
  const headers = { Authorization: "Bearer " + server.token, "Content-Type": "application/json" };
  let problem = "";
  try {
    const status = () => fetch(endpoint + "/" + id, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000) });
    // Check a lost receipt before re-uploading. A retry always keeps the original run ID.
    let reply = retry ? await status() : undefined;
    let upload = false;
    if (!reply || (reply.status === 404 && !attempt.accepted)) {
      // A different view can recover the receipt, never resubmit with a different context.
      if (syncConfig.get() !== server || attempt.context !== context) throw new Error(uncertain);
      upload = true;
      reply = await fetch(endpoint, { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ ...target, images, text, id, context,
          keepDecisions: !document && brainSettings().getState().memories.decide !== false }) });
    }
    for (let i = 0; i < 960; i++) {
      if (!reply.ok) {
        // Only a definite rejection of the first POST releases the caption for editing.
        // On an uncertain retry a previous POST may still have reached the queue.
        if (upload && !retry && [400, 401, 403, 404, 405, 409, 413, 429].includes(reply.status)) attempts.delete(images);
        problem = await pictureProblem(reply, upload);
        break;
      }
      const state = await reply.json() as { id?: string; status?: string };
      if (state.id !== id) break;
      // Once the server knows this ID, a later missing receipt must never replay the upload.
      attempt.accepted = true;
      if (state.status === "done" || state.status === "needsYou") { attempts.delete(images); return; }
      if (state.status === "failed" || state.status === "cancelled") {
        attempts.delete(images);
        if (delivery) reportEnded(id);
        problem = state.status === "cancelled" ? "Picture message canceled." : "Picture message failed. Check the run in the conversation.";
        break;
      }
      if (state.status !== "running" && state.status !== "queued") break;
      if (delivery?.handOff) { attempts.delete(images); return; }
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (syncConfig.get() !== server) break;
      upload = false;
      reply = await status();
    }
  } catch { throw new Error(uncertain); }
  throw new Error(problem ? problem + " Pictures kept." : uncertain);
}
