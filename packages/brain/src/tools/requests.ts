// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Rückfrage in der Inbox (docs/agent-parity-matrix.md, Entscheidung 3): Was ein Agent nie allein darf – endgültig
// löschen, Papierkorb leeren –, läuft nicht, sondern wird als Lauf „Needs you“ abgelegt. Der Aufruf (Name,
// Argumente, Urheber) steht im Record; ausgeführt wird er erst, wenn ein Mensch in Based „Allow“ klickt.
// Von außen (resolve_inbox) lässt sich so eine Rückfrage nicht beantworten, auch nicht mit einer allow-Regel.
import type { Author, JSONValue, WorkspaceStore } from "@based/core";
import { AgentStore } from "../agents/store.js";
import { AGENT_TYPE, defaultMainAgent, getRecord, MAIN_AGENT_ID, RUN_TYPE, toMs } from "../agents/records.js";
import type { AgentData, Rec, RunData } from "../agents/records.js";
import { ToolError } from "./base.js";
import type { ToolHost } from "../engine.js";

export const REQUEST_KIND = "request" as const;

/**
 * Hat der Mensch Agenten „Work freely“ gegeben? Nur dann laufen Dinge ohne Rückfrage, die sonst eine Frage in der
 * Inbox sind (teilen, Skills ändern). Endgültiges Löschen fragt immer.
 */
export function agentsWorkFreely(store: WorkspaceStore): boolean {
  return (getRecord<AgentData>(store, AGENT_TYPE, MAIN_AGENT_ID)?.data ?? defaultMainAgent()).permissions?.mode === "free";
}

/** Rückfrage anlegen. Gibt die Antwort an den Agenten zurück. */
export function createToolRequest(store: WorkspaceStore, o: { name: string; input: JSONValue; actor: Author; title: string; place?: string; preview?: string | undefined; onCreated?: ((id: string) => void) | undefined }): string {
  const agents = new AgentStore(store);
  const same = agents.runs().find((r) => r.data.kind === REQUEST_KIND && r.data.status === "needsYou" && r.data.agentID === o.actor.name && r.data.approval?.name === o.name && JSON.stringify(r.data.approval.arguments) === JSON.stringify(o.input));
  if (same) return `Already asked (request ${same.id}); the user hasn't answered yet. Nothing was changed.`;
  const run = agents.createRun({
    kind: REQUEST_KIND, status: "needsYou", agentID: o.actor.name, title: o.title,
    approval: { callID: "request", name: o.name, arguments: o.input },
    ...(o.preview ? { preview: o.preview } : {}),
    requestedBy: { kind: o.actor.kind, name: o.actor.name, ...(o.actor.model ? { model: o.actor.model } : {}) },
  } as unknown as Parameters<AgentStore["createRun"]>[0]);
  try { o.onCreated?.(run.id); }
  catch {
    agents.updateRun(run.id, { status: "failed", result: "Could not register this request.", approval: null });
    throw new ToolError("Could not register this request.");
  }
  // BSD-609: der Satz sagt der KI-App, dass die Anfrage in Based wartet und wo (Beta: Settings → Connect AI apps).
  return `Asked the user in ${o.place ?? "Based's inbox"} (request ${run.id}): “${o.title}”. The request waits there until they answer. Nothing was changed yet; it runs when the user allows it. Check with get_run.`;
}

export const isToolRequest = (d: RunData | undefined): boolean => d?.kind === (REQUEST_KIND as string);

/**
 * Antwort des Menschen. `run` führt den gespeicherten Aufruf als freigegeben aus (WorkspaceTools.callApproved).
 * Nur aus Based heraus aufrufen (Knopf in der Inbox), nie aus einem Werkzeug.
 */
type Run = (name: string, input: JSONValue, actor: Author) => { text: string; isError: boolean };

export function resolveToolRequest(store: WorkspaceStore, runID: string, ok: boolean, run: Run, has: (name: string) => boolean = () => true): string {
  const agents = new AgentStore(store);
  const rec = getRecord<RunData>(store, RUN_TYPE, runID);
  if (!rec || !isToolRequest(rec.data)) throw new ToolError(`No request with id ${runID}`);
  const a = rec.data.approval;
  if (rec.data.status !== "needsYou" || !a) throw new ToolError("This request is already answered.");
  if (!ok) {
    agents.updateRun(runID, { status: "cancelled", result: `Declined: ${rec.data.title}`, approval: null, lease: null });
    return "Declined.";
  }
  if (!has(a.name)) {
    // Zustimmung vermerken; der Host mit diesem Werkzeug (der Server) führt aus.
    agents.updateRun(runID, { status: "queued", approval: null, lease: null, resume: { ...a, ok: true } });
    return "Allowed. Your Based server carries it out.";
  }
  return finish(store, runID, rec.data, a, run);
}

function finish(store: WorkspaceStore, runID: string, d: RunData, a: { name: string; arguments: unknown }, run: Run): string {
  const by = d.requestedBy as Author | undefined;
  const out = run(a.name, a.arguments as JSONValue, by ?? { kind: "agent", name: d.agentID });
  new AgentStore(store).updateRun(runID, { status: out.isError ? "failed" : "done", result: out.text, approval: null, lease: null, resume: null } as Parameters<AgentStore["updateRun"]>[1]);
  return out.text;
}

/** Rückfragen, denen der Mensch auf einem anderen Gerät zugestimmt hat und die nur dieser Host ausführen kann. */
export function runApprovedRequests(store: WorkspaceStore, run: Run, has: (name: string) => boolean): number {
  let n = 0;
  for (const r of new AgentStore(store).runs()) {
    const res = r.data.resume;
    if (!isToolRequest(r.data) || r.data.status !== "queued" || !res?.ok || !has(res.name)) continue;
    finish(store, r.id, r.data, res, run);
    n++;
  }
  return n;
}

/**
 * Zugestimmte Rückfragen für Werkzeuge eines anderen Hosts (Mail, CalDAV am Server: asynchron, nicht in
 * `WorkspaceTools`). Jede Rückfrage wird vor dem Aufruf auf „running“ gesetzt, damit sie nur einmal läuft – auch wenn
 * der Store während des Aufrufs wieder meldet. Gibt zurück, wie viele liefen.
 */
export async function runApprovedHostRequests(store: WorkspaceStore, host: ToolHost, gate?: {
  claim(id: string, name: string, args: unknown): boolean;
  finish(id: string, result: "done" | "uncertain"): void;
}): Promise<number> {
  const agents = new AgentStore(store);
  const names = new Set(host.specs.map((s) => s.name));
  let n = 0;
  for (const r of agents.runs()) {
    const res = r.data.resume;
    if (!isToolRequest(r.data) || r.data.status !== "queued" || !res?.ok || !names.has(res.name)) continue;
    const fresh = getRecord<RunData>(store, RUN_TYPE, r.id)?.data;
    if (!fresh || fresh.status !== "queued" || !isToolRequest(fresh) || JSON.stringify(fresh.resume) !== JSON.stringify(res)) continue;
    if (gate && !gate.claim(r.id, res.name, res.arguments)) {
      agents.updateRun(r.id, { status: "failed", result: "Approval invalid, expired or already used. Check the outcome before requesting again.", resume: null });
      continue;
    }
    agents.updateRun(r.id, { status: "running" });
    let out: { text: string; isError: boolean };
    try {
      out = await host.call(res.name, res.arguments as JSONValue);
    } catch (e) {
      out = { text: `Tool ${res.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
    }
    gate?.finish(r.id, out.isError ? "uncertain" : "done");
    agents.updateRun(r.id, { status: out.isError ? "failed" : "done", result: out.text, approval: null, lease: null, resume: null } as Parameters<AgentStore["updateRun"]>[1]);
    n++;
  }
  return n;
}

/** BSD-609: Eine offene Rückfrage, wie die Liste in Based Notes Beta sie zeigt (Frage, App, was passiert). */
export interface OpenToolRequest {
  id: string;
  /** „Delete forever: “Old notes”“ */
  question: string;
  /** Name der KI-App (MCP-Client), z. B. „claude-code“; ohne Namen „An AI app“. */
  app: string;
  /** Ein Satz: was beim Erlauben passiert. */
  effect: string;
  /** Zeitpunkt der Frage (ms seit 1970). */
  askedAt: number;
  /** Was der Aufruf ändern würde (Probelauf beim Anlegen), wenn es eine Vorschau gibt. */
  preview?: string;
}

const EFFECTS: Readonly<Record<string, string>> = {
  delete_forever: "Allowing deletes it for good. It can't be restored from the Trash.",
  empty_trash: "Allowing deletes every page in the Trash for good. They can't be restored.",
  share_page: "Allowing gives people outside this workspace access to the page.",
  mail_send: "Allowing sends this email from your account. It can't be taken back.",
  calendar_invite: "Allowing sends calendar invitations to the guests.",
  workspace_calendar_delete_event: "Allowing deletes this event from Based Calendar. Any linked task stays.",
  calendar_delete_event: "Allowing deletes the event from your calendar.",
};

/** Was beim Erlauben passiert (ein Satz für Menschen). */
export function requestEffect(name: string): string {
  return EFFECTS[name] ?? "Allowing lets the app make this change in your workspace.";
}

/** Offene Rückfragen (Status „needsYou“), neueste zuerst. Reine Funktion über die Runs aus dem AgentStore. */
export function openToolRequests(runs: readonly Rec<RunData>[]): OpenToolRequest[] {
  return runs
    .filter((r) => isToolRequest(r.data) && r.data.status === "needsYou" && r.data.approval)
    .map((r) => {
      const by = r.data.requestedBy as { name?: unknown } | undefined;
      // Ohne Namen (über HTTP nennt der Client ihn nicht bei jedem Aufruf) heißt der Urheber „MCP client“ (BSD-522).
      const named = typeof by?.name === "string" ? by.name.trim() : "";
      const app = named && named !== "MCP client" ? named : "An AI app";
      return { id: r.id, question: r.data.title, app, effect: requestEffect(r.data.approval!.name), askedAt: toMs(r.data.startedAt), ...(r.data.preview ? { preview: r.data.preview } : {}) };
    })
    .sort((a, b) => b.askedAt - a.askedAt);
}

/**
 * BSD-609: Antwort aus einer Oberfläche ohne Agenten-Werkzeuge (Based Notes Beta lädt sie nicht, BSD-595). Ablehnen
 * schließt die Anfrage; Erlauben vermerkt die Zustimmung am Lauf, und der Server, der die Anfrage angelegt hat, führt
 * sie aus (`runApprovedRequests`). Hier läuft nie ein Werkzeug.
 */
export function answerToolRequest(store: WorkspaceStore, runID: string, ok: boolean): string {
  return resolveToolRequest(store, runID, ok, () => { throw new ToolError("This host doesn't run requests."); }, () => false);
}
