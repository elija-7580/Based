// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { inboxRows, rowSummary, type AgentSnapshot } from "@based/brain";
import type { Review } from "../inbox/approval.js";
import { commandVisible } from "../shell/beta.js";
import { syncConfig } from "../shell/storage.js";
import { syncProblem } from "../shell/syncText.js";
import type { StoreClient } from "../worker/client.js";

type Source = Pick<StoreClient, "agents" | "getState">;

// Only the paired watch, on demand. Never send a workspace ID, revision or reusable permission.
// A refresh invalidates previous tickets. The worker rechecks the original revision atomically.
export function watchReview(client: Source) {
  const tickets = new Map<string, Pick<Review, "revision" | "id">>();
  let expires = 0, generation = 0;
  let reviewing = false;
  let server = syncConfig.get();
  const invalidate = () => { tickets.clear(); generation++; reviewing = false; };
  const available = () => {
    const state = client.getState();
    return state.ready && state.status.persistent && !state.status.storageGone && state.status.state !== "readonly" && commandVisible("notifications");
  };
  // A reachable phone can still be showing yesterday's requests. Local-only workspaces have no server to wait for.
  const current = () => {
    const { status } = client.getState();
    return !status.serverChange && !status.arriving &&
      ((status.state === "synced" && !syncProblem(status)) || (status.state === "local" && !syncConfig.get() && !syncConfig.unread()));
  };
  const stateChanged = () => {
    if (reviewing && (!available() || !current() || server !== syncConfig.get())) invalidate();
  };

  const review = async (action: string, ticket: string) => {
    if (!available()) { invalidate(); return { status: "unavailable" }; }
    if (action === "list") {
      invalidate();
      const request = generation;
      server = syncConfig.get();
      reviewing = current();
      const [snapshot, requests] = await Promise.all([
        client.agents<AgentSnapshot>({ op: "snapshot" }), client.agents<Review[]>({ op: "pendingReviews" }),
      ]);
      if (request !== generation || server !== syncConfig.get()) return { status: "expired" };
      if (!available()) return { status: "unavailable" };
      const canDecide = reviewing && current();
      expires = Date.now() + 120_000;
      const rows = inboxRows(snapshot.notifications ?? []);
      const items = requests.slice(0, 4).map(r => {
        const title = r.question;
        const body = [r.app, r.tool, r.effect, r.preview, r.details].filter(Boolean).join("\n\n");
        if (title.length + body.length > 1000) return { title: title.slice(0, 100), body: "Review the full request on iPhone." };
        if (!canDecide) return { title, body };
        const ticket = crypto.randomUUID();
        tickets.set(ticket, { id: r.id, revision: r.revision });
        return { title, body, ticket };
      });
      const notes = rows.slice(0, 8).map(row => ({
        title: rowSummary(row).slice(0, 120), body: (row.head.body ?? "").slice(0, 300), at: row.atMs, unread: row.unseen,
      }));
      return { status: canDecide ? "ok" : "preview", items, notes, total: rows.length, pending: requests.length };
    }
    if (action !== "allow" && action !== "decline") return { status: "unavailable" };
    if (!current()) { invalidate(); return { status: "sync" }; }
    const request = tickets.get(ticket);
    if (!request || server !== syncConfig.get() || Date.now() >= expires) return { status: "expired" };
    tickets.delete(ticket);
    const status = await client.agents<string>({ op: "reviewRequest", ...request, ok: action === "allow" });
    return { status: ["done", "queued", "cancelled"].includes(status) ? status : "check" };
  };
  return Object.assign(review, { invalidate, stateChanged });
}

export function installWatchReview(client: StoreClient) {
  const review = watchReview(client);
  // The bridge is installed once for this WebView. Never carry a review through a background or pairing change.
  document.addEventListener("visibilitychange", () => { if (document.hidden) review.invalidate(); });
  syncConfig.subscribe(review.invalidate);
  client.subscribe(review.stateChanged);
  Object.defineProperty(window, "basedWatchInbox", {
    value: async (action: string, ticket: string) => {
      if (document.hidden) return JSON.stringify({ status: "unavailable" });
      try { return JSON.stringify(await review(action, ticket)); }
      catch { return JSON.stringify({ status: "check" }); }
    },
  });
}
