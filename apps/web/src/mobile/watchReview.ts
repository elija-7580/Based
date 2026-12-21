// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { inboxRows, rowSummary, type AgentSnapshot } from "@based/brain";
import type { Review } from "../inbox/approval.js";
import { commandVisible } from "../shell/beta.js";
import type { StoreClient } from "../worker/client.js";

type Source = Pick<StoreClient, "agents" | "getState">;

// Only the paired watch, on demand. Never send a workspace ID, revision or reusable permission.
// A refresh invalidates previous tickets. The worker rechecks the original revision atomically.
export function watchReview(client: Source) {
  const tickets = new Map<string, Pick<Review, "revision" | "id">>();
  let expires = 0;
  const available = () => {
    const state = client.getState();
    return state.ready && state.status.persistent && state.status.state !== "readonly" && commandVisible("notifications");
  };

  return async (action: string, ticket: string) => {
    if (!available()) return { status: "unavailable" };
    if (action === "list") {
      const [snapshot, requests] = await Promise.all([
        client.agents<AgentSnapshot>({ op: "snapshot" }), client.agents<Review[]>({ op: "pendingReviews" }),
      ]);
      if (!available()) return { status: "unavailable" };
      tickets.clear();
      expires = Date.now() + 120_000;
      const rows = inboxRows(snapshot.notifications ?? []);
      const items = requests.slice(0, 4).map(r => {
        const title = r.question;
        const body = [r.app, r.tool, r.effect, r.preview, r.details].filter(Boolean).join("\n\n");
        if (title.length + body.length > 1000) return { title: title.slice(0, 100), body: "Review the full request on iPhone." };
        const ticket = crypto.randomUUID();
        tickets.set(ticket, { id: r.id, revision: r.revision });
        return { title, body, ticket };
      });
      const notes = rows.slice(0, 8).map(row => ({
        title: rowSummary(row).slice(0, 120), body: (row.head.body ?? "").slice(0, 300), at: row.atMs, unread: row.unseen,
      }));
      return { status: "ok", items, notes, total: rows.length, pending: requests.length };
    }
    if (action !== "allow" && action !== "decline") return { status: "unavailable" };
    const request = tickets.get(ticket);
    if (!request || Date.now() >= expires) return { status: "expired" };
    tickets.delete(ticket);
    const status = await client.agents<string>({ op: "reviewRequest", ...request, ok: action === "allow" });
    return { status: ["done", "queued", "cancelled"].includes(status) ? status : "check" };
  };
}

export function installWatchReview(client: Source) {
  const review = watchReview(client);
  Object.defineProperty(window, "basedWatchInbox", {
    value: async (action: string, ticket: string) => {
      if (document.hidden) return JSON.stringify({ status: "unavailable" });
      try { return JSON.stringify(await review(action, ticket)); }
      catch { return JSON.stringify({ status: "check" }); }
    },
  });
}
