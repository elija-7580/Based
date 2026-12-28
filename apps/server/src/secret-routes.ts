// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Routen zu secrets.ts, nur für den Besitzer (Haupt-Token oder ein über das Konto angemeldetes Gerät). Keine Antwort
// enthält einen Wert, und keine Fehlermeldung wiederholt die Anfrage.
//   GET    /secrets/v1            was gespeichert ist und worum Agenten bitten
//   POST   /secrets/v1            ablegen, für ein Ziel oder als Antwort auf eine Bitte (`ask`)
//   PUT    /secrets/v1/:id        nur den Wert ersetzen
//   PUT    /secrets/v1/:id/free   ob Agenten ihn ohne Rückfrage benutzen dürfen
//   DELETE /secrets/v1/:id
//   DELETE /secrets/v1/asks/:id   eine Bitte ablehnen
//   POST   /secrets/v1/tools      ein Werkzeug für einen Chat, der in der App läuft (API-Schlüssel)
//   POST   /secrets/v1/vaults             einen Tresor verbinden (vaults.ts)
//   PUT    /secrets/v1/vaults/:id         neu anmelden
//   DELETE /secrets/v1/vaults/:id         trennen; Zugänge daraus gehen mit
//   GET    /secrets/v1/vaults/:id/items   was darin liegt: Namen, Benutzer, Adressen
//   POST   /secrets/v1/vaults/:id/fields  welche Felder ein Eintrag hat, ohne Werte
import { SECRET_SPECS, VAULT_KINDS } from "@based/brain/secrets";
import type { JSONValue } from "@based/core";
import { z } from "zod";
import { error, type Caller, type Router, type RouteResult } from "./router.js";
import { SecretError } from "./secrets-net.js";
import { targetOf, type Given, type SecretStore } from "./secrets.js";
import type { Vaults } from "./vaults.js";

const short = z.string().trim().min(1).max(300);
const long = z.string().max(4000).optional();
const typed = { value: z.string().min(1).max(20_000).optional(), passphrase: z.string().max(1000).optional(), from: z.object({ vault: z.uuid(), item: z.string().min(1).max(1000), field: z.string().min(1).max(1000) }).optional() };
const value = z.object(typed);
/** Genau eines von beiden: getippt oder aus einem Tresor. */
const given = (v: z.infer<typeof value>): Given => {
  if (v.from) return { from: v.from };
  if (!v.value) throw new SecretError("Enter the password or key.", 400, "value");
  return { value: v.value, passphrase: v.passphrase };
};
const vault = z.object({ kind: z.enum(VAULT_KINDS), label: short, url: long, clientId: long, clientSecret: long, password: long, token: long, roleId: long, secretId: long, mount: long, path: long, namespace: long, project: long, environment: long });
const added = value.extend({
  ask: z.uuid().optional(), label: short.optional(), user: z.string().max(200).optional(), free: z.boolean().optional(),
  target: z.object({ via: z.enum(["ssh", "https"]), host: short, port: z.number().int().optional(), user: z.string().max(200).optional(), signIn: z.enum(["bearer", "basic", "header"]).optional(), header: z.string().max(100).optional() }).optional(),
});
const tool = z.object({ name: z.enum(SECRET_SPECS.map((s) => s.name) as [string, ...string[]]), input: z.unknown(), settle: z.boolean().optional() });

const reply = (value: unknown, status = 200): RouteResult => ({ status, json: value, headers: { "Cache-Control": "no-store" } });

export function registerSecrets(router: Router, store: SecretStore, vaults: Vaults, owner: (caller: Caller<unknown> | undefined) => boolean) {
  const guarded = async (f: () => unknown): Promise<RouteResult> => {
    try { return reply(await f()); }
    catch (e) {
      if (e instanceof SecretError) return reply({ error: e.message, ...(e.field ? { field: e.field } : {}) }, e.status);
      throw e;
    }
  };
  const parse = <T>(schema: z.ZodType<T>, body: Buffer): T => {
    let raw: unknown;
    try { raw = JSON.parse(body.toString("utf8")); } catch { throw new SecretError("Expected JSON."); }
    const r = schema.safeParse(raw);
    // Nur das Feld nennen, nie den Wert.
    if (!r.success) throw new SecretError(`Check ${r.error.issues[0]?.path.join(".") || "the request"}.`);
    return r.data;
  };
  const denied = () => error("Sign in to your Based account on this device to use saved passwords and keys.", 403);
  const removed = (done: boolean) => (done ? reply({ ok: true }) : error("Nothing to remove.", 404));

  router.add("GET", "/secrets/v1", ({ caller }) => (owner(caller) ? reply({ manage: true, saved: store.saved(), asks: store.asks(), vaults: vaults.saved() }) : reply({ manage: false, saved: [], asks: [] })));
  router.add("POST", "/secrets/v1", ({ caller, body, signal }) => (owner(caller) ? guarded(() => {
    const { target, value: _v, passphrase: _p, from: _f, ...rest } = parse(added, body), what = given(parse(value, body));
    return store.add({ ...rest, ...what, ...(target ? { target: targetOf(target) } : {}) }, signal);
  }) : denied()), { bodyLimit: 64 << 10 });
  router.add("POST", "/secrets/v1/tools", ({ caller, body, signal }) => (owner(caller) ? guarded(async () => {
    const t = parse(tool, body), input = (t.input ?? {}) as JSONValue;
    return t.settle ? { input: store.settle(t.name, input) } : store.call(t.name, input, signal);
  }) : denied()), { bodyLimit: 1 << 20 });
  router.add("DELETE", "/secrets/v1/asks/:id", ({ caller, params }) => (owner(caller) ? removed(store.dropAsk(params.id!)) : denied()));
  router.add("PUT", "/secrets/v1/:id", ({ caller, params, body, signal }) => (owner(caller) ? guarded(() => store.replace(params.id!, given(parse(value, body)), signal)) : denied()), { bodyLimit: 64 << 10 });
  router.add("PUT", "/secrets/v1/:id/free", ({ caller, params, body }) => (owner(caller) ? guarded(() => store.setFree(params.id!, parse(z.object({ free: z.boolean() }), body).free)) : denied()));
  router.add("DELETE", "/secrets/v1/:id", ({ caller, params }) => (owner(caller) ? removed(store.remove(params.id!)) : denied()));

  router.add("POST", "/secrets/v1/vaults", ({ caller, body, signal }) => (owner(caller) ? guarded(() => vaults.connect(parse(vault, body), undefined, signal)) : denied()), { bodyLimit: 64 << 10 });
  router.add("PUT", "/secrets/v1/vaults/:id", ({ caller, params, body, signal }) => (owner(caller) ? guarded(() => vaults.connect(parse(vault, body), params.id!, signal)) : denied()), { bodyLimit: 64 << 10 });
  router.add("DELETE", "/secrets/v1/vaults/:id", ({ caller, params }) => {
    if (!owner(caller)) return denied();
    const done = vaults.remove(params.id!);
    if (done) store.dropVault(params.id!);
    return removed(done);
  });
  router.add("GET", "/secrets/v1/vaults/:id/items", ({ caller, params, signal }) => (owner(caller) ? guarded(() => vaults.entries(params.id!, signal)) : denied()));
  router.add("POST", "/secrets/v1/vaults/:id/fields", ({ caller, params, body, signal }) => (owner(caller) ? guarded(() => vaults.fields(params.id!, parse(z.object({ item: z.string().min(1).max(1000) }), body).item, signal)) : denied()));
}
