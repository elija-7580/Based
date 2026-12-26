// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Passwörter prüfen, ohne den Server anzuhalten (26.12.2026). Eine scrypt-Rechnung dauert knapp 80 ms, und der Server
// ist ein Prozess: synchron gerechnet steht in dieser Zeit alles still. Deshalb rechnet eine Route zuerst hier voraus
// (`prepare`, in eigenen Threads) und prüft danach wie bisher in einem Zug: `derive` nimmt das fertige Ergebnis.
// Sperren und Zählung bleiben so ohne Lücke zwischen gleichzeitigen Versuchen. Ohne Vorausrechnen rechnet `derive` selbst.
//
// - Höchstens zwei Rechnungen zugleich: die Threads teilt sich der Server mit Dateizugriffen.
// - Wer schon angemeldet ist oder von einer bekannten Adresse kommt, wird vor Fremden bedient.
// - Was beim Drankommen nicht mehr gebraucht wird (inzwischen gesperrt oder schon gerechnet), wird nicht gerechnet:
//   sonst hielte eine lange Reihe von Versuchen eines Geräts alle anderen Anmeldungen auf.
import { createHmac, randomBytes, scrypt, scryptSync } from "node:crypto";
import { tooMany, type RouteResult } from "./router.js";

export interface ScryptCost { N: number; r: number; p: number }
/** Was für eine Prüfung zu rechnen ist. */
export interface PasswordInput { password: string; salt: Buffer; cost: ScryptCost }

const KEY_BYTES = 32;
const PARALLEL = 2;
/** So viele Fremde warten höchstens, rund zwei Sekunden Arbeit; danach heißt es „später wieder“. */
export const WAITING_LIMIT = 50;
const KEEP_MS = 10_000;

const options = (c: ScryptCost) => ({ ...c, maxmem: 256 * c.N * c.r });
const key = randomBytes(32);
const mark = (i: PasswordInput) => createHmac("sha256", key).update(JSON.stringify([i.password, i.salt.toString("base64"), i.cost])).digest("base64");
const ready = new Map<string, Buffer>();

export function derive(password: string, salt: Buffer, cost: ScryptCost): Buffer {
  return ready.get(mark({ password, salt, cost })) ?? scryptSync(password.normalize("NFKC"), salt, KEY_BYTES, options(cost));
}

export class PasswordWork {
  private running = 0;
  /** Wie oft wirklich gerechnet wurde. */
  calculated = 0;
  private readonly first: (() => void)[] = [];
  private readonly rest: (() => void)[] = [];

  /** Vorausrechnen, solange `needed` gilt. Eine Antwort heißt: zu viel los, nicht weiter prüfen. */
  async prepare(input: PasswordInput | undefined, known: boolean, needed: () => boolean = () => true): Promise<RouteResult> {
    if (!input) return undefined;
    if (this.running >= PARALLEL) {
      if (!known && this.rest.length >= WAITING_LIMIT) return tooMany(5);
      // Der Platz geht direkt an den Nächsten über, `running` bleibt.
      await new Promise<void>((go) => (known ? this.first : this.rest).push(go));
    } else this.running++;
    try {
      const id = mark(input);
      if (ready.has(id) || !needed()) return undefined;
      this.calculated++;
      const hash = await new Promise<Buffer | undefined>((done) => scrypt(input.password.normalize("NFKC"), input.salt, KEY_BYTES, options(input.cost), (e, out) => done(e ? undefined : out)));
      if (hash) {
        ready.set(id, hash);
        setTimeout(() => ready.delete(id), KEEP_MS).unref();
      }
    } finally {
      const next = this.first.shift() ?? this.rest.shift();
      if (next) next(); else this.running--;
    }
    return undefined;
  }
}
