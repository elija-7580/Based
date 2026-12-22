// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Nachgestelltes Google für Kalender-Tests (Abnahme 22.12.2026): der Token-Endpunkt, die Auskunft über das Konto und
// ein CalDAV-Server, der sich verhält, wie Googles „CalDAV API Developer's Guide“ es beschreibt – nur OAuth-Bearer
// (Basic ergibt 401), von den `If-*`-Köpfen nur `If-Match`, keine Rechte-Auskunft (RFC 3744), keine Farben. Alles
// lauscht auf 127.0.0.1; der Based-Server im Test bekommt ein `fetch`, das Googles Adressen hierher umleitet
// (`route`). Über die Steuerung lässt ein Test Tokens ablaufen, die Zustimmung widerrufen oder einen Termin „in einem
// anderen Programm“ ändern. Kein echtes Google-Konto, nichts geht nach außen.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { CalDavFetch } from "@based/brain/calendar";

export const GOOGLE_FAKE_CLIENT = { id: "based-test.apps.googleusercontent.com", secret: "fake-client-secret" };
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";

interface Grant { email: string; scope: string; refresh: string; revoked: boolean }
interface DavFile { ics: string; etag: number }

const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const vcal = (lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Der Code, den die nachgestellte Zustimmungsseite zurückgibt: wer zugestimmt hat und wozu. */
export const consentCode = (email: string, scope: string) => Buffer.from(JSON.stringify({ email, scope })).toString("base64url");

export async function startGoogleFake(email: string) {
  const grants: Grant[] = [];
  const access = new Map<string, { grant: Grant; valid: boolean }>();
  const files = new Map<string, DavFile>();
  /** Jede Anfrage an den Kalender, für Prüfungen („kam am Fake an“, „kein If-None-Match“). */
  const requests: Array<{ method: string; path: string; auth: string; headers: Record<string, string | undefined> }> = [];
  const tokenCalls: Array<Record<string, string>> = [];
  let serial = 0;
  const id = encodeURIComponent(email);
  const home = `/caldav/v2/${id}/`;
  /** Kalender wie bei Google: der Hauptkalender heißt wie die Adresse; einer ist abonniert (Schreiben ergibt 403). */
  const calendars: Array<{ href: string; name: string; readOnly: boolean }> = [
    { href: `/caldav/v2/${id}/events/`, name: email, readOnly: false },
    { href: "/caldav/v2/family%40group.calendar.google.com/events/", name: "Family", readOnly: false },
    { href: "/caldav/v2/holidays%40group.v.calendar.google.com/events/", name: "Holidays in Austria", readOnly: true },
  ];

  const issue = (grant: Grant) => { const token = `ya29.fake-${++serial}`; access.set(token, { grant, valid: true }); return token; };
  const bearer = (req: IncomingMessage) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    const hit = m ? access.get(m[1]!) : undefined;
    return hit?.valid && !hit.grant.revoked ? hit.grant : undefined;
  };
  const ms = (b: string) => `<?xml version="1.0" encoding="UTF-8"?><D:multistatus xmlns:D="DAV:" xmlns:caldav="urn:ietf:params:xml:ns:caldav">${b}</D:multistatus>`;
  const ok = (href: string, prop: string) => `<D:response><D:href>${href}</D:href><D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop>${prop}</D:prop></D:propstat></D:response>`;

  const dav = (req: IncomingMessage, res: ServerResponse, body: string, path: string) => {
    const send = (status: number, text = "", headers: Record<string, string> = {}) => { res.writeHead(status, { "Content-Type": status === 207 ? "application/xml; charset=UTF-8" : "text/plain", ...headers }); res.end(text); };
    const method = req.method ?? "GET";
    requests.push({ method, path, auth: (req.headers.authorization ?? "").split(" ")[0] ?? "", headers: { "if-match": req.headers["if-match"], "if-none-match": req.headers["if-none-match"] as string | undefined } });
    const grant = bearer(req);
    // „Attempting to connect over HTTP or using Basic Authentication results in an HTTP 401 Unauthorized status code.“
    if (!grant) return send(401, "", { "WWW-Authenticate": 'Bearer realm="https://accounts.google.com/"' });
    if (!grant.scope.split(" ").includes(CALENDAR_SCOPE)) return send(403, "Insufficient Permission");
    // „If-Match is the only supported If* header.“
    if (req.headers["if-none-match"] !== undefined) return send(400, "If-None-Match is not supported");
    if (method === "PROPFIND" && path === `/caldav/v2/${id}/user`) {
      return send(207, ms(ok(path, (body.includes("current-user-principal") ? `<D:current-user-principal><D:href>${path}</D:href></D:current-user-principal>` : "") + (body.includes("calendar-home-set") ? `<caldav:calendar-home-set><D:href>${home}</D:href></caldav:calendar-home-set>` : ""))));
    }
    if (method === "PROPFIND" && path === home) {
      return send(207, ms(ok(home, "<D:resourcetype><D:collection/></D:resourcetype>") + calendars.map((c) => ok(c.href, `<D:displayname>${xml(c.name)}</D:displayname><D:resourcetype><D:collection/><caldav:calendar/></D:resourcetype><caldav:supported-calendar-component-set><caldav:comp name="VEVENT"/></caldav:supported-calendar-component-set>`)).join("")));
    }
    const cal = calendars.find((c) => path.startsWith(c.href));
    if (!cal) return send(404);
    if (method === "REPORT" && path === cal.href) {
      return send(207, ms([...files].filter(([p]) => p.startsWith(cal.href)).map(([p, f]) => ok(p, `<D:getetag>"${f.etag}"</D:getetag><caldav:calendar-data>${xml(f.ics)}</caldav:calendar-data>`)).join("")));
    }
    const file = files.get(path);
    if (method === "GET") return file ? send(200, file.ics, { ETag: `"${file.etag}"`, "Content-Type": "text/calendar; charset=UTF-8" }) : send(404);
    if (method === "PUT" || method === "DELETE") {
      if (cal.readOnly) return send(403, "Forbidden");
      const match = req.headers["if-match"];
      if (match && (!file || match !== `"${file.etag}"`)) return send(412);
      if (method === "DELETE") { if (!file) return send(404); files.delete(path); return send(204); }
      const etag = (file?.etag ?? 63_000_000_000) + 1;
      files.set(path, { ics: body, etag });
      return send(file ? 204 : 201, "", { ETag: `"${etag}"` });
    }
    return send(405);
  };

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      // Die Adresse bleibt, wie sie kam (`%40` in den Kennungen der Kalender), wie bei Google.
      const path = new URL(req.url ?? "/", "http://x").pathname;
      const reply = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (path === "/token" && req.method === "POST") {
        const p = Object.fromEntries(new URLSearchParams(body));
        tokenCalls.push(p);
        if (p.client_id !== GOOGLE_FAKE_CLIENT.id || p.client_secret !== GOOGLE_FAKE_CLIENT.secret) return reply(401, { error: "invalid_client" });
        if (p.grant_type === "authorization_code") {
          let consent: { email?: string; scope?: string };
          try { consent = JSON.parse(Buffer.from(p.code ?? "", "base64url").toString("utf8")) as { email?: string; scope?: string }; } catch { return reply(400, { error: "invalid_grant" }); }
          if (!consent.email || !consent.scope || !p.code_verifier) return reply(400, { error: "invalid_grant" });
          const grant: Grant = { email: consent.email, scope: consent.scope, refresh: `1//fake-refresh-${++serial}`, revoked: false };
          grants.push(grant);
          return reply(200, { access_token: issue(grant), refresh_token: grant.refresh, expires_in: 3599, scope: grant.scope, token_type: "Bearer" });
        }
        const grant = grants.find((g) => g.refresh === p.refresh_token);
        if (p.grant_type !== "refresh_token" || !grant || grant.revoked) return reply(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        return reply(200, { access_token: issue(grant), expires_in: 3599, scope: grant.scope, token_type: "Bearer" });
      }
      if (path === "/userinfo") {
        const grant = bearer(req);
        return grant ? reply(200, { email: grant.email, email_verified: true }) : reply(401, { error: "invalid_token" });
      }
      if (path.startsWith("/caldav/")) return dav(req, res, body, path);
      reply(404, { error: "not found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  /** Googles Adressen → hierher. Alles andere ist ein Fehler im Test: nichts verlässt den Rechner. */
  const map = (url: string): string => {
    const u = new URL(url);
    if (u.origin === "https://oauth2.googleapis.com" && u.pathname === "/token") return origin + "/token";
    if (u.origin === "https://openidconnect.googleapis.com" && u.pathname === "/v1/userinfo") return origin + "/userinfo";
    if (u.origin === "https://apidata.googleusercontent.com") return origin + u.pathname + u.search;
    throw new Error("google-fake: unexpected request to " + u.origin);
  };
  const oauthFetch: typeof fetch = (input, init) => fetch(map(String(input)), init);
  const caldavFetch: CalDavFetch = async (url, init) => {
    const res = await fetch(map(url), { ...init, signal: AbortSignal.timeout(10_000) });
    return { status: res.status, headers: res.headers, text: () => res.text() };
  };

  const add = (calendar: string, name: string, lines: string[]) => {
    const cal = calendars.find((c) => c.name === calendar) ?? calendars[0]!;
    files.set(`${cal.href}${name}.ics`, { etag: 63_000_000_000, ics: vcal(["BEGIN:VEVENT", `UID:${name}@google.com`, `DTSTAMP:${utc(Date.now())}`, ...lines, "END:VEVENT"]) });
  };
  const find = (title: string) => [...files].find(([, f]) => f.ics.includes(`SUMMARY:${title}`));

  return {
    origin, email, oauthFetch, caldavFetch, files, requests, tokenCalls, grants,
    /** Ein Termin, den ein anderes Programm angelegt hat. */
    addEvent: (o: { calendar?: string; name: string; title: string; startMs: number; endMs: number; extra?: string[] }) => add(o.calendar ?? email, o.name, [`DTSTART:${utc(o.startMs)}`, `DTEND:${utc(o.endMs)}`, `SUMMARY:${o.title}`, ...(o.extra ?? [])]),
    /** Jemand ändert den Titel in einem anderen Programm: neuer Inhalt, neues ETag. */
    editEvent: (title: string, to: string) => { const hit = find(title); if (hit) files.set(hit[0], { etag: hit[1].etag + 1, ics: hit[1].ics.replace(/^SUMMARY:.*$/m, `SUMMARY:${to}`) }); return !!hit; },
    event: (title: string) => { const hit = find(title); return hit ? { path: hit[0], ...hit[1] } : undefined; },
    /** Alle ausgegebenen Zugriffstokens gelten nicht mehr (abgelaufen), die Anmeldung selbst bleibt. */
    expireAccess: () => { for (const t of access.values()) t.valid = false; },
    /** Der Nutzer entzieht Based im Google-Konto den Zugriff: weder Zugriffs- noch Erneuerungstoken gelten. */
    revoke: () => { for (const g of grants) g.revoked = true; },
    close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }),
  };
}

export type GoogleFake = Awaited<ReturnType<typeof startGoogleFake>>;
