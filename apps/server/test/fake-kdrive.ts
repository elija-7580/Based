// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// kDrive-Attrappe (WebDAV) als `fetch`: ein Ordnerbaum im Speicher, eine gültige Anmeldung.
const encode = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export class FakeKDrive {
  /** Pfad → Inhalt; Ordner enden auf „/“. */
  readonly files = new Map<string, Uint8Array>();
  readonly log: string[] = [];
  password = "app-secret";
  /** Läuft einmal, nachdem eine Datei gelesen wurde. */
  afterRead: (() => void) | undefined;
  /** Läuft einmal, nachdem ein Ordner gelesen wurde. */
  afterList: (() => void) | undefined;
  /** Manche WebDAV-Server schicken keine Fassung mit oder nur eine schwache. */
  etags: boolean | "weak" = true;
  constructor(readonly driveID = "123456", readonly email = "me@example.org") {}

  put(path: string, content: string | Uint8Array = "") { this.files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content); return this; }
  text(path: string) { const b = this.files.get(path); return b && new TextDecoder("utf-8", { ignoreBOM: true }).decode(b); }
  private tag(path: string) { return `"${Buffer.from(this.files.get(path)!).toString("base64url").slice(-24)}-${this.files.get(path)!.length}"`; }

  handles(url: string) { return new URL(url).hostname === `${this.driveID}.connect.kdrive.infomaniak.com`; }
  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET", headers = new Headers(init.headers);
    const path = decodeURIComponent(url.pathname.slice(1));
    this.log.push(`${method} ${path}`);
    if (!this.handles(url.href)) throw new TypeError("fetch failed");
    if (headers.get("authorization") !== "Basic " + Buffer.from(`${this.email}:${this.password}`).toString("base64")) return new Response(null, { status: 401 });
    if (method === "PROPFIND") {
      if (path && !this.files.has(path)) return new Response(null, { status: 404 });
      const rows = [path, ...[...this.files.keys()].filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, "").includes("/"))];
      const row = (p: string) => `<d:response><d:href>/${encode(p)}</d:href><d:propstat><d:prop>${!p || p.endsWith("/") ? "<d:resourcetype><d:collection/></d:resourcetype>" : `<d:resourcetype/><d:getcontentlength>${this.files.get(p)!.length}</d:getcontentlength><d:getcontenttype>text/plain; charset=utf-8</d:getcontenttype>`}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
      const after = this.afterList;
      this.afterList = undefined;
      after?.();
      return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${rows.map(row).join("")}</d:multistatus>`, { status: 207 });
    }
    const was = this.files.get(path);
    if (method === "GET") {
      if (!was) return new Response(null, { status: 404 });
      const res = new Response(new Uint8Array(was), { headers: { "Content-Type": "text/plain", ...(this.etags ? { ETag: (this.etags === "weak" ? "W/" : "") + this.tag(path) } : {}) } });
      const after = this.afterRead;
      this.afterRead = undefined;
      after?.();
      return res;
    }
    if (method !== "PUT") return new Response(null, { status: 405 });
    if (headers.get("if-none-match") === "*" && was) return new Response(null, { status: 412 });
    if (headers.has("if-match") && (!was || headers.get("if-match") !== this.tag(path))) return new Response(null, { status: 412 });
    this.files.set(path, new Uint8Array(await new Response(init.body ?? null).arrayBuffer()));
    return new Response(null, { status: was ? 204 : 201 });
  }) as typeof fetch;
}
