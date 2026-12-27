// Veröffentlichte Seiten (Publish to web, BSD-219) und die kleinen HTML-Seiten für Share-Links. Alles server-
// gerendert, ohne JavaScript und ohne fremde Ressourcen: Stylesheet aus den Design-Tokens, Bilder vom eigenen Server,
// HTML-Blöcke als eigenes Dokument mit `sandbox` (opaque Origin). Strenge CSP auf jeder Antwort.
import { embedTarget, escapeAttribute, escapeText, exportHTMLPage, HTMLExporter, isPageLike, isTrashed, titleOf, type WorkspaceStore } from "@based/core";
import { exportStylesheet } from "@based/design-tokens/export-css";
import { GZIP_MIN_BYTES, pack, type RouteResult } from "./router.js";
import { ROLE_LABEL, type SharingLink, type ShareService } from "./share.js";

/** Seiten: nur eigene Bilder/Medien, eigene Rahmen (HTML-Blöcke), kein Skript, kein Formularziel außer sich selbst. */
export const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** Ein HTML-Block: Skripte ja, aber in einer Sandbox ohne eigene Origin und ohne Netz. */
export const HTML_BLOCK_CSP = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Cache-Control": "no-store",
};

/**
 * BSD-236: CSP einer veröffentlichten Seite mit erlaubten Embeds – nur die https-Hosts der Embeds dieser Seite in
 * `frame-src` (die Rahmen selbst tragen `sandbox`). Ohne Hosts bleibt es bei `PAGE_CSP`.
 */
export function pageCSP(embedHosts: readonly string[] = []): string {
  if (embedHosts.length === 0) return PAGE_CSP;
  return PAGE_CSP.replace("frame-src 'self'", `frame-src 'self' ${[...new Set(embedHosts)].sort().join(" ")}`);
}

/** https-Origins der Embed-Blöcke unter `pageID` (ohne Unterseiten, ohne Papierkorb). */
export function embedHosts(store: WorkspaceStore, pageID: string): string[] {
  const out = new Set<string>();
  const walk = (parent: string) => {
    for (const id of store.children(parent)) {
      const b = store.blocks.get(id);
      if (!b || b.trashedAt !== undefined || isPageLike(b)) continue;
      if (b.type === "embed" && typeof b.props?.url === "string") {
        try {
          const u = new URL(embedTarget(b.props.url)?.src ?? b.props.url);
          if (u.protocol === "https:") out.add(u.origin);
        } catch { /* keine URL */ }
      }
      walk("b:" + id);
    }
  };
  walk("b:" + pageID);
  return [...out];
}

export function htmlResponse(html: string, status = 200, csp = PAGE_CSP): RouteResult {
  return { status, html, headers: { "Content-Security-Policy": csp, ...SECURITY_HEADERS } };
}

/** Kleine Info-Seite (abgelaufen, nicht gefunden, Einladung) im Stil der Exporte. */
export function messagePage(title: string, bodyHTML: string, status = 200): RouteResult {
  const css = `${exportStylesheet()}\n.notice { max-width: 420px; } .muted { color: var(--muted); }\ninput, button { font: inherit; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--bg); color: var(--ink); width: 100%; box-sizing: border-box; margin-top: var(--space-3); }\nbutton { background: var(--ink); color: var(--bg); border: none; cursor: pointer; }\ncode.token { display: block; padding: var(--space-3); word-break: break-all; margin: var(--space-3) 0; }\na.open { display: block; text-align: center; text-decoration: none; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); background: var(--ink); color: var(--bg); }`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeText(title)}</title>
<style>${css}</style>
</head>
<body>
<main class="page notice">
<h1 class="title">${escapeText(title)}</h1>
${bodyHTML}
</main>
</body>
</html>
`;
  return htmlResponse(html, status);
}

export const notPublished = () => messagePage("Not found", `<p class="muted">This page isn't published, or the link was revoked.</p>`, 404);

/** Liegt `target` (Block-ID) im Bereich des Links und ist nicht im Papierkorb? */
function inArea(share: ShareService, link: SharingLink, target: string): boolean {
  const b = share.store.blocks.get(target);
  if (!b || isTrashed(share.store, target)) return false;
  return share.role({ kind: "link", link }, { kind: "block", data: b }) !== undefined;
}

/**
 * Eine Seite eines Links als HTML (veröffentlicht: `/p/<id>[/<page>]`; Access-Link: `/s/<secret>[/<page>]`).
 * Links auf Seiten außerhalb des Bereichs werden zu reinem Text.
 */
export function renderSharedPage(share: ShareService, link: SharingLink, target: string, base: string): string | undefined {
  return renderShared(share, link, target, base)?.html;
}

/** Wie `renderSharedPage`, dazu die CSP (BSD-236: fremde Embeds nur mit Opt-in des Publish-Links). */
export function renderShared(share: ShareService, link: SharingLink, target: string, base: string): { html: string; csp: string } | undefined {
  const store: WorkspaceStore = share.store;
  const b = store.blocks.get(target);
  if (!b || !isPageLike(b) && b.type !== "databaseInline" || !inArea(share, link, target)) return undefined;
  const exporter = new HTMLExporter(store, {
    pageLink: (id) => (inArea(share, link, id) && isPageLike(store.blocks.get(id)) ? { title: titleOf(store, id), url: `${base}/${encodeURIComponent(id)}` } : undefined),
    assetLink: (a) => `${base}/asset/${encodeURIComponent(a.id)}`,
    htmlBlockURL: (id) => `${base}/${encodeURIComponent(target)}/html/${encodeURIComponent(id)}`,
    embeds: link.allowEmbeds === true ? "frame" : "link",
    // BSD-279: nichts von außerhalb des Bereichs (Titel hinter Erwähnungen, Relationen, verknüpfte Datenbanken)
    canRead: (id) => inArea(share, link, id),
  });
  const html = exportHTMLPage(exporter, target, { css: exportStylesheet(), offline: true });
  return { html, csp: link.allowEmbeds === true ? pageCSP(embedHosts(store, target)) : PAGE_CSP };
}

/** So lange darf eine Seite aus dem Speicher kommen, auch wenn sich nichts geändert hat: Filter wie „heute“ hängen an der Uhr. */
const RENDER_MS = 10_000;
/** Zeichen aller gemerkten Seiten zusammen. */
const RENDER_CHARS = 32 << 20;

/**
 * Fertige veröffentlichte Seiten, damit eine Seite mit vielen Lesern nicht für jeden neu entsteht. Sie hängen nur an
 * Link und Seite, nie am Leser. Jede Änderung im Workspace oder an einer Freigabe macht alle ungültig; ob der Link noch
 * gilt, prüft der Aufrufer vorher. Browser speichern weiter nichts (`no-store`).
 */
export class PublishedPages {
  private readonly pages = new Map<string, { at: number; size: number; result: NonNullable<RouteResult> }>();
  private stand = "";
  private size = 0;

  constructor(private readonly share: ShareService, private readonly now: () => number = Date.now) {}

  get(link: SharingLink, target: string): RouteResult {
    const stand = `${this.share.store.revision} ${this.share.revision}`, now = this.now(), key = `${link.id} ${target}`;
    if (stand !== this.stand) this.clear();
    this.stand = stand;
    const kept = this.pages.get(key);
    if (kept && now >= kept.at && now - kept.at < RENDER_MS) return kept.result;
    if (kept) this.size -= kept.size;
    this.pages.delete(key);
    const r = renderShared(this.share, link, target, `/p/${encodeURIComponent(link.id)}`);
    if (!r) return undefined;
    let packed: Buffer | Promise<Buffer> | undefined;
    const result = { ...htmlResponse(r.html, 200, r.csp)!, ...(r.html.length >= GZIP_MIN_BYTES ? { gzip: () => (packed ??= pack(Buffer.from(r.html))) } : {}) };
    if (this.size + r.html.length > RENDER_CHARS) this.clear();
    if (r.html.length > RENDER_CHARS) return result;
    this.pages.set(key, { at: now, size: r.html.length, result });
    this.size += r.html.length;
    return result;
  }

  private clear() {
    this.pages.clear();
    this.size = 0;
  }
}

/** Quelltext eines HTML-Blocks im Bereich des Links (Code-Block mit Sprache „html“). */
export function htmlBlockSource(share: ShareService, link: SharingLink, blockID: string): string | undefined {
  const b = share.store.blocks.get(blockID);
  if (!b || b.type !== "code" || (b.props?.language ?? "").toLowerCase() !== "html" || !inArea(share, link, blockID)) return undefined;
  const t = b.text;
  return typeof t === "string" ? t : (t ?? []).map((r) => r.t ?? "").join("");
}

export function htmlBlockResponse(source: string): RouteResult {
  return htmlResponse(source, 200, HTML_BLOCK_CSP);
}

/**
 * Beitrittsseite einer Einladung (ein Formular, kein Skript). `joined`: Dieser Browser ist schon beigetreten, hat seinen
 * Link aber noch nicht benutzt; Join gibt ihn noch einmal.
 */
export function invitePage(title: string, link: SharingLink, { error, joined }: { error?: string | undefined; joined?: string | undefined } = {}): RouteResult {
  const t = title === "" ? "Untitled" : title;
  return messagePage(
    `You're invited to “${t}”`,
    `<p class="muted">${escapeText(ROLE_LABEL[link.role])}. ${joined === undefined ? "Enter your name so others know who made changes." : `You already joined as ${escapeText(joined)}. Press Join to get your personal link.`}</p>
<form method="post">
${joined === undefined ? `<input name="name" placeholder="Your name" aria-label="Your name" maxlength="80" required autofocus>` : `<input type="hidden" name="name" value="${escapeAttribute(joined)}">`}
<button type="submit">Join</button>
</form>
${error ? `<p class="muted" role="alert">${escapeText(error)}</p>` : ""}`,
  );
}

/**
 * Nach dem Beitritt. Mit Web-Client (`--web-url`): ein Knopf „Open in Based“ und der persönliche Link, einmal sichtbar.
 * Ohne: Server-Adresse und Token, und ehrlich dazu, dass zum Öffnen die Adresse der Based-Web-App fehlt. Der Token
 * gehört nicht in Settings → Sync & server (dort gelten nur Geräte-Token); er öffnet die Seite im Gast-Modus.
 */
export function joinedPage(title: string, token: string, serverURL: string, openURL?: string): RouteResult {
  const t = escapeText(title === "" ? "Untitled" : title);
  if (openURL) {
    return messagePage(
      "You're in",
      `<p>You can now open “${t}”.</p>
<p><a class="open" href="${escapeAttribute(openURL)}" data-based-open>Open in Based</a></p>
<p class="muted">Your personal link, shown only once. Bookmark it or keep it somewhere safe — it works like a password for this shared page.</p>
<code class="token" data-testid="guest-link">${escapeText(openURL)}</code>`,
    );
  }
  return messagePage(
    "You're in",
    `<p>You have access to “${t}”.</p>
<p class="muted">This server doesn't know the address of its Based web app yet, so it can't open the page for you. Ask the person who invited you for that address and open it followed by:</p>
<code class="token" data-testid="guest-fragment">/#/share/${escapeText(encodeURIComponent(`${serverURL}/s/${token}`))}</code>
<p class="muted">Server URL</p><code class="token">${escapeText(serverURL)}</code>
<p class="muted">Token</p><code class="token" data-testid="device-token">${escapeText(token)}</code>
<p class="muted">The token is shown only once. Keep it private — it works like a password for this shared page.</p>`,
  );
}

/** `used`: Die Einladung galt noch, war aber schon angenommen, vielleicht von demselben Gast, dessen Antwort verloren ging. */
export const linkGone = (used?: boolean) => used
  ? messagePage("Invitation already used", `<p class="muted">This invitation was already used. If that was you and the page didn't open, ask the person who invited you for a new one.</p>`, 404)
  : messagePage("Link unavailable", `<p class="muted">This link has expired or was revoked.</p>`, 404);

export { escapeAttribute };
