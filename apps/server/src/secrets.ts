// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zugänge für Agenten (packages/brain/src/secrets.ts sagt, worum es geht). Regeln:
//  - Ein Wert kommt nur über die App des Besitzers herein und verlässt diesen Prozess nur zu dem Ziel, das beim Ablegen
//    zu sehen war. Keine Route und kein Werkzeug gibt ihn zurück; Antworten werden nach ihm durchsucht.
//  - Was etwas ändert, fragt jedes Mal, außer der Mensch hat den Zugang dafür freigegeben (`free`). Eine Zustimmung gilt
//    genau dem Zugang und Ziel, nach dem gefragt wurde (`ref`).
//  - Ein SSH-Server wird beim Ablegen ausprobiert und ist danach an seinen Fingerabdruck gebunden.
import { randomUUID } from "node:crypto";
import type { ToolHost, ToolResult } from "@based/brain";
import { findSecret, SECRET_GET, SECRET_LIST, SECRET_REQUEST, SECRET_SEND, SECRET_SPECS, SECRET_SSH, secretPlace, SECRETS_ID, secretTools, secretWrites, type SavedSecret, type SecretAsk, type SecretTarget } from "@based/brain/secrets";
import type { JSONValue } from "@based/core";
import { checkKey, isPrivateKey, runHTTPS, runSSH, scrubber, SecretError, secretURL, tidyKey, type SecretValue } from "./secrets-net.js";
import type { ConnectionScope } from "./shared-tools.js";

export interface SecretRow extends SecretTarget { id: string; label: string; kind: SavedSecret["kind"]; sealed: string; savedAt: number; usedAt?: number; free?: true; fingerprint?: string; from?: NonNullable<SavedSecret["from"]> }
/** Wo ein Zugang in einem Tresor steht. Liegt versiegelt am Zugang, an dessen Ziel gebunden. */
export interface VaultRef { vault: string; item: string; field: string }
export type AskRow = SecretAsk;

export interface SecretStoreOptions {
  rows(): SecretRow[];
  asks(): AskRow[];
  save(rows: SecretRow[], asks: AskRow[]): void;
  seal(aad: string, value: unknown): string;
  open<T>(aad: string, sealed: string): T | undefined;
  now(): number;
  fetch: typeof fetch;
  /** Tresore (vaults.ts): holt einen Wert frisch und sagt, wie Tresor, Eintrag und Feld heißen. */
  vaults: { value(ref: VaultRef, signal?: AbortSignal): Promise<{ value: string; from: NonNullable<SavedSecret["from"]> }> };
}

const ASK_MS = 7 * 86_400_000, MAX_ASKS = 20, MAX_SAVED = 200, TEXT_MAX = 24_000, COMMAND_MAX = 20_000, BODY_MAX = 200_000, USED_MS = 60_000;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const USER = /^[^\s:\p{C}]{1,200}$/u;
/** Kopfzeilen, die der Server selbst setzt oder die eine Anfrage umlenken. */
const NOT_A_HEADER = /^(?:host|cookie|content-.*|transfer-encoding|connection|accept|te|trailer|upgrade|expect|origin|referer|forwarded|x-forwarded-.*|x-http-method.*|x-method-override|proxy-.*|sec-.*)$/i;

/** Ziel prüfen; `user` darf bei einer Bitte noch fehlen. */
export function targetOf(i: { via: string; host: string; port?: number | undefined; user?: string | undefined; signIn?: string | undefined; header?: string | undefined }, open = false): SecretTarget {
  const via = i.via === "ssh" || i.via === "https" ? i.via : undefined, host = i.host.trim().toLowerCase();
  if (!via) throw new SecretError("via must be ssh or https.");
  if (!HOST.test(host)) throw new SecretError("Enter a host name such as api.example.com, without https:// or a path.", 400, "host");
  const port = i.port ?? (via === "ssh" ? 22 : 443);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SecretError("Check the port.", 400, "port");
  const signIn = via === "https" ? i.signIn ?? "bearer" : undefined;
  if (signIn !== undefined && signIn !== "bearer" && signIn !== "basic" && signIn !== "header") throw new SecretError("sign_in must be bearer, basic or header.");
  const user = via === "ssh" || signIn === "basic" ? i.user?.trim() || undefined : undefined;
  if (user !== undefined && !USER.test(user)) throw new SecretError("Check the user name.", 400, "user");
  if (!open && user === undefined && (via === "ssh" || signIn === "basic")) throw new SecretError("Enter the user name.", 400, "user");
  const header = signIn === "header" ? i.header?.trim() : undefined;
  if (signIn === "header" && (!header || !/^[A-Za-z0-9-]{1,100}$/.test(header) || NOT_A_HEADER.test(header))) throw new SecretError("Name the header the key goes into, for example X-API-Key.", 400, "header");
  return { via, host, port, ...(user ? { user } : {}), ...(signIn ? { signIn } : {}), ...(header ? { header } : {}) };
}
const line = (s: string, max: number) => s.replace(/[\s\p{C}]+/gu, " ").trim().slice(0, max);
const samePlace = (a: SecretTarget, b: SecretTarget) => a.via === b.via && a.host === b.host && a.port === b.port && (a.user === b.user || !a.user || !b.user) && a.signIn === b.signIn && a.header?.toLowerCase() === b.header?.toLowerCase();
const aad = (r: SecretTarget & { id: string }) => `secret:${r.id}:${JSON.stringify([r.via, r.host, r.port, r.user ?? "", r.signIn ?? "", r.header ?? ""])}`;
const info = ({ sealed: _, free, ...r }: SecretRow): SavedSecret => ({ ...r, free: free === true });
const refOf = (r: SecretRow) => `${r.id}.${r.savedAt}`;

/** Eingetippt oder in einem Tresor ausgesucht. */
export type Given = SecretValue | { from: VaultRef };
export interface NewSecret { label?: string | undefined; free?: boolean | undefined; /** Antwort auf die Bitte eines Agenten: Ziel und Name kommen von dort. */ ask?: string | undefined; user?: string | undefined; target?: SecretTarget | undefined }

export class SecretStore {
  constructor(private readonly o: SecretStoreOptions) {}

  saved(): SavedSecret[] { return this.o.rows().map(info); }
  asks(): SecretAsk[] { return this.o.asks().filter((a) => this.o.now() - a.at < ASK_MS); }

  ask(input: { label: string; reason: string; target: SecretTarget; replace: boolean }): { ask: SecretAsk; again: boolean } | { saved: SavedSecret } {
    const { target } = input, label = line(input.label, 80), reason = line(input.reason, 300);
    if (!label || !reason) throw new SecretError("Give a label and a reason.");
    const have = this.o.rows().find((r) => samePlace(r, target));
    if (have && !input.replace) return { saved: info(have) };
    const open = this.asks(), same = open.find((a) => samePlace(a, target));
    if (same) return { ask: same, again: true };
    if (open.length >= MAX_ASKS) throw new SecretError("Too many requests are waiting for the user already.", 409);
    const ask: SecretAsk = { ...target, id: randomUUID(), label, reason, at: this.o.now() };
    this.o.save(this.o.rows(), [...open, ask]);
    return { ask, again: false };
  }
  dropAsk(id: string): boolean {
    const asks = this.asks();
    if (!asks.some((a) => a.id === id)) return false;
    this.o.save(this.o.rows(), asks.filter((a) => a.id !== id));
    return true;
  }

  /** Neu ablegen. Liegt für denselben Ort schon etwas da, ersetzt der neue Wert den alten. */
  async add(n: NewSecret & Given, signal?: AbortSignal): Promise<SavedSecret> {
    const ask = n.ask === undefined ? undefined : this.asks().find((a) => a.id === n.ask);
    if (n.ask !== undefined && !ask) throw new SecretError("This request is no longer open. Ask the agent again.", 409);
    const target = ask ? targetOf({ ...ask, user: ask.user ?? n.user }) : n.target;
    const label = line(n.label || ask?.label || "", 80);
    if (!target || !label) throw new SecretError("Enter a name and a host.");
    const have = this.o.rows().find((r) => samePlace(r, target));
    if (!have && this.o.rows().length >= MAX_SAVED) throw new SecretError("Remove a saved sign-in first.", 409);
    return this.put({ ...target, id: have?.id ?? randomUUID(), label: this.freeLabel(label, have?.id), ...(have?.fingerprint ? { fingerprint: have.fingerprint } : {}), ...((n.free ?? have?.free) ? { free: true as const } : {}) }, n, ask?.id, signal);
  }
  /** Nur den Wert ersetzen; wohin er gilt, bleibt. */
  async replace(id: string, value: Given, signal?: AbortSignal): Promise<SavedSecret> {
    const { sealed: _s, savedAt: _a, usedAt: _u, kind: _k, from: _f, ...rest } = this.row(id);
    return this.put(rest, value, undefined, signal);
  }
  /** Ein Name gehört zu einem Zugang: Agenten nennen ihn. */
  private freeLabel(label: string, id: string | undefined): string {
    const taken = new Set(this.o.rows().filter((r) => r.id !== id).map((r) => r.label.toLowerCase()));
    let name = label;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${label} ${i}`;
    return name;
  }
  /** Prüft einen Wert für sein Ziel und bringt ihn in Form; für Getipptes und für das, was ein Tresor liefert. */
  private check(row: SecretTarget, given: SecretValue): SecretValue {
    const key = isPrivateKey(given.value);
    if (key && row.via === "https") throw new SecretError("A private key only works for SSH. Enter the token or password for this service.", 400, "value");
    if (row.via === "ssh" && !key && /PUBLIC KEY|^\s*(?:ssh-|ecdsa-)/.test(given.value)) checkKey(given.value);
    const value = key ? tidyKey(given.value) : row.signIn === "basic" || row.via === "ssh" ? given.value.replace(/[\r\n]+$/, "") : given.value.trim();
    if (!value) throw new SecretError("Enter the password or key.", 400, "value");
    if (!key && /[\r\n\0]/.test(value)) throw new SecretError("This has more than one line. Paste only the password or token.", 400, "value");
    if (row.via === "https" && row.signIn !== "basic" && !/^[!-~]+$/.test(value)) throw new SecretError("This does not look like a token: it has spaces or special characters.", 400, "value");
    const secret: SecretValue = { value, ...(key && given.passphrase ? { passphrase: given.passphrase } : {}) };
    if (key) checkKey(secret.value, secret.passphrase);
    return secret;
  }
  private fromVault(row: SecretTarget, found: { value: string }): SecretValue {
    try { return this.check(row, found); }
    catch (e) {
      // Nachtragen lässt sie sich hier nicht: der Schlüssel wird jedes Mal frisch geholt.
      if (e instanceof SecretError && e.field === "passphrase") throw new SecretError("This key has a passphrase. Save it in the vault without one, or enter key and passphrase here.", 400, "value");
      throw e;
    }
  }
  private async put(row: Omit<SecretRow, "sealed" | "savedAt" | "kind" | "from">, given: Given, askID: string | undefined, signal: AbortSignal | undefined): Promise<SavedSecret> {
    const found = "from" in given ? await this.o.vaults.value(given.from, signal) : undefined;
    const secret = found ? this.fromVault(row, found) : this.check(row, given as SecretValue), key = isPrivateKey(secret.value);
    // Erst anmelden, dann ablegen: ein falscher Schlüssel ersetzt nie einen, der funktioniert.
    const fingerprint = row.via === "ssh" ? (await runSSH(row, secret, { fingerprint: row.fingerprint, signal })).fingerprint : undefined;
    const now = this.o.now(), before = this.o.rows().find((r) => r.id === row.id);
    const next: SecretRow = { ...row, ...(fingerprint ? { fingerprint } : {}), kind: key ? "key" : row.via === "ssh" || row.signIn === "basic" ? "password" : "token",
      ...(found ? { from: found.from } : {}), sealed: this.o.seal(aad(row), "from" in given ? { value: "", from: given.from } : secret), savedAt: Math.max(now, (before?.savedAt ?? 0) + 1) };
    this.o.save([...this.o.rows().filter((r) => r.id !== row.id), next], this.asks().filter((a) => a.id !== askID));
    return info(next);
  }
  setFree(id: string, free: boolean): SavedSecret {
    const row = this.row(id);
    if (free) row.free = true; else delete row.free;
    this.o.save(this.o.rows(), this.asks());
    return info(row);
  }
  remove(id: string): boolean {
    const rows = this.o.rows();
    if (!rows.some((r) => r.id === id)) return false;
    this.o.save(rows.filter((r) => r.id !== id), this.asks());
    return true;
  }
  private row(id: string): SecretRow {
    const row = this.o.rows().find((r) => r.id === id);
    if (!row) throw new SecretError("This sign-in is no longer saved.", 404);
    return row;
  }

  /**
   * Die eine Stelle, an der ein Wert herauskommt: aus unserer Datei oder frisch aus dem Tresor, in dem er steht. Wird er
   * dort geändert, gilt ab dem nächsten Aufruf der neue.
   */
  private async reveal(row: SecretRow, signal?: AbortSignal): Promise<SecretValue | undefined> {
    const own = this.o.open<SecretValue & { from?: VaultRef }>(aad(row), row.sealed);
    if (!own?.from) return own;
    const { value } = await this.o.vaults.value(own.from, signal);
    try { return this.check(row, { value }); }
    catch { throw new SecretError(`What the vault now holds for “${row.label}” can't be used here. Tell the user to check the entry.`, 409); }
  }
  /** Zugänge, die an diesem Tresor hängen, gehen mit ihm. */
  dropVault(vault: string): void {
    const rows = this.o.rows().filter((r) => this.o.open<{ from?: VaultRef }>(aad(r), r.sealed)?.from?.vault !== vault);
    if (rows.length !== this.o.rows().length) this.o.save(rows, this.asks());
  }

  /** Mit einem Zugang arbeiten. Der Wert bleibt in `use`; was zurückkommt, ist bereinigt. */
  private async use(row: SecretRow, use: (secret: SecretValue, clean: (text: string) => string) => Promise<string>, signal?: AbortSignal): Promise<string> {
    const secret = await this.reveal(row, signal);
    if (!secret) throw new SecretError("This saved sign-in can't be opened. Ask the user to enter it again with secret_request and replace.", 409);
    if (this.o.now() - (row.usedAt ?? 0) > USED_MS) { row.usedAt = this.o.now(); this.o.save(this.o.rows(), this.asks()); }
    const clean = scrubber(row, secret);
    try { return clean(await use(secret, clean)); }
    catch (e) { throw e instanceof SecretError ? new SecretError(clean(e.message), e.status, e.field) : new SecretError("The request failed.", 502); }
  }

  // MARK: Werkzeuge

  private named(a: Args): SecretRow {
    const row = findSecret(this.o.rows(), text(a.access).trim());
    if (!row) throw new SecretError("No saved sign-in with this name. Check secret_list, or ask for it with secret_request.", 404);
    return row;
  }
  /** Der fertige Aufruf für die Rückfrage: wohin, was, und an welche Fassung des Zugangs er gebunden ist. */
  settle(name: string, input: JSONValue): JSONValue {
    const a = args(input), row = this.named(a), to = secretPlace(row), ref = refOf(row);
    if (name === SECRET_SSH) {
      if (row.via !== "ssh") throw new SecretError(`“${row.label}” is for ${to}, not for SSH.`);
      const command = text(a.command);
      if (!command.trim() || command.length > COMMAND_MAX || command.includes("\0")) throw new SecretError("Pass one command, up to 20,000 characters.");
      if (text(a.stdin).length > BODY_MAX) throw new SecretError("stdin is too long.", 413);
      return { access: row.label, to, command, ...(a.stdin !== undefined ? { stdin: text(a.stdin) } : {}), ref };
    }
    const r = this.request(row, name, a);
    return { access: row.label, to, method: r.method, path: r.path, ...(r.body !== undefined ? { body: r.body, content_type: r.contentType } : {}), ...(r.accept ? { accept: r.accept } : {}), ref };
  }
  private request(row: SecretRow, name: string, a: Args) {
    if (row.via !== "https") throw new SecretError(`“${row.label}” is an SSH sign-in. Use secret_ssh.`);
    const method = name === SECRET_GET ? "GET" : text(a.method).toUpperCase(), path = text(a.path);
    if (name === SECRET_SEND && !["POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new SecretError("method must be POST, PUT, PATCH or DELETE.");
    secretURL(row, path);
    const plain = (v: string, what: string) => { if (v.length > 200 || !/^[\x20-\x7e]*$/.test(v)) throw new SecretError(`Check ${what}.`); return v; };
    const accept = a.accept === undefined ? undefined : plain(text(a.accept), "accept");
    if (name === SECRET_GET || a.body === undefined) return { method, path, accept };
    const body = text(a.body);
    if (body.length > BODY_MAX) throw new SecretError("The body is too long.", 413);
    return { method, path, accept, body, contentType: plain(text(a.content_type) || "application/json", "content_type") };
  }

  async call(name: string, input: JSONValue, signal?: AbortSignal): Promise<ToolResult> {
    try {
      if (name === SECRET_LIST) {
        const saved = this.saved().map((s) => ({ name: s.label, id: s.id, for: secretPlace(s), kind: s.kind, use: s.via === "ssh" ? SECRET_SSH : `${SECRET_GET}, ${SECRET_SEND}`, asks_before_changes: !s.free }));
        const waiting = this.asks().map((s) => ({ name: s.label, for: secretPlace(s) }));
        return ok(saved.length || waiting.length ? JSON.stringify({ saved, ...(waiting.length ? { waiting_for_user: waiting } : {}) }) : "Nothing is saved yet. Ask for what you need with secret_request.");
      }
      const a = args(input);
      if (name === SECRET_REQUEST) {
        const target = targetOf({ via: text(a.via), host: text(a.host), port: a.port === undefined ? undefined : Number(a.port), user: text(a.user), signIn: a.sign_in === undefined ? undefined : text(a.sign_in), header: text(a.header) }, true);
        const r = this.ask({ label: text(a.label), reason: text(a.reason), target, replace: a.replace === true });
        if ("saved" in r) return ok(`Already saved as “${r.saved.label}” for ${secretPlace(r.saved)}. Use it with ${r.saved.via === "ssh" ? SECRET_SSH : `${SECRET_GET} or ${SECRET_SEND}`}. If it no longer works, ask again with replace: true.`);
        return ok(`${r.again ? "Already asked" : "Asked"} the user (secret ${r.ask.id}) for “${r.ask.label}” for ${secretPlace(r.ask)}. In a chat in Based a protected field appears below your answer; otherwise it is in Settings, Connections, Passwords and keys. The value never reaches you. End your turn now; secret_list shows when it is saved.`);
      }
      const row = this.named(a);
      if (secretWrites(name)) {
        // Mit `ref` wurde gefragt: dann gilt die Zustimmung nur dieser Fassung. Ohne läuft nur, was freigegeben ist.
        if (a.ref !== undefined ? a.ref !== refOf(row) || a.to !== secretPlace(row) : row.free !== true) throw new SecretError(a.ref !== undefined ? "This saved sign-in changed since the user was asked. Nothing was sent. Ask again." : "This needs the user's approval.", 409);
      }
      if (name === SECRET_SSH) {
        const c = this.settle(name, a) as Args;
        return ok(await this.use(row, async (secret) => {
          const r = await runSSH(row, secret, { fingerprint: row.fingerprint, command: text(c.command), stdin: c.stdin === undefined ? undefined : text(c.stdin), signal });
          return [`exit code ${r.code ?? "unknown (the command was ended by a signal)"}`, r.stdout && `stdout:\n${r.stdout}`, r.stderr && `stderr:\n${r.stderr}`, r.cut && "[Output was cut.]"].filter(Boolean).join("\n");
        }, signal));
      }
      if (name === SECRET_GET || name === SECRET_SEND) {
        const r = this.request(row, name, a);
        return ok(await this.use(row, async (secret) => {
          const res = await runHTTPS(row, secret, r, { fetch: this.o.fetch, signal });
          return [`HTTP ${res.status}${res.type ? ` ${res.type}` : ""}`, res.location && `Redirects to ${res.location} (not followed)`, res.status === 401 && "The service did not accept the saved sign-in. Tell the user; ask for a new one with secret_request and replace: true.", res.text, res.cut && "[The answer was cut.]"].filter(Boolean).join("\n");
        }, signal));
      }
      return { text: `Unknown tool ${name}`, isError: true };
    } catch (e) {
      if (e instanceof SecretError) return { text: e.message, isError: true };
      throw e;
    }
  }
}

type Args = Record<string, JSONValue>;
const args = (input: JSONValue): Args => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new SecretError("Expected an object.");
  return input;
};
const text = (v: JSONValue | undefined) => (typeof v === "string" ? v : "");
/** Lange Ausgaben: Anfang und Ende, dort steht meist, worauf es ankommt. */
const ok = (s: string): ToolResult => ({ isError: false, text: s.length <= TEXT_MAX ? s : `${s.slice(0, TEXT_MAX * 0.6)}\n[… ${s.length - TEXT_MAX} characters left out …]\n${s.slice(-TEXT_MAX * 0.4)}` });

/** Werkzeuge für einen Lauf oder Chat. `scope` wird bei jedem Aufruf neu gefragt; `undefined`: hier ist nichts erlaubt. */
export function scopedSecretTools(store: SecretStore, scope: () => (ConnectionScope & { foreign?: boolean }) | undefined): ToolHost | undefined {
  const permitted = () => {
    const now = scope();
    return !!now && [now.agent?.connections, now.project?.connections].every((list) => !list || list.includes(SECRETS_ID));
  };
  if (!permitted()) return undefined;
  const refused: ToolResult = { text: "This agent may not use saved sign-ins.", isError: true };
  return secretTools({
    // „Ohne Rückfrage“ hat der Mensch für eigene Aufträge erlaubt, nicht für einen Lauf, den fremder Text gestartet hat.
    saved: () => (permitted() ? scope()?.foreign ? store.saved().map((x) => ({ ...x, free: false })) : store.saved() : []),
    settle: async (name, input) => { if (!permitted()) throw new SecretError(refused.text, 403); return store.settle(name, input); },
    call: async (name, input, signal) => (permitted() ? store.call(name, input, signal) : refused),
  });
}
/** Für `requestTools` in app.ts: Aufrufe, denen der Mensch zugestimmt hat. */
export const approvedSecretTools = (store: SecretStore): ToolHost => secretTools({
  saved: () => [], settle: async (name, input) => store.settle(name, input), call: (name, input, signal) => store.call(name, input, signal),
}, SECRET_SPECS.filter((s) => secretWrites(s.name)));
