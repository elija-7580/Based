// Teilen-Endpunkte (docs/sharing.md). Öffentlich: Publish-Seiten, Link-Landeseiten, Beitritt. Sonst `shared`:
// Owner-Token, Geräte-Token (`bdu_…`) oder Access-Link-Geheimnis (`bdl_…`), alles nach Rolle gefiltert.
//
//   GET  /p/<id>[/<pageID>]               veröffentlichte Seite (HTML, nur lesen)
//   GET  /p/<id>/<pageID>/html/<blockID>  HTML-Block als eigenes Dokument (sandbox)
//   GET  /p/<id>/asset/<hash>             Bild/Datei einer veröffentlichten Seite
//   GET  /s/<secret>[/<pageID>]           Access-Link: Seite lesen · Einladung: Beitrittsformular · Publish: Weiterleitung
//   POST /s/<secret>                      Einladung annehmen (Formular) → Geräte-Token
//   POST /share/v1/invites/accept         {secret, name, attempt?} → {token, user, pageID}
//   GET  /share/v1/me · /share/v1/snapshot · /share/v1/pages/<pageID>
//   POST /share/v1/links · /share/v1/links/<id>/revoke · /share/v1/links/<id>/role · /share/v1/grants
import { isTrashed, titleOf } from "@based/core";
import { changePageComment, commentOwner, pageDiscussion, postPageComment, type CommentViewer } from "@based/brain";
import type { AssetStore } from "./assets.js";
import { createReadStream } from "node:fs";
import { pipeline, Transform } from "node:stream";
import { ASSET_HASH } from "./assets.js";
import { clientAddress } from "./auth-guard.js";
import { PerMinute } from "./per-minute.js";
import { atomically, type AuditLog } from "./audit.js";
import type { Logger } from "./log.js";
import type { SyncService } from "./sync.js";
import { htmlBlockResponse, htmlBlockSource, htmlResponse, invitePage, joinedPage, linkGone, notPublished, PublishedPages, renderSharedPage } from "./publish.js";
import { error, json, type Caller, type RouteContext, type RouteResult, type Router } from "./router.js";
import { attemptID, isRole, linkJSON, OWNER, secureToken, ShareError, type LinkKind, type SharePrincipal, type ShareService, type SharingLink } from "./share.js";

/** Principal einer Anfrage auf einer `shared`-Route. */
export const principalOf = (caller: Caller<unknown> | undefined): SharePrincipal => (caller?.kind === "shared" ? (caller.principal as SharePrincipal) : OWNER);

function body(ctx: RouteContext): Record<string, unknown> {
  try {
    const v = JSON.parse(ctx.body.toString("utf8")) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Selbst gewählter Name des Workspace; leer oder der Standardname zählt nicht. */
const workspaceName = (name: string): string | undefined => {
  const n = name.trim();
  return n && n !== "My Workspace" ? n : undefined;
};

const failure = (e: unknown): RouteResult => {
  if (e instanceof ShareError) return error(e.message, e.status);
  throw e;
};

const guarded = (f: () => RouteResult): RouteResult => {
  try {
    return f();
  } catch (e) {
    return failure(e);
  }
};

const LINK_KINDS = new Set<LinkKind>(["access", "invite", "publish"]);

/**
 * Die Beitrittsseite kommt ohne Skript aus, darum merkt sich der Browser die Kennung seines Versuchs in einem Cookie: nur
 * für diese eine Einladung, für Skripte unsichtbar, nach einem Tag weg. Sie öffnet nichts allein; mit ihr darf derselbe
 * Browser denselben Beitritt wiederholen, wenn die Antwort ausblieb (share.ts `joined`).
 */
const JOIN_COOKIE = "based_join";
const attemptOf = (ctx: RouteContext) => attemptID(new RegExp(`(?:^|;\\s*)${JOIN_COOKIE}=([^;]*)`).exec(ctx.req.headers.cookie ?? "")?.[1]);
const encrypted = (ctx: RouteContext) => (ctx.req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() === "https";
const remembered = (ctx: RouteContext, page: RouteResult): RouteResult => page && { ...page, headers: { ...page.headers,
  "Set-Cookie": `${JOIN_COOKIE}=${attemptOf(ctx) ?? secureToken("", 32)}; Path=/s/${encodeURIComponent(ctx.params.secret!)}; Max-Age=86400; HttpOnly; SameSite=Lax${encrypted(ctx) ? "; Secure" : ""}` } };

/** Wie ein Server-Pfad als vollständige URL aussieht (für die Beitrittsseite). */
function serverURL(ctx: RouteContext, publicURL: string | undefined): string {
  if (publicURL) return publicURL.replace(/\/+$/, "");
  const host = ctx.req.headers.host ?? "localhost";
  const proto = (ctx.req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ?? "http";
  return `${proto}://${host}`;
}

export interface ShareRouteOptions {
  share: ShareService;
  sync: SyncService;
  assets: AssetStore;
  log: Logger;
  /** Öffentliche Adresse des Servers (für den Geräte-Token-Hinweis); sonst aus Host-Header. */
  serverURL?: string | undefined;
  /** BSD-235: Web-Client (Gast-Modus); Access-Links zeigen dann „Open in Based“. */
  webURL?: string | undefined;
  /** Konto des Admins hinter einer Anfrage (members.ts): seine Links enden mit ihm. */
  account?: ((caller: Caller<unknown> | undefined) => string | undefined) | undefined;
  audit?: AuditLog | undefined;
}

/**
 * BSD-235: Adresse, unter der der Web-Client einen Access-Link im Gast-Modus öffnet. Der Link steht im Fragment
 * (`#/share/…`) – Fragmente gehen nie an einen Server, das Geheimnis landet also in keinem Zugriffslog.
 */
export function guestURL(webURL: string, shareURL: string): string {
  return `${webURL.replace(/\/+$/, "")}/#/share/${encodeURIComponent(shareURL)}`;
}

/** Leiste „Open in Based“ oben auf der Leseansicht eines Access-Links (ohne Skript, CSP bleibt). */
function withOpenInBased(html: string, href: string, role: string): string {
  const label = role === "edit" ? "Open in Based to edit" : "Open in Based";
  const bar = `<p style="margin:0 0 1em;padding:.5em .75em;border-radius:6px;background:rgba(127,127,127,.12)"><a href="${escapeAttr(href)}" data-based-open>${label}</a></p>`;
  return html.replace(/<body([^>]*)>/i, (m) => m + bar);
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function registerShareRoutes(router: Router, { share, sync, assets, log, serverURL: publicURL, webURL, account, audit }: ShareRouteOptions) {
  const store = share.store;

  // Jede Annahme schreibt die Liste aller Gäste neu. Eine Klasse hinter einer Adresse kommt durch, ein Skript nicht.
  const joins = new PerMinute(60, share.nowMillis);
  const accept = (ctx: RouteContext, secret: string, name: string, attempt: string | undefined) => {
    if (!joins.take(clientAddress(ctx.req))) throw new ShareError(429, "Too many requests. Try again in one minute.");
    return atomically(audit, () => {
      const r = share.acceptInvite(secret, name, attempt), link = share.link(secret);
      if (!r.again) audit?.add("share_invite_accepted", { actor: { kind: "guest", id: r.user.id, label: r.user.name }, target: { kind: "page", id: r.pageID }, detail: { role: link?.role, link: link?.id } });
      return r;
    });
  };

  /** Freigabe ändern: gilt nur zusammen mit ihrem Protokolleintrag. */
  const change = (run: () => RouteResult) => guarded(() => atomically(audit, run));

  // MARK: Veröffentlichte Seiten
  const pages = new PublishedPages(share, share.nowMillis);
  const published = (id: string, target: string | undefined) => {
    const link = share.publishedLink(id);
    if (!link) return notPublished();
    return pages.get(link, target ?? link.pageID) ?? notPublished();
  };
  router.add("GET", "/p/:id", ({ params }) => published(params.id!, undefined), { access: "public" });
  router.add("GET", "/p/:id/:page", ({ params }) => published(params.id!, params.page), { access: "public" });
  router.add("GET", "/p/:id/:page/html/:block", ({ params }) => {
    const link = share.publishedLink(params.id!);
    const src = link ? htmlBlockSource(share, link, params.block!) : undefined;
    return src === undefined ? notPublished() : htmlBlockResponse(src);
  }, { access: "public" });

  const assetFor = (link: SharingLink | undefined, hash: string, ctx: RouteContext): RouteResult => {
    if (!link || !ASSET_HASH.test(hash) || !share.canReadAsset({ kind: "link", link }, hash)) return error("not found", 404);
    const found = assets.locate(hash);
    if (!found) return error("not found", 404);
    // Typ aus dem Verweis; nur Rasterbilder/Medien inline, alles andere als Download (nie als HTML/SVG).
    const mime = mimeFor(share, hash);
    // Der Name ist der Inhalt: Nach Ablauf reicht die Nachfrage, ob die Datei hier noch zu sehen ist.
    const etag = `"${hash}"`;
    if (ctx.req.headers["if-none-match"] === etag) return { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } };
    const inline = mime !== undefined && /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/|audio\/)/.test(mime);
    ctx.res.writeHead(200, {
      "Content-Type": inline ? mime! : "application/octet-stream",
      "Content-Length": String(found.size),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-cache",
      ETag: etag,
      ...(inline ? {} : { "Content-Disposition": "attachment" }),
    });
    if (found.size === 0) ctx.res.end();
    else {
      // Zwischen zwei Blöcken kann der Link ablaufen oder die letzte lesbare Referenz verschwinden.
      const principal = { kind: "link", link } as const;
      const check = new Transform({
        transform(chunk, _encoding, done) {
          if (!share.canReadAsset(principal, hash)) return done(new Error("Access ended"));
          done(null, chunk);
        },
      });
      pipeline(createReadStream(found.path), check, ctx.res, () => undefined);
    }
    return undefined;
  };
  router.add("GET", "/p/:id/asset/:hash", (ctx) => assetFor(share.publishedLink(ctx.params.id!), ctx.params.hash!, ctx), { access: "public" });

  // MARK: Link-Landeseiten (/s/<secret>)
  const landing = (ctx: RouteContext, secret: string, target: string | undefined) => {
    const link = share.link(secret);
    if (!link || !share.isActive(link)) {
      const back = link && share.joined(link, attemptOf(ctx));
      return back ? remembered(ctx, invitePage(titleOf(store, link.pageID), link, { joined: back.name })) : linkGone(link && share.isUsedUp(link));
    }
    switch (link.kind) {
      case "publish": return { status: 302, headers: { Location: `/p/${encodeURIComponent(link.id)}` } };
      case "invite": return remembered(ctx, invitePage(titleOf(store, link.pageID), link));
      case "access": {
        // Lesend im Browser; bearbeiten geht mit dem Geheimnis als Token in Based (Settings → Sync & server).
        const html = renderSharedPage(share, link, target ?? link.pageID, `/s/${encodeURIComponent(secret)}`);
        if (html === undefined) return linkGone();
        // BSD-235: mit Web-Client: Gast-Modus anbieten (bearbeiten nach Rolle)
        const shareURL = `${serverURL(ctx, publicURL)}/s/${encodeURIComponent(secret)}`;
        return htmlResponse(webURL ? withOpenInBased(html, guestURL(webURL, shareURL), link.role) : html);
      }
    }
  };
  router.add("GET", "/s/:secret", (ctx) => landing(ctx, ctx.params.secret!, undefined), { access: "public" });
  router.add("GET", "/s/:secret/:page", (ctx) => landing(ctx, ctx.params.secret!, ctx.params.page), { access: "public" });
  router.add("GET", "/s/:secret/asset/:hash", (ctx) => {
    const l = share.link(ctx.params.secret!);
    return assetFor(l && l.kind === "access" && share.isActive(l) ? l : undefined, ctx.params.hash!, ctx);
  }, { access: "public" });
  router.add("GET", "/s/:secret/:page/html/:block", ({ params }) => {
    const l = share.link(params.secret!);
    const src = l && l.kind === "access" && share.isActive(l) ? htmlBlockSource(share, l, params.block!) : undefined;
    return src === undefined ? linkGone() : htmlBlockResponse(src);
  }, { access: "public" });
  router.add("POST", "/s/:secret", (ctx) => {
    const secret = ctx.params.secret!;
    const link = share.link(secret);
    const attempt = attemptOf(ctx), name = new URLSearchParams(ctx.body.toString("utf8")).get("name") ?? "";
    const back = link && !share.isActive(link) ? share.joined(link, attempt)?.name : undefined;
    if (!link || link.kind !== "invite" || (!share.isActive(link) && back === undefined)) return linkGone(link && share.isUsedUp(link));
    if (back !== undefined && back !== name.trim()) return invitePage(titleOf(store, link.pageID), link, { joined: back });
    try {
      const r = accept(ctx, secret, name, attempt);
      log.info("share: invite accepted", { role: link.role });
      const base = serverURL(ctx, publicURL);
      // Der Gast-Modus des Web-Clients nimmt auch den Personen-Token: `<web>/#/share/<Server>/s/<Token>`.
      return joinedPage(titleOf(store, r.pageID), r.token, base, webURL ? guestURL(webURL, `${base}/s/${encodeURIComponent(r.token)}`) : undefined);
    } catch (e) {
      if (e instanceof ShareError) return invitePage(titleOf(store, link.pageID), link, { error: e.message, joined: back });
      throw e;
    }
  }, { access: "public", bodyLimit: 4096 });
  router.add("POST", "/share/v1/invites/accept", (ctx) => guarded(() => {
    const b = body(ctx);
    const r = accept(ctx, String(b.secret ?? ""), String(b.name ?? ""), attemptID(b.attempt));
    return json({ token: r.token, user: r.user.name, pageID: r.pageID });
  }), { access: "public", bodyLimit: 4096 });

  // MARK: Owner oder geteilter Principal
  router.add("GET", "/share/v1/me", ({ caller }) => {
    const p = principalOf(caller);
    const roots = p.kind === "owner" ? [] : share.roots(p);
    return json({
      kind: p.kind,
      name: p.kind === "owner" ? "Owner" : p.kind === "user" ? p.user.name : (p.link.label ?? "Link"),
      pages: roots.map((r) => ({ id: r.pageID, title: titleOf(store, r.pageID), role: r.role })),
      // Etappe 6: Adresse, unter der Teilen-Links für alle aufgehen (öffentliches Tor); fehlt = nur im Netz des Servers
      ...(publicURL ? { shareURL: publicURL.replace(/\/+$/, "") } : {}),
      // Ob der Server die Adresse des Web-Clients kennt (--web-url): nur dann können Gäste und Eingeladene die Seite
      // in Based öffnen, kommentieren und bearbeiten. Das Share-Panel sagt es sonst dazu.
      guestApp: Boolean(webURL),
      // Name des Workspace, aus dem geteilt wird: die Gast-Ansicht sagt damit, wessen Seite man ansieht. Der Name, den
      // jeder neue Workspace trägt, sagt das nicht und bleibt weg.
      ...(workspaceName(store.workspace.name) ? { workspace: workspaceName(store.workspace.name) } : {}),
      // Dieser Server lässt einem Gast, was er selbst in den Papierkorb gelegt hat (share.ts `canRead`): die Gast-Ansicht
      // zeigt dann ihren Papierkorb. Bei älteren Servern fehlt das Feld, dort verschwindet Gelöschtes nach dem Sync.
      ownTrash: true,
    });
  }, { access: "shared" });
  // BSD-235: welche Seite hinter einer Share-URL steht (Besitzer; die App öffnet sie dann selbst, statt der Leseansicht)
  router.add("GET", "/share/v1/resolve", ({ url }) => {
    const path = url.searchParams.get("path") ?? "";
    let pathname = path;
    try {
      pathname = new URL(path, "http://x").pathname;
    } catch {
      return error("bad path", 400);
    }
    const parts = pathname.split("/").filter((x) => x !== "").map((x) => decodeURIComponent(x));
    let link: SharingLink | undefined;
    if (parts[0] === "s" && parts[1]) link = share.link(parts[1]);
    else if (parts[0] === "p" && parts[1]) link = share.publishedLink(parts[1]);
    if (!link || !share.isActive(link)) return error("not found", 404);
    const page = parts[2] && parts[2] !== "asset" && store.blocks.has(parts[2]) ? parts[2] : link.pageID;
    return json({ kind: link.kind, linkID: link.id, pageID: page, rootPageID: link.pageID, role: link.role, title: titleOf(store, page) });
  }, { access: "owner" });
  router.add("GET", "/share/v1/snapshot", ({ caller }) => json(share.snapshot(principalOf(caller), sync)), { access: "shared" });
  // Keep comments outside the editable page tree. A guest never pushes raw author or run fields.
  const commentAccess = (ctx: RouteContext) => {
    const pageID = ctx.params.page!;
    const p = principalOf(ctx.caller);
    const page = store.blocks.get(pageID);
    const role = share.rolePage(p, pageID);
    if (!role || page?.type !== "page" || page.parent.startsWith("d:") || isTrashed(store, pageID))
      throw new ShareError(404, "Not found.");
    const canComment = !store.isReadOnly && (role === "full" || role === "edit" || role === "comment");
    const who: CommentViewer = p.kind === "owner" ? commentOwner(canComment)
      : p.kind === "user" ? { author: "user", authorID: p.user.id, name: p.user.name, canComment, moderate: canComment && role === "full" }
      : { author: "link", name: "Guest", canComment, moderate: false };
    return { pageID, who, canComment };
  };
  router.add("GET", "/share/v1/pages/:page/comments", ctx => guarded(() => {
    const { pageID, who, canComment } = commentAccess(ctx);
    const comments = pageDiscussion(store, pageID, who);
    return json({ canComment, comments });
  }), { access: "shared" });
  router.add("POST", "/share/v1/pages/:page/comments", ctx => guarded(() => {
    const { pageID, who, canComment } = commentAccess(ctx);
    if (!canComment) return error("Comment access required.", 403);
    const input = body(ctx);
    const comment = postPageComment(store, pageID, who, input.body, input.threadID, input.anchor);
    return comment ? json(comment) : error("Invalid comment or thread.", 400);
  }), { access: "shared", bodyLimit: 64 * 1024 });
  // Bearbeiten ({body}), erledigen oder wieder öffnen ({resolved}); wer was darf, steht als `can…` an jedem Kommentar.
  const changed = (r: ReturnType<typeof changePageComment>) => r === "ok" ? json({ ok: true })
    : r === "missing" ? error("This comment no longer exists.", 410)
    : r === "forbidden" ? error("You can't change this comment.", 403) : error("Invalid comment.", 400);
  router.add("PATCH", "/share/v1/pages/:page/comments/:comment", ctx => guarded(() => {
    const { pageID, who } = commentAccess(ctx);
    const input = body(ctx);
    const change = typeof input.resolved === "boolean" ? { resolved: input.resolved } : { body: input.body };
    return changed(changePageComment(store, pageID, ctx.params.comment!, who, change));
  }), { access: "shared", bodyLimit: 64 * 1024 });
  router.add("DELETE", "/share/v1/pages/:page/comments/:comment", ctx => guarded(() => {
    const { pageID, who } = commentAccess(ctx);
    return changed(changePageComment(store, pageID, ctx.params.comment!, who, { remove: true }));
  }), { access: "shared" });
  router.add("GET", "/share/v1/pages/:page", ({ caller, params }) => {
    const p = principalOf(caller);
    const pageID = params.page!;
    if (!store.blocks.has(pageID)) return error("not found", 404);
    if (share.rolePage(p, pageID) !== "full") return error("forbidden", 403);
    const a = share.access(pageID);
    const names = new Map(share.state.users.map((u) => [u.id, u.name]));
    return json({
      pageID,
      people: a.grants.map((g) => ({ id: g.id, userID: g.userID, name: names.get(g.userID) ?? "?", pageID: g.pageID, role: g.role, inherited: g.pageID !== pageID })),
      links: a.links.map((l) => ({ ...linkJSON(l, share.isActive(l)), inherited: l.pageID !== pageID })),
    });
  }, { access: "shared" });
  router.add("POST", "/share/v1/links", (ctx) => change(() => {
    const b = body(ctx);
    const kind = (b.kind ?? "access") as LinkKind;
    const role = b.role ?? "view";
    if (typeof b.pageID !== "string" || !LINK_KINDS.has(kind) || !isRole(role)) return error("pageID, kind (access|invite|publish), role (view|comment|edit|full)", 400);
    const days = b.expiresInDays === undefined || b.expiresInDays === null ? undefined : Number(b.expiresInDays);
    const uses = b.uses === undefined || b.uses === null ? undefined : Number(b.uses);
    const created = share.createLink(kind, b.pageID, role, principalOf(ctx.caller), { label: typeof b.label === "string" ? b.label : undefined, expiresInDays: days, uses, creator: account?.(ctx.caller) });
    log.info("share: link created", { kind, role });
    // Erneutes Veröffentlichen gibt denselben Link zurück und ist kein neuer Eintrag.
    if (created.secret) audit?.add("share_link_created", { target: { kind: "page", id: b.pageID }, detail: { kind, role, link: created.link.id, expiresInDays: days, uses } });
    // Das Geheimnis gibt es nur in dieser Antwort; gespeichert ist allein sein Hash.
    const path = kind === "publish" ? `/p/${created.link.id}` : created.secret ? `/s/${created.secret}` : undefined;
    return json({ ...linkJSON(created.link, true), ...(path ? { path } : {}), ...(created.secret && kind !== "publish" ? { secret: created.secret } : {}) });
  }), { access: "shared", bodyLimit: 4096, once: { unsure: "The link may already have been made. Check who has access before you try again." } });
  // BSD-236: fremde Embeds auf der veröffentlichten Seite erlauben / verbieten.
  router.add("POST", "/share/v1/links/:id/embeds", (ctx) => change(() => {
    const b = body(ctx);
    if (typeof b.allow !== "boolean") return error("allow (true|false)", 400);
    const l = share.setLinkEmbeds(ctx.params.id!, b.allow, principalOf(ctx.caller));
    log.info("share: embeds", { allow: b.allow });
    audit?.add("share_link_changed", { target: { kind: "page", id: l.pageID }, detail: { kind: l.kind, embeds: b.allow, link: l.id } });
    return json(linkJSON(l, share.isActive(l)));
  }), { access: "shared", bodyLimit: 1024 });
  // Rolle eines Links an Ort und Stelle ändern: der Link bleibt derselbe, wer ihn hat, bekommt die neue Rolle.
  router.add("POST", "/share/v1/links/:id/role", (ctx) => change(() => {
    const b = body(ctx);
    if (!isRole(b.role)) return error("role (view|comment|edit|full)", 400);
    const l = share.setLinkRole(ctx.params.id!, b.role, principalOf(ctx.caller), account?.(ctx.caller));
    log.info("share: link role", { role: b.role });
    audit?.add("share_link_changed", { target: { kind: "page", id: l.pageID }, detail: { kind: l.kind, role: b.role, link: l.id } });
    return json(linkJSON(l, share.isActive(l)));
  }), { access: "shared", bodyLimit: 1024 });
  router.add("POST", "/share/v1/links/:id/revoke", ({ caller, params }) => change(() => {
    const l = share.revokeLink(params.id!, principalOf(caller));
    if (l) audit?.add("share_link_revoked", { target: { kind: "page", id: l.pageID }, detail: { kind: l.kind, link: l.id } });
    log.info("share: link revoked");
    return json({ ok: true });
  }), { access: "shared" });
  router.add("POST", "/share/v1/grants", (ctx) => change(() => {
    const b = body(ctx);
    if (typeof b.userID !== "string" || typeof b.pageID !== "string") return error("userID, pageID", 400);
    const role = b.role === null || b.role === undefined ? null : b.role;
    if (role !== null && !isRole(role)) return error("role must be view, comment, edit, full or null", 400);
    if (share.setGrant(b.userID, b.pageID, role, principalOf(ctx.caller), account?.(ctx.caller))) audit?.add(role === null ? "share_access_removed" : "share_access_set", { target: { kind: "page", id: b.pageID }, detail: { person: share.userName(b.userID), role: role ?? undefined } });
    return json({ ok: true });
  }), { access: "shared", bodyLimit: 4096 });

}

/** Typ einer Datei aus dem ersten Block (in der Reihenfolge des Stores), der sie mit Namen nennt. */
function mimeFor({ store, assets }: ShareService, hash: string): string | undefined {
  const types = new Set(assets.blocksNaming(hash).map((b) => mimeIn(b.props, hash)).filter((t) => t !== undefined));
  if (types.size < 2) return [...types][0];
  // Verschiedene Angaben zu derselben Datei: nur dann zählt die Reihenfolge, und nur dann alle Blöcke ansehen.
  for (const b of store.blocks.values()) {
    const type = mimeIn(b.props, hash);
    if (type !== undefined) return type;
  }
  return undefined;
}

function mimeIn(props: unknown, hash: string): string | undefined {
  let found: string | undefined;
  const walk = (v: unknown): void => {
    if (found !== undefined || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) return v.forEach(walk);
    const o = v as Record<string, unknown>;
    if (o.id === hash && typeof o.name === "string") {
      found = typeof o.mime === "string" ? o.mime.toLowerCase() : guessMime(o.name);
      return;
    }
    Object.values(o).forEach(walk);
  };
  walk(props);
  return found;
}

const EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg" };
function guessMime(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? undefined : EXT[name.slice(dot + 1).toLowerCase()];
}
