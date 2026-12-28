// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mit einem gespeicherten Zugang anmelden (secrets.ts): SSH und HTTPS, beides in diesem Prozess. Der Zugang steht nie in
// einer Datei, einer Umgebungsvariable oder einem Befehl. SSH über ssh2 (MIT, https://github.com/mscdex/ssh2).
import { createHash, createPrivateKey } from "node:crypto";
import type { SecretTarget } from "@based/brain/secrets";
import ssh from "ssh2";

export interface SecretValue { value: string; passphrase?: string | undefined }

export class SecretError extends Error {
  constructor(message: string, readonly status = 400, /** Welches Feld der Mensch ändern muss. */ readonly field?: string) { super(message); }
}

const READY_MS = 15_000, SSH_MS = 100_000, HTTP_MS = 60_000;
const OUTPUT_BYTES = 256 << 10, BODY_BYTES = 2 << 20;

const PEM = /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/;
export const isPrivateKey = (value: string) => value.includes("PRIVATE KEY-----") || value.startsWith("PuTTY-User-Key-File-");
const field = (b: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
/**
 * ssh2 liest PKCS#8 („BEGIN PRIVATE KEY“) nicht; Tresore wie 1Password und `openssl genpkey` liefern aber genau das.
 * RSA und EC gehen in ihre alte PEM-Form, Ed25519 hat nur die von OpenSSH.
 */
function fromPKCS8(pem: string): string {
  try {
    const key = createPrivateKey(pem), kind = key.asymmetricKeyType;
    if (kind === "rsa") return key.export({ type: "pkcs1", format: "pem" }).toString();
    if (kind === "ec") return key.export({ type: "sec1", format: "pem" }).toString();
    if (kind !== "ed25519") return pem;
    const jwk = key.export({ format: "jwk" }), pub = Buffer.from(jwk.x!, "base64url"), type = field(Buffer.from("ssh-ed25519"));
    const secret = Buffer.concat([Buffer.alloc(8), type, field(pub), field(Buffer.concat([Buffer.from(jwk.d!, "base64url"), pub])), field(Buffer.alloc(0))]);
    const pad = Buffer.from(Array.from({ length: (8 - secret.length % 8) % 8 }, (_, i) => i + 1));
    const count = Buffer.from([0, 0, 0, 1]), none = field(Buffer.from("none"));
    const all = Buffer.concat([Buffer.from("openssh-key-v1\0"), none, none, field(Buffer.alloc(0)), count, field(Buffer.concat([type, field(pub)])), field(Buffer.concat([secret, pad]))]);
    return `-----BEGIN OPENSSH PRIVATE KEY-----\n${all.toString("base64").match(/.{1,70}/g)!.join("\n")}\n-----END OPENSSH PRIVATE KEY-----\n`;
  } catch { return pem; }
}
/** Ein einzeiliges Feld wirft Zeilenumbrüche weg; bei einem Schlüssel ohne Kopfzeilen lassen sie sich wiederherstellen. */
export function tidyKey(value: string): string {
  const m = PEM.exec(value);
  if (!m || m[2]!.includes(":")) return value.trim().replace(/\r\n?/g, "\n") + "\n";
  const body = m[2]!.replace(/\s+/g, "").match(/.{1,70}/g)?.join("\n") ?? "";
  const pem = `-----BEGIN ${m[1]}-----\n${body}\n-----END ${m[1]}-----\n`;
  return m[1] === "PRIVATE KEY" ? fromPKCS8(pem) : pem;
}

/** Prüft einen SSH-Schlüssel, bevor er irgendwohin geht. */
export function checkKey(value: string, passphrase?: string): void {
  if (/-----BEGIN (?:[A-Z0-9]+ )*PUBLIC KEY-----|^(?:ssh-|ecdsa-)/.test(value)) throw new SecretError("This is the public key. Choose the private key, the file without .pub.", 400, "value");
  const parsed = ssh.utils.parseKey(value, passphrase);
  if (!(parsed instanceof Error)) return;
  if (/passphrase/i.test(parsed.message)) throw new SecretError(passphrase ? "The passphrase does not open this key." : "This key has a passphrase. Enter it too.", 400, "passphrase");
  throw new SecretError(passphrase ? "This key can't be opened. Check the key and its passphrase." : "This key can't be read. Use the whole private key in OpenSSH or PEM format.", 400, "value");
}

export const fingerprintOf = (hostKey: Buffer) => "SHA256:" + createHash("sha256").update(hostKey).digest("base64").replace(/=+$/, "");

export interface SshResult { fingerprint: string; code: number | null; stdout: string; stderr: string; cut: boolean }

/** Anmelden und einen Befehl ausführen. Ohne `command` nur anmelden. `fingerprint`: nur dieser Server zählt. */
export async function runSSH(target: SecretTarget, secret: SecretValue, o: { fingerprint?: string | undefined; command?: string | undefined; stdin?: string | undefined; signal?: AbortSignal | undefined }): Promise<SshResult> {
  const signal = AbortSignal.any([AbortSignal.timeout(SSH_MS), ...(o.signal ? [o.signal] : [])]);
  const place = `${target.host}:${target.port}`;
  return new Promise((resolve, reject) => {
    const client = new ssh.Client();
    let seen = "", changed = false, over = false, sent = false;
    const finish = (error?: Error, result?: SshResult) => {
      if (over) return;
      over = true;
      signal.removeEventListener("abort", onAbort);
      client.on("error", () => undefined);
      client.end();
      setTimeout(() => client.destroy(), 1000).unref();
      if (result) resolve(result); else reject(error ?? new SecretError(`${place} closed the connection.`, 502));
    };
    const onAbort = () => finish(new SecretError(sent ? `The command on ${place} did not finish in time. It may still be running there; check before you run it again.` : `${place} did not answer in time.`, 504));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    client.on("error", (e: Error & { level?: string }) => finish(
      changed ? new SecretError(`${place} is not the server this sign-in was saved for: its fingerprint changed. Nothing was sent. If the server was reinstalled, remove the saved sign-in and add it again.`, 409, "host")
        : e.level === "client-authentication" ? new SecretError(`${place} did not accept this sign-in for ${target.user}.`, 401, "value")
        : sent ? new SecretError(`The connection to ${place} broke while the command was running. Check its result before you run it again.`, 502)
        : new SecretError(`${place} could not be reached over SSH from your Based server.`, 502, "host")));
    client.on("close", () => finish());
    client.on("ready", () => {
      if (o.command === undefined) return finish(undefined, { fingerprint: seen, code: 0, stdout: "", stderr: "", cut: false });
      sent = true;
      client.exec(o.command, { pty: false }, (err, stream) => {
        if (err) return finish(new SecretError(`${place} refused to run the command.`, 502));
        const out: Buffer[] = [], errors: Buffer[] = [];
        let size = 0, cut = false, code: number | null = null;
        const keep = (list: Buffer[]) => (chunk: Buffer) => {
          const room = OUTPUT_BYTES - size;
          if (chunk.length > room) cut = true;
          if (room > 0) list.push(chunk.subarray(0, room));
          size += Math.min(chunk.length, Math.max(room, 0));
        };
        stream.on("data", keep(out));
        stream.stderr.on("data", keep(errors));
        stream.on("exit", (c: number | null) => { code = c; });
        stream.on("error", () => undefined);
        stream.on("close", () => finish(undefined, { fingerprint: seen, code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(errors).toString("utf8"), cut }));
        stream.end(o.stdin ?? "");
      });
    });
    const key = isPrivateKey(secret.value);
    if (!key) client.on("keyboard-interactive", (_n, _i, _l, prompts, answer) => answer(prompts.length === 1 && !prompts[0]!.echo ? [secret.value] : []));
    try {
      client.connect({
        host: target.host, port: target.port, username: target.user ?? "", readyTimeout: READY_MS, agentForward: false,
        hostVerifier: (hostKey: Buffer) => { seen = fingerprintOf(hostKey); changed = o.fingerprint !== undefined && o.fingerprint !== seen; return !changed; },
        ...(key ? { privateKey: secret.value, ...(secret.passphrase ? { passphrase: secret.passphrase } : {}) } : { password: secret.value, tryKeyboard: true }),
      });
    } catch { finish(new SecretError("This sign-in can't be used for SSH.", 400, "value")); }
  });
}

export interface HttpRequest { method: string; path: string; accept?: string | undefined; contentType?: string | undefined; body?: string | undefined }
export interface HttpResult { status: number; type?: string; location?: string; text: string; cut: boolean }

/** Die Adresse aus dem gespeicherten Ziel und dem Pfad des Agenten; der Pfad kann den Server nicht ändern. */
export function secretURL(target: SecretTarget, path: string): string {
  const base = `https://${target.host}:${target.port}`;
  if (!path.startsWith("/") || path.length > 8000 || /[\s\\\p{Cc}]/u.test(path) || !URL.canParse(base + path)) throw new SecretError("path must start with / and be URL-encoded.");
  const url = new URL(base + path);
  if (url.origin !== new URL(base).origin || url.username || url.password) throw new SecretError("path must start with / and be URL-encoded.");
  url.hash = "";
  return url.href;
}

export async function runHTTPS(target: SecretTarget, secret: SecretValue, r: HttpRequest, o: { fetch: typeof fetch; signal?: AbortSignal | undefined }): Promise<HttpResult> {
  const url = secretURL(target, r.path);
  const headers = new Headers({ Accept: r.accept ?? "application/json, text/*;q=0.9, */*;q=0.1", "Cache-Control": "no-store" });
  if (r.body !== undefined) headers.set("Content-Type", r.contentType ?? "application/json");
  if (target.signIn === "basic") headers.set("Authorization", "Basic " + Buffer.from(`${target.user ?? ""}:${secret.value}`).toString("base64"));
  else if (target.signIn === "header") headers.set(target.header!, secret.value);
  else headers.set("Authorization", "Bearer " + secret.value);
  const signal = AbortSignal.any([AbortSignal.timeout(HTTP_MS), ...(o.signal ? [o.signal] : [])]);
  let res: Response;
  try { res = await o.fetch(url, { method: r.method, headers, body: r.body ?? null, redirect: "manual", signal }); }
  catch { throw new SecretError(r.method === "GET" ? `${target.host} could not be reached from your Based server.` : `No answer from ${target.host}. The request may have arrived; check before you send it again.`, 502); }
  const chunks: Uint8Array[] = [];
  let size = 0, cut = false;
  try {
    if (res.body) for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (size + chunk.byteLength > BODY_BYTES) { cut = true; break; }
      chunks.push(chunk);
      size += chunk.byteLength;
    }
  } catch { cut = true; }
  const type = res.headers.get("content-type") ?? undefined, location = res.headers.get("location") ?? undefined;
  const readable = !type || /json|text|xml|javascript|x-www-form-urlencoded|yaml/i.test(type);
  return { status: res.status, ...(type ? { type } : {}), ...(location ? { location } : {}), text: readable ? Buffer.concat(chunks).toString("utf8") : `[${size} bytes that are not text]`, cut };
}

/** Der Zugang darf in keiner Antwort stehen, auch nicht kodiert (ein Dienst, der die Anfrage zurückspiegelt, `cat` auf den Schlüssel). */
export function scrubber(target: SecretTarget, secret: SecretValue): (text: string) => string {
  const words = new Set<string>();
  for (const v of [secret.value, secret.passphrase]) {
    if (!v) continue;
    const plain = v.trim();
    for (const form of [v, plain, ...(isPrivateKey(plain) ? plain.split("\n").map((l) => l.trim()).filter((l) => l.length >= 24 && !l.startsWith("-----")) : [])]) {
      if (!form) continue;
      words.add(form);
      words.add(encodeURIComponent(form));
      words.add(JSON.stringify(form).slice(1, -1));
      for (const tail of ["", "\n"]) for (const lead of [form, `${target.user ?? ""}:${form}`]) for (const enc of ["base64", "base64url", "hex"] as const) words.add(Buffer.from(lead + tail).toString(enc).replace(/=+$/, ""));
    }
  }
  const all = [...words].filter((w) => w.length >= 4).sort((a, b) => b.length - a.length);
  return (text) => all.reduce((t, w) => t.replaceAll(w, "[hidden]"), text);
}
