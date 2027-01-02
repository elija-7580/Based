// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { fromOpen, said } from "@based/brain";
import { AgentStore, MAIN_AGENT_ID, validChatImages, type ChatImage, type Rec, type RunData } from "@based/brain";
import type { WorkspaceStore } from "@based/core";
import { error, json, type Router } from "./router.js";

type Target = { agentID: string; projectID: string; squadID?: string; model: string; account?: string };
type PictureTurn = Target & { id: string; images: ChatImage[]; text: string; context?: string; keepDecisions?: boolean };
const sameRecipient = (d: RunData, t: Target) => d.agentID === t.agentID && (d.projectID ?? "") === t.projectID && d.squadID === t.squadID;
const sameTarget = (d: RunData, t: Target) => sameRecipient(d, t) && (d.modelRef ?? d.model) === t.model && d.account === t.account;
const changed = () => error("Check the project, recipient and model before sending pictures.", 409);
/** The app knows these words (apps/web/src/chat/agentPictures.ts) and says that the message is already there. */
const arrivedElsewhere = () => error("This picture message already arrived with another model or account.", 409);

/** What a repeated ID gets to hear. It never starts a second run. */
function repeated({ id, data }: Rec<RunData>, t: PictureTurn) {
  if (!data.pictureCount || !sameRecipient(data, t) || data.instructions !== t.text.trim()) return changed();
  // Without an answer the model no longer matters: the sender needs to hear that this one is over.
  const ended = data.status === "failed" || data.status === "cancelled";
  return ended || sameTarget(data, t) ? json({ id, status: data.status }) : arrivedElsewhere();
}

/** The server that accepts the request also owns its queue. No image files or replay records. */
export class PictureTurns {
  private readonly pending = new Map<string, { turn: PictureTurn; timer: ReturnType<typeof setTimeout> }>();
  private readonly agents: AgentStore;
  constructor(private readonly store: WorkspaceStore) { this.agents = new AgentStore(store); }

  private forget(id: string) {
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
  }

  clear() { for (const id of this.pending.keys()) this.forget(id); }

  private recipient(t: Target) {
    if (!t.projectID) {
      if (t.agentID !== MAIN_AGENT_ID || t.squadID !== undefined) throw new Error("Unknown recipient.");
      return { agentID: MAIN_AGENT_ID };
    }
    const to = this.agents.projectRecipient(t.projectID, t.agentID === MAIN_AGENT_ID ? undefined : t);
    if (!to && t.agentID === MAIN_AGENT_ID && t.squadID === undefined) return { agentID: MAIN_AGENT_ID };
    if (!to || t.agentID === MAIN_AGENT_ID) throw new Error("Review the project lead.");
    return to;
  }

  take = (run: Rec<RunData>): readonly ChatImage[] | undefined => {
    const t = this.pending.get(run.id)?.turn;
    this.forget(run.id);
    if (!t || !sameTarget(run.data, t) || run.data.instructions !== t.text.trim()) return;
    this.recipient(t);
    return t.images;
  };

  register(router: Router, ready: () => boolean, defaultModel: () => Promise<string | undefined>) {
    router.add("POST", "/agents/v1/picture-turns", async ({ body, signal }) => {
      let t: PictureTurn;
      try { t = JSON.parse(body.toString("utf8")); } catch { return error("Invalid request.", 400); }
      if (!t || typeof t.id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(t.id)
        || typeof t.text !== "string" || !t.text.trim() || typeof t.projectID !== "string"
        || typeof t.agentID !== "string" || typeof t.model !== "string" || !t.model.includes("/")
        || !validChatImages(t.images)) return error("Invalid picture request.", 400);
      if (!ready()) return error("A server that runs this queue is required.", 409);
      const fallback = await defaultModel();
      if (!ready() || signal.aborted) return changed();
      const existing = this.agents.run(t.id);
      if (existing) return repeated(existing, t);
      if (this.store.blocks.has(t.id) || this.pending.has(t.id)) return changed();
      if (this.pending.size >= 4) return error("Wait for an earlier picture message to start.", 429);

      try {
        const to = this.recipient(t);
        const target = t.agentID === MAIN_AGENT_ID ? this.agents.main() : this.agents.agents().find(a => a.id === t.agentID)?.data;
        if (!target || (target.model || fallback) !== t.model || target.account !== t.account) return changed();
        const timer = setTimeout(() => this.forget(t.id), 15 * 60_000);
        timer.unref();
        this.pending.set(t.id, { turn: t, timer });
        const options = { id: t.id, foreign: true };
        if (t.projectID) {
          this.agents.assign(to, said(t.text), { ...options, projectID: t.projectID, pictureCount: t.images.length,
            selection: { model: t.model, ...(target.account ? { account: target.account } : {}) } });
        } else {
          this.agents.say(said(t.text), { ...options, pictures: { count: t.images.length, model: t.model },
            ...(typeof t.context === "string" ? { context: fromOpen(this.store, t.context) } : {}), keepDecisions: t.keepDecisions === true });
        }
        return json({ id: t.id, status: "queued" }, 202);
      } catch {
        this.forget(t.id);
        return changed();
      }
    }, { bodyLimit: 9 * 1024 * 1024 });
    router.add("GET", "/agents/v1/picture-turns/:id", ({ params }) => {
      const run = this.agents.run(params.id!);
      if (!run?.data.pictureCount) return error("Unknown picture message.", 404);
      if (run.data.status !== "queued" && run.data.status !== "running") this.forget(run.id);
      return json({ id: run.id, status: run.data.status });
    });
  }
}
