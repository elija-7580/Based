// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { createHash, randomBytes } from "node:crypto";
import { GOOGLE_CALENDAR_SCOPE as calendarScope } from "@based/brain/calendar";
import { MailError } from "@based/brain/mail";
import { workspaceScopes, type WorkspaceSelection } from "./workspace.js";
import type { AccountRow, MailVault } from "./store.js";
import { MailTransportError, type MailCredentials } from "./transport.js";

const scope = "https://mail.google.com/";
const contactsScope = "https://www.googleapis.com/auth/contacts";
const random = () => randomBytes(32).toString("base64url");
const clientPattern = /^[a-z0-9_-]+\.apps\.googleusercontent\.com$/i;
const invalid = (message: string) => new MailError(message, 400);

export interface GoogleClient { client_id: string; client_secret: string }
export interface GmailGrant extends GoogleClient {
  refresh_token: string;
  /** Only for explicit, verified joint consent. A fresh grant starts with sync off. */
  contactsID?: string;
  workspace?: WorkspaceSelection;
  /** Google Calendar gehört zu dieser Anmeldung (Scope `auth/calendar`): die Kalender-Ansicht liest und schreibt über CalDAV. */
  calendar?: true;
}
export interface GmailStart {
  workspace?: WorkspaceSelection | undefined;
  includeContacts?: boolean | undefined;
  includeCalendar?: boolean | undefined;
  /** Erneut anmelden und nur das Genannte ändern: was nicht genannt ist (Kontakte, Kalender, Werkzeuge), bleibt, wie es ist. */
  keep?: boolean | undefined;
  redirect: string;
  clientID?: string | undefined;
  clientSecret?: string | undefined;
  accountID?: string | undefined;
  email?: string | undefined;
}
interface Pending {
  device: string | undefined;
  workspace: WorkspaceSelection;
  includeContacts: boolean;
  includeCalendar: boolean;
  client: GoogleClient;
  email?: string | undefined;
  accountID?: string | undefined;
  code_verifier: string;
  redirect_uri: string;
  expiry: number;
  cleanup: ReturnType<typeof setTimeout>;
}
export interface GmailAccess { token: string; expiry: number; refresh?: string | undefined }

export const gmailSettings = () => ({
  imap: { host: "imap.gmail.com", port: 993, secure: true },
  smtp: { host: "smtp.gmail.com", port: 465, secure: true },
});

export function isGmail(a: Pick<AccountRow, "imap" | "smtp">) {
  return /^(?:imap|imap4)\.(?:gmail|googlemail)\.com$/i.test(a.imap.host)
    && /^smtp\.(?:gmail|googlemail)\.com$/i.test(a.smtp.host);
}

export function configuredClient(): GoogleClient | undefined {
  const client_id = process.env.BASED_GMAIL_CLIENT_ID?.trim(), client_secret = process.env.BASED_GMAIL_CLIENT_SECRET?.trim();
  return client_id && client_secret && clientPattern.test(client_id) ? { client_id, client_secret } : undefined;
}

// The password column is opaque to the store. An older version must never present JSON token
// material as a password, even after manual edits to the host, user, or version byte.
const context = (a: AccountRow) => "gmail:" + a.id + ":" + a.email.toLowerCase();
export function sealGrant(vault: MailVault, a: AccountRow, grant: GmailGrant) {
  return Buffer.concat([Buffer.from([2]), vault.seal(context(a), JSON.stringify(grant))]);
}

export function readGrant(vault: MailVault, a: AccountRow, blob: Uint8Array): GmailGrant | undefined {
  if (blob[0] !== 2 || !isGmail(a) || a.email.toLowerCase() !== a.user.toLowerCase()) return;
  try {
    const raw = vault.open(context(a), blob.slice(1));
    if (!raw) return;
    const grant = JSON.parse(raw) as GmailGrant;
    if (grant.refresh_token && grant.client_secret && clientPattern.test(grant.client_id)) return grant;
  } catch { /* The user can authorize the account again. */ }
}

export class GmailOAuth {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly now = Date.now, private readonly request: typeof fetch = fetch) {}

  private forget(state: string) {
    const pending = this.pending.get(state);
    if (pending) clearTimeout(pending.cleanup);
    this.pending.delete(state);
  }

  close() {
    for (const state of this.pending.keys()) this.forget(state);
  }

  begin(input: GmailStart, config?: GoogleClient, device?: string) {
    const uri = URL.canParse(input.redirect) && new URL(input.redirect);
    if (!uri || uri.pathname !== "/oauth/callback" || uri.username || uri.password || uri.search || uri.hash
      || (uri.protocol !== "https:" && !(uri.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname)))) {
      throw invalid("Use a Based server with HTTPS or a local loopback address.");
    }
    const client_id = input.clientID?.trim() ?? config?.client_id;
    const client_secret = input.clientSecret?.trim() ?? config?.client_secret;
    if (!client_id || !clientPattern.test(client_id) || !client_secret || !!input.clientID !== !!input.clientSecret)
      throw invalid("Provide both the Google web client ID and its secret.");
    for (const [key, p] of this.pending) if (p.expiry <= this.now()) this.forget(key);
    if (this.pending.size >= 12) throw invalid("Too many sign-ins in progress. Try again in ten minutes.");
    const workspace = input.workspace ?? [];
    const extra = workspaceScopes(workspace);
    const state = random(), code_verifier = random();
    // Clear abandoned sign-ins even if the user never starts another sign-in.
    const cleanup = setTimeout(() => this.forget(state), 600_000);
    cleanup.unref();
    const includeContacts = input.includeContacts === true, includeCalendar = input.includeCalendar === true;
    this.pending.set(state, { device, cleanup, workspace, includeContacts, includeCalendar, client: { client_id, client_secret }, email: input.email,
      accountID: input.accountID, redirect_uri: input.redirect, code_verifier, expiry: this.now() + 600_000 });
    const params = new URLSearchParams({ client_id, redirect_uri: input.redirect, state, response_type: "code",
      scope: ["openid", "email", scope, ...(includeContacts ? [contactsScope] : []), ...(includeCalendar ? [calendarScope] : []), ...extra].join(" "), access_type: "offline", prompt: "consent select_account",
      ...(input.email ? { login_hint: input.email } : {}),
      code_challenge_method: "S256", code_challenge: createHash("sha256").update(code_verifier).digest("base64url") });
    return { state, url: "https://accounts.google.com/o/oauth2/v2/auth?" + params };
  }

  private async token(params: Record<string, string>, contacts = false, workspace: WorkspaceSelection = [], calendar = false): Promise<GmailAccess> {
    try {
      const res = await this.request("https://oauth2.googleapis.com/token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params),
      });
      if (res.status === 429 || res.status >= 500) throw new MailTransportError("network", "imap");
      if (!res.ok) throw new MailTransportError("auth", "imap");
      const data = await res.json() as { access_token?: string; refresh_token?: string; scope?: string; expires_in?: number };
      const granted = data.scope?.split(/\s+/);
      // The initial exchange must confirm both scopes. Refresh responses can omit unchanged scopes.
      if (!data.access_token || ((granted || params.grant_type === "authorization_code") && !granted?.includes(scope))
        || ((granted || params.grant_type === "authorization_code") && workspaceScopes(workspace).some(s => !granted?.includes(s)))
        || (contacts && (granted || params.grant_type === "authorization_code") && !granted?.includes(contactsScope))
        || (calendar && (granted || params.grant_type === "authorization_code") && !granted?.includes(calendarScope)))
        throw new MailTransportError("auth", "imap");
      const seconds = Number.isFinite(data.expires_in) ? Math.min(3600, data.expires_in!) : 300;
      return { token: data.access_token, refresh: data.refresh_token, expiry: this.now() + seconds * 1000 };
    } catch (e) {
      if (e instanceof MailTransportError) throw e;
      throw new MailTransportError("network", "imap");
    }
  }

  async finish(state: string, code: string, device?: string) {
    const p = this.pending.get(state);
    // A different session must neither exchange the code nor consume the original sign-in.
    if (p && p.device !== device) throw invalid("Finish signing in on the device where you started.");
    this.forget(state);
    if (!p || p.expiry <= this.now() || !code) throw invalid("The Google sign-in expired. Start again.");
    const access = await this.token({ ...p.client, code, code_verifier: p.code_verifier, redirect_uri: p.redirect_uri,
      grant_type: "authorization_code" }, p.includeContacts, p.workspace, p.includeCalendar).catch((e: MailTransportError) => {
      throw e.kind === "auth" ? invalid(p.workspace.length ? "Grant Gmail and all selected Google services, or deselect them and retry."
        : p.includeContacts && p.includeCalendar ? "Grant Gmail, Contacts and Calendar access, or turn one of them off and try again."
        : p.includeCalendar ? "Grant both Gmail and Calendar access, or turn off Calendar and try again."
        : p.includeContacts ? "Grant both Gmail and Contacts access, or turn off Contacts and try again."
        : "Grant Gmail access and verify the web client and redirect address.")
        : new MailError("Google is unavailable. Try again.", 502);
    });
    if (!access.refresh) throw invalid("Google did not grant offline access. Sign in again.");
    const profile = await this.request("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + access.token }, redirect: "error", signal: AbortSignal.timeout(25_000),
    }).catch(() => undefined);
    const user = profile?.ok ? await profile.json().catch(() => null) as { email?: string; email_verified?: boolean } | null : null;
    if (!user?.email || user.email_verified !== true || user.email.length > 254 || !/^[^\s@<>,;:\p{Cc}]+@[^\s@<>,;:\p{Cc}]+$/u.test(user.email))
      throw invalid("Google could not verify this email address.");
    if (p.email && p.email.toLowerCase() !== user.email.toLowerCase()) throw invalid("Sign in with the selected email address.");
    return { email: user.email, accountID: p.accountID, access, includeContacts: p.includeContacts, includeCalendar: p.includeCalendar, grant: { ...p.client, refresh_token: access.refresh, ...(p.workspace.length ? { workspace: p.workspace } : {}) } };
  }

  /** One in-flight refresh per mailbox for SMTP, IMAP and the separate IDLE connection. */
  credentials(email: string, grant: GmailGrant, active: () => boolean, rotate: (next: GmailGrant) => void, first?: GmailAccess): MailCredentials {
    let cached = first;
    let next: Promise<GmailAccess> | undefined;
    // `fresh`: Google hat das gemerkte Token abgelehnt, obwohl es nach der Uhr noch galt (Kalender, 401) – neu holen.
    const accessToken = async (fresh = false) => {
      if (!active()) throw new MailTransportError("auth", "imap");
      if (!fresh && cached && cached.expiry > this.now() + 60_000) return cached.token;
      const { client_id, client_secret, refresh_token } = grant;
      next ??= this.token({ client_id, client_secret, refresh_token, grant_type: "refresh_token" }, !!grant.contactsID, grant.workspace, !!grant.calendar).then((token) => {
        if (!active()) throw new MailTransportError("auth", "imap");
        if (token.refresh && token.refresh !== grant.refresh_token) {
          const replacement = { ...grant, refresh_token: token.refresh };
          rotate(replacement);
          grant = replacement;
        }
        return cached = token;
      }).finally(() => { next = undefined; });
      return (await next).token;
    };
    return { ...gmailSettings(), user: email, password: "", accessToken };
  }
}
