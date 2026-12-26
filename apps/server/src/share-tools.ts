// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Freigaben über MCP brauchen die Zustimmung in der Inbox. Die Rollen prüft ShareService.
import { atomically, type AuditAction, type AuditActor, type AuditDetail, type AuditLog } from "./audit.js";
import { ToolError, type ToolCtx, type ToolDef } from "@based/brain";
import { fromSwiftDate, isRole, OWNER, ROLE_LABEL, ShareError, type LinkKind, type ShareService, type SharingLink } from "./share.js";

const KINDS: Record<string, LinkKind> = { link: "access", invite: "invite", publish: "publish" };
const str = (description?: string) => ({ type: "string", ...(description ? { description } : {}) }) as const;
const wrap = <T>(f: () => T): T => {
  try { return f(); } catch (e) { throw e instanceof ShareError ? new ToolError(e.message) : e; }
};

/** Für wen eine erlaubte Rückfrage gerade läuft: `creator` = Konto des Admins (sein Link endet mit ihm), `actor` fürs Protokoll. */
export interface ShareToolRun { creator?: string | undefined; actor?: AuditActor | undefined }

export function shareTools(share: ShareService, base = "", { run, audit }: { run?: () => ShareToolRun | undefined; audit?: AuditLog } = {}): (ctx: ToolCtx) => ToolDef[] {
  const url = (l: SharingLink, secret?: string) => (l.kind === "publish" ? `${base}/p/${encodeURIComponent(l.id)}` : secret ? `${base}/s/${secret}` : undefined);
  const note = (action: AuditAction, page: string | undefined, detail: AuditDetail) =>
    audit?.add(action, { actor: run?.()?.actor, target: { kind: "page", id: page }, detail: { ...detail, agent: true } });
  const day = (d: number | undefined) => (d === undefined ? "" : new Date(fromSwiftDate(d)).toISOString().slice(0, 10));
  return (ctx) => {
    const kindOf = (a: Record<string, unknown>): LinkKind => {
      const k = KINDS[typeof a.kind === "string" ? a.kind : "link"];
      if (!k) throw new ToolError("kind must be link, invite or publish");
      return k;
    };
    const roleOf = (a: Record<string, unknown>, kind: LinkKind) => {
      const r = typeof a.role === "string" ? a.role : "view";
      if (!isRole(r)) throw new ToolError(`role must be one of: ${Object.keys(ROLE_LABEL).join(", ")}`);
      if (kind === "publish" && r !== "view") throw new ToolError("Published pages are read-only (role: view).");
      if (kind === "access" && r === "full") throw new ToolError("A link can't give full access; use kind: invite.");
      return r;
    };
    return [
      {
        group: "pages", write: false,
        spec: { name: "list_shares", description: "Who has access to a page: people, links, invites and whether it is published (also what it inherits from pages above).", inputSchema: { type: "object", additionalProperties: false, required: ["id"], properties: { id: str("Page id") } } },
        run: (a) => {
          const id = ctx.page(String(a.id)).id;
          const acc = share.access(id);
          if (acc.grants.length === 0 && acc.links.length === 0) return "Not shared.";
          const from = (p: string) => (p === id ? "" : ` (from “${ctx.title(p)}”)`);
          return [
            ...acc.grants.map((g) => `- ${share.userName(g.userID) ?? "Someone"} — ${ROLE_LABEL[g.role]}${from(g.pageID)} (user: ${g.userID})`),
            ...acc.links.map((l) => `- ${l.kind === "publish" ? "Published to the web" : l.kind === "invite" ? "Invite" : "Link"}${l.label ? ` “${l.label}”` : ""} — ${ROLE_LABEL[l.role]}${l.expiresAt !== undefined ? `, until ${day(l.expiresAt)}` : ""}${l.usesLeft !== undefined ? `, ${l.usesLeft} uses left` : ""}${from(l.pageID)} (share: ${l.id})${l.kind === "publish" ? ` ${url(l)}` : ""}`),
          ].join("\n");
        },
      },
      {
        group: "pages", write: true,
        ask: (a) => {
          const id = ctx.page(String(a.id)).id;
          const kind = kindOf(a);
          const role = roleOf(a, kind);
          return kind === "publish" ? `Publish “${ctx.title(id)}” to the web` : `Share “${ctx.title(id)}” by ${kind === "invite" ? "invite" : "link"} (${ROLE_LABEL[role].toLowerCase()})`;
        },
        spec: {
          name: "share_page",
          description: "Share a page: kind link (anyone with the link), invite (people join with their name) or publish (public web page, read-only). Requires approval in Based's inbox. The link is shown once.",
          inputSchema: {
            type: "object", additionalProperties: false, required: ["id"],
            properties: { id: str("Page id"), kind: { type: "string", enum: Object.keys(KINDS) }, role: str("view (default), comment, edit; full only for invites"), label: str(), expires_in_days: { type: "number", exclusiveMinimum: 0 }, uses: { type: "integer", minimum: 1, description: "Invites: how many people may join" } },
          },
        },
        run: (a) => {
          const id = ctx.page(String(a.id)).id;
          const kind = kindOf(a);
          const r = wrap(() => atomically(audit, () => {
            const made = share.createLink(kind, id, roleOf(a, kind), OWNER, {
              label: typeof a.label === "string" ? a.label : undefined,
              expiresInDays: typeof a.expires_in_days === "number" ? a.expires_in_days : undefined,
              uses: typeof a.uses === "number" ? a.uses : undefined,
              creator: run?.()?.creator,
            });
            if (made.secret) note("share_link_created", id, { kind, role: made.link.role, link: made.link.id });
            return made;
          }));
          const where = url(r.link, r.secret);
          return `${kind === "publish" ? "Published" : "Shared"} “${ctx.title(id)}” (share: ${r.link.id}, ${ROLE_LABEL[r.link.role].toLowerCase()})${where ? `: ${where}` : ""}`;
        },
      },
      {
        group: "pages", write: true,
        spec: {
          name: "revoke_share",
          description: "Take access away: a link, invite or publication by its share id, or a person's access to a page (user + id). list_shares shows both.",
          inputSchema: { type: "object", additionalProperties: false, required: [], properties: { share: str("Share id of a link, invite or publication"), user: str("User id"), id: str("Page id (with user)") } },
        },
        run: (a) => {
          if (typeof a.share === "string") { 
            wrap(() => atomically(audit, () => {
              const l = share.revokeLink(a.share as string, OWNER);
              if (l) note("share_link_revoked", l.pageID, { kind: l.kind, link: l.id });
            }));
            return "Revoked.";
          }
          if (typeof a.user === "string" && typeof a.id === "string") {
            const id = ctx.page(a.id).id, person = share.userName(a.user);
            wrap(() => atomically(audit, () => { if (share.setGrant(a.user as string, id, null, OWNER)) note("share_access_removed", id, { person }); }));
            return `Removed access to “${ctx.title(a.id)}”.`;
          }
          throw new ToolError("Give share, or user and id.");
        },
      },
    ];
  };
}
