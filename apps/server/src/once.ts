// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anfragen, die draußen wirken oder hier etwas anlegen, laufen je Kennung (`?op=`, packages/brain/src/operation.ts)
// höchstens einmal. Der Browser wiederholt einen POST von selbst, wenn die Verbindung vor der Antwort abbricht; der
// Mensch drückt noch einmal. Beide bekommen das erste Ergebnis.
//
// Die Kennung steht im Journal (`EffectLedger`), bevor etwas geschieht. Ergebnisse bleiben nur im Speicher, denn sie
// können Adressen oder das Geheimnis eines Links enthalten. Nach einem Neustart weiß der Server also, ob die Handlung
// zu Ende kam. War sie nur begonnen, sagt er das und führt sie nicht noch einmal aus.
import { createHash } from "node:crypto";
import type { EffectLedger } from "./effect-ledger.js";
import type { Logger } from "./log.js";
import type { RouteResult } from "./router.js";

/** Wie eine Route mit einer Kennung umgeht. Ohne Kennung (ältere App) läuft sie wie immer. */
export interface OnceRule {
  /** Was der Mensch prüfen soll, wenn der Ausgang offen ist („It may already have been sent. Check Sent …“). */
  unsure: string;
  /** Antwort, wenn die Handlung zu Ende kam, ihr Ergebnis aber nicht mehr im Speicher liegt. Ohne: `unsure`. */
  done?: (() => RouteResult | Promise<RouteResult>) | undefined;
  /** Noch einmal ausführen schadet nicht (die Route erkennt selbst, was schon da ist): nach einem Neustart läuft sie neu. */
  again?: true | undefined;
}
export interface OnceRequest { op: string; route: string; path: string; body: Buffer }

const PREFIX = "op:";
const KEEP_MS = 3_600_000, KEEP = 200, KEEP_BYTES = 1 << 20;
const OP = /^[\w-]{16,64}$/;

export class OnceRequests {
  private readonly kept = new Map<string, { digest: string; at: number; result: Promise<RouteResult> }>();

  constructor(private readonly ledger: EffectLedger, private readonly log: Logger, private readonly now: () => number = Date.now) {
    try { ledger.pruneRequests(PREFIX); } catch { /* volle Platte: beim nächsten Start */ }
  }

  async run(rule: OnceRule, { op, route, path, body }: OnceRequest, work: () => Promise<RouteResult> | RouteResult): Promise<RouteResult> {
    if (!OP.test(op)) return { status: 400, json: { error: "op must be 16 to 64 letters, digits, - or _" } };
    const id = PREFIX + op, digest = createHash("sha256").update(`${route}\n${path}\n`).update(body).digest("hex");
    const other: RouteResult = { status: 409, json: { error: "This was already submitted with different content. " + rule.unsure } };
    for (const [key, k] of this.kept) if (k.at + KEEP_MS <= this.now()) this.kept.delete(key); else break;
    const known = this.kept.get(id);
    if (known) return known.digest === digest ? known.result : other;
    let state: ReturnType<EffectLedger["beginRequest"]>;
    // Ohne Eintrag im Journal geht nichts hinaus: eine Wiederholung ließe sich nicht erkennen.
    try { state = this.ledger.beginRequest(id, route, digest, rule.again && (rule.done ? "begun" : "any")); }
    catch { return { status: 507, json: { error: "The server can't save changes right now, so nothing was done. Check its free disk space." } }; }
    if (state === "other") return other;
    if (state === "done" && rule.done) return rule.done();
    if (state !== "new") return { status: 409, json: { error: "Based could not confirm this. " + rule.unsure, uncertain: true } };
    const result = this.finish(rule, id, route, work);
    this.kept.set(id, { digest, at: this.now(), result });
    if (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value!);
    return result;
  }

  private async finish(rule: OnceRule, id: string, route: string, work: () => Promise<RouteResult> | RouteResult): Promise<RouteResult> {
    let result: RouteResult;
    try { result = await work(); }
    catch (e) {
      this.log.error("handler failed", { path: route, error: e instanceof Error ? e.name : "unknown" });
      result = { status: 500, json: { error: "Something went wrong on the server." } };
    }
    const undone = result?.undone ?? (result !== undefined && result.status >= 400 && result.status < 500);
    try {
      if (undone) this.ledger.releaseRequest(id);
      else this.ledger.finish(id, result && result.status < 400 ? "done" : "uncertain");
    } catch { /* bleibt „running“: nach einem Neustart gilt sie als ungewiss */ }
    if (undone || (result?.body?.length ?? 0) > KEEP_BYTES) this.kept.delete(id);
    if (undone || !result || result.status < 400) return result;
    const { error } = (result.json ?? {}) as { error?: string };
    return { ...result, json: { ...(result.json as object | undefined), error: `${error ?? "Something went wrong on the server."} ${rule.unsure}`, uncertain: true } };
  }
}
