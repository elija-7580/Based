// Teilen über den Sync-Server (docs/sharing.md): Zugangsliste einer Seite, veröffentlichen, Links anlegen und
// widerrufen, Rollen von Personen ändern. Nur HTTP; die Oberfläche (Share-Panel) bleibt dünn.

import { limitedFetch } from "./deadline.js";

export type ShareRole = "view" | "comment" | "edit" | "full";
export type ShareLinkKind = "access" | "invite" | "publish";

export const SHARE_ROLE_LABEL: Record<ShareRole, string> = { full: "Full access", edit: "Can edit", comment: "Can comment", view: "Can view" };
/** Rollen, die ein Link ohne Konto haben darf (nie „Full access“). */
export const LINK_ROLES: readonly ShareRole[] = ["view", "comment", "edit"];

export interface ShareLinkInfo {
  id: string;
  kind: ShareLinkKind;
  role: ShareRole;
  pageID: string;
  label: string | null;
  active: boolean;
  inherited?: boolean;
  createdAt?: string;
  expiresAt?: string;
  /** Publish: `/p/<id>`; beim Anlegen eines Access-/Invite-Links: `/s/<geheimnis>` (nur in dieser Antwort). */
  path?: string;
  /** BSD-236 (Publish): fremde Embeds werden als Rahmen gezeigt (Opt-in); sonst als Link-Karte. */
  allowEmbeds?: boolean;
}

export interface SharePerson {
  id: string;
  userID: string;
  name: string;
  pageID: string;
  role: ShareRole;
  inherited?: boolean;
}

/** Block, Wortlaut und Anfang (UTF-16) beim Schreiben des Kommentars. */
export interface CommentAnchor { blockID: string; quote: string; start: number }

export interface PageComment {
  threadID?: string;
  id: string;
  atMs: number;
  /** „agent“: Antwort auf einen Auftrag im Gespräch (#790); ältere Apps zeigen sie mit ihrem Namen. */
  author: "owner" | "user" | "link" | "agent";
  /** Nur an Antworten von Agenten: der Auftrag und die Nachricht, zu der die Antwort gehört. */
  order?: { id: string; messageID: string };
  name: string;
  body: string;
  editedAtMs?: number;
  /** Nur am Startkommentar: Gespräch erledigt. */
  resolvedAtMs?: number;
  resolvedBy?: string;
  /** Aus einem anderen Dienst übernommen, z. B. „notion“; `name` und Zeit stammen von dort. */
  from?: string;
  /** Nur am Startkommentar: die Textstelle, um die es geht. */
  anchor?: CommentAnchor;
  /** Was der Fragende darf; fehlt bei älteren Servern (dann nichts davon). */
  canEdit?: boolean;
  canDelete?: boolean;
  canResolve?: boolean;
}

export type PageOrderStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/** Ein Auftrag an einen Agenten in einem Gespräch an der Seite (#790). */
export interface PageOrder {
  id: string;
  threadID: string;
  /** Die Nachricht, die den Auftrag erteilt hat. */
  messageID: string;
  agent: string;
  /** Wer ihn erteilt hat. */
  by: string;
  status: PageOrderStatus;
  answerID?: string;
  /** Warum keine Antwort kam, in einem Satz. */
  reason?: string;
  canCancel: boolean;
}

export interface PageOrders {
  canOrder: boolean;
  /** Warum hier niemand gefragt werden kann. */
  reason?: string;
  /** `role` unterscheidet Agenten mit gleichem Namen. */
  agents: Array<{ id: string; name: string; role?: string }>;
  orders: PageOrder[];
}

/** `id` vergibt die App (kleingeschriebene UUID): Dieselbe Kennung ergibt auch nach einer Wiederholung nur einen Auftrag. */
export interface NewPageOrder { id: string; agentID: string; body: string; threadID?: string }

export interface PageAccess {
  pageID: string;
  people: SharePerson[];
  links: ShareLinkInfo[];
}

export class ShareAPIError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ShareAPIError";
  }
}

/** Die Anfrage kam an, ihre Antwort nicht lesbar zurück: Ob etwas entstanden ist, zeigt erst der neu geladene Stand. */
const UNREADABLE_ANSWER = "The server's answer didn't arrive completely. Check whether the change is there before you try again.";

/** Verständliche Meldung für eine Antwort des Servers. */
export function shareErrorMessage(e: unknown): string {
  if (e instanceof ShareAPIError) {
    if (e.status === 401) return "The server didn't accept the token. Check Settings → Sync & server.";
    if (e.status === 403) return e.message && e.message !== "forbidden" ? e.message : "You need full access to share this page.";
    if (e.status === 404) return "This page isn't on the server yet. Wait for it to sync, then try again.";
    return e.message || `The server answered ${e.status}.`;
  }
  if (e instanceof TypeError) return "Can't reach the server. Check your connection and Settings → Sync & server.";
  return e instanceof Error ? e.message : String(e);
}

/** Vollständige URL eines Server-Pfads (`/p/…`, `/s/…`). */
export function shareURL(server: string, path: string): string {
  return server.replace(/\/+$/, "") + path;
}

export class ShareAPI {
  private readonly base: string;
  private readonly fetcher: typeof fetch;

  constructor(readonly opts: { url: string; token: string; fetch?: typeof fetch; requestLimitMs?: number }) {
    this.base = opts.url.replace(/\/+$/, "");
    // Mit Zeitgrenze: Nach einem Netzwechsel bliebe eine offene Anfrage sonst für immer stehen, samt gesperrter Knöpfe.
    this.fetcher = limitedFetch(opts.fetch ?? ((...a) => fetch(...a)), opts.requestLimitMs);
  }

  private async request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown, answer: "data" | "none" = "data"): Promise<T> {
    const init: RequestInit = { method, headers: { Authorization: `Bearer ${this.opts.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) } };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await this.fetcher(this.base + path, init);
    const data = (await res.json().catch(() => undefined)) as { error?: string } | null | undefined;
    if (!res.ok) throw new ShareAPIError(res.status, data?.error ?? "");
    // Angekommen, aber die Antwort ist abgeschnitten: kein Erfolg melden, der keinen Link und keinen Kommentar enthält.
    if (answer === "data" && (typeof data !== "object" || data === null)) throw new ShareAPIError(res.status, UNREADABLE_ANSWER);
    return data as T;
  }

  /** Wer man für den Server ist; `shareURL`: Adresse des öffentlichen Tors (Etappe 6), unter der Links für alle aufgehen. */
  me(): Promise<{ kind: string; name: string; shareURL?: string }> {
    return this.request("GET", "/share/v1/me");
  }

  pageComments(pageID: string): Promise<{ canComment: boolean; comments: PageComment[] }> {
    return this.request("GET", `/share/v1/pages/${encodeURIComponent(pageID)}/comments`);
  }

  addPageComment(pageID: string, body: string, threadID?: string, anchor?: CommentAnchor): Promise<PageComment> {
    return this.request("POST", `/share/v1/pages/${encodeURIComponent(pageID)}/comments`, { body, threadID, anchor });
  }

  async changePageComment(pageID: string, id: string, change: { body: string } | { resolved: boolean } | { remove: true }): Promise<void> {
    const path = `/share/v1/pages/${encodeURIComponent(pageID)}/comments/${encodeURIComponent(id)}`;
    if ("remove" in change) await this.request("DELETE", path, undefined, "none");
    else await this.request("PATCH", path, change, "none");
  }

  /** Die Aufträge an Agenten in den Gesprächen dieser Seite; ältere Server antworten mit 404. */
  pageOrders(pageID: string): Promise<PageOrders> {
    return this.request("GET", `/share/v1/pages/${encodeURIComponent(pageID)}/orders`);
  }

  addPageOrder(pageID: string, order: NewPageOrder): Promise<PageOrder> {
    return this.request("POST", `/share/v1/pages/${encodeURIComponent(pageID)}/orders`, order);
  }

  cancelPageOrder(pageID: string, id: string): Promise<PageOrder> {
    return this.request("POST", `/share/v1/pages/${encodeURIComponent(pageID)}/orders/${encodeURIComponent(id)}/cancel`, {});
  }

  access(pageID: string): Promise<PageAccess> {
    return this.request("GET", `/share/v1/pages/${encodeURIComponent(pageID)}`);
  }

  /** `op`: Kennung der Handlung. Der Browser wiederholt eine Anfrage ohne Antwort von selbst; dieselbe Kennung gibt denselben Link. */
  createLink(pageID: string, kind: ShareLinkKind, role: ShareRole, { op, ...opts }: { label?: string; expiresInDays?: number; uses?: number; op?: string } = {}): Promise<ShareLinkInfo & { secret?: string }> {
    return this.request("POST", "/share/v1/links" + (op ? `?op=${encodeURIComponent(op)}` : ""), { pageID, kind, role, ...opts });
  }

  /** Veröffentlichen; eine schon veröffentlichte Seite behält ihren Link. */
  publish(pageID: string): Promise<ShareLinkInfo> {
    return this.createLink(pageID, "publish", "view");
  }

  /** BSD-236: fremde Embeds auf einer veröffentlichten Seite erlauben oder wieder verbieten. */
  setEmbeds(linkID: string, allow: boolean): Promise<ShareLinkInfo> {
    return this.request("POST", `/share/v1/links/${encodeURIComponent(linkID)}/embeds`, { allow });
  }

  async revoke(linkID: string): Promise<void> {
    await this.request("POST", `/share/v1/links/${encodeURIComponent(linkID)}/revoke`, {}, "none");
  }

  async setRole(userID: string, pageID: string, role: ShareRole | null): Promise<void> {
    await this.request("POST", "/share/v1/grants", { userID, pageID, role }, "none");
  }
}

/** Der aktive, direkt auf der Seite liegende Publish-Link (vererbte zählen nicht als „diese Seite veröffentlicht“). */
export function publishedLink(access: PageAccess | undefined): ShareLinkInfo | undefined {
  return access?.links.find((l) => l.kind === "publish" && l.active && !l.inherited);
}
