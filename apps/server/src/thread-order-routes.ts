// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Einen Agenten im Gespräch an einer geteilten Seite beauftragen (#790, docs/sharing.md).
//
//   GET  /share/v1/pages/<pageID>/orders                 wer das Gespräch lesen darf, sieht die Aufträge darin
//   POST /share/v1/pages/<pageID>/orders                 {id, agentID, body, threadID?}: nur Besitzer und Admin-Konten
//   POST /share/v1/pages/<pageID>/orders/<id>/cancel     nur Besitzer und Admin-Konten
//
// Mitglieder und Gäste lesen und schreiben mit, erteilen aber noch keine Aufträge: Dafür fehlen Rechte je Agent und
// Team (#729, #730). Ein Auftrag läuft auf Kosten und mit dem Modell des Workspace.

import type { AgentStore, ModelEngine } from "@based/brain";
import { atomically, SERVER_ACTOR, type AuditLog } from "./audit.js";
import { commentAccess } from "./comment-access.js";
import type { Logger } from "./log.js";
import type { MemberAccounts } from "./members.js";
import { error, json, type RouteContext, type RouteResult, type Router } from "./router.js";
import { guarded, jsonBody, principalOf } from "./share-routes.js";
import type { ShareService } from "./share.js";
import type { SyncService } from "./sync.js";
import { ThreadOrders, type ThreadOrderResult } from "./thread-orders.js";

const NOT_ALLOWED = "Only the owner and admins can ask agents here. You can still write in this conversation.";

export interface ThreadOrderRoutes {
  sync: SyncService;
  share: ShareService;
  agents: AgentStore;
  members: MemberAccounts;
  audit: AuditLog;
  /** Ohne Modell lassen sich Gespräche lesen, aber keine Aufträge erteilen. */
  model: ModelEngine | undefined;
  allowed: (runID: string) => boolean;
  now: () => number;
  log: Logger;
}

const answer = (r: ThreadOrderResult): RouteResult => r.ok ? json(r.order) : error(r.message, r.status);

export function registerThreadOrders(router: Router, o: ThreadOrderRoutes): { recheck: () => void; stop: () => Promise<void> } {
  const store = o.sync.store;
  const orders = new ThreadOrders({
    db: o.sync.db, store, agents: o.agents, model: o.model, allowed: o.allowed, now: o.now, log: o.log,
    asServer: work => o.audit.during(() => SERVER_ACTOR, work),
  });
  const unobserve = store.observe(() => orders.recheck());

  /** Nur der Besitzer und Admin-Konten, nie ein verbundenes Programm oder ein Gast. */
  const mayOrder = (ctx: RouteContext): boolean => ctx.caller?.kind === "owner";
  const accessOf = (ctx: RouteContext) => commentAccess(store, o.share, principalOf(ctx.caller), ctx.params.page!);
  const nameOf = (ctx: RouteContext): string => (ctx.caller?.kind === "owner" ? o.members.byDevice(ctx.caller.device)?.name.trim() : undefined) || "Owner";
  const change = (ctx: RouteContext, work: (pageID: string) => ThreadOrderResult): RouteResult => guarded(() => {
    const { pageID, canComment } = accessOf(ctx);
    if (!mayOrder(ctx) || !canComment) return error(NOT_ALLOWED, 403);
    return answer(atomically(o.audit, () => work(pageID)));
  });

  router.add("GET", "/share/v1/pages/:page/orders", ctx => guarded(() => {
    const { pageID, canComment } = accessOf(ctx);
    const manage = mayOrder(ctx) && canComment;
    const reason = manage ? orders.unavailable() : NOT_ALLOWED;
    return json({ canOrder: reason === undefined, ...(reason !== undefined && { reason }), agents: reason === undefined ? orders.choices() : [], orders: orders.list(pageID, manage) });
  }), { access: "shared" });
  router.add("POST", "/share/v1/pages/:page/orders", ctx => change(ctx, pageID =>
    orders.create(pageID, jsonBody(ctx), { author: "owner", name: nameOf(ctx) })), { access: "shared", bodyLimit: 64 * 1024 });
  router.add("POST", "/share/v1/pages/:page/orders/:order/cancel", ctx => change(ctx, pageID =>
    orders.cancel(pageID, ctx.params.order!)), { access: "shared", bodyLimit: 1024 });

  return { recheck: () => orders.recheck(), stop: async () => { unobserve(); await orders.stop(); } };
}
