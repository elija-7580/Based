// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Führt der Server selbst keine Läufe aus, tun es die offenen Apps. Zwei Geräte sehen eine fällige Routine zur selben Zeit
// frei, bevor sie abgeglichen haben. Der Server ist die eine Stelle, die beide fragen können: Wer zuerst fragt, bekommt
// den Versuch, für so lange, wie eine Lease gilt. Nur im Speicher; nach einem Neustart zählt, was am Lauf steht.
import { isRunFinished, runAttempt, toMs, type RunData } from "@based/brain";
import { BadRequest } from "./sync.js";

/** Wie die Lease eines Laufs (`AgentStore.claimRun`): Danach darf ein anderes Gerät übernehmen. */
const CLAIM_MS = 300_000;
const MAX_CLAIMS = 5_000;
const field = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

export class RunClaims {
  private readonly claims = new Map<string, { owner: string; until: number }>();

  constructor(private readonly run: (id: string) => RunData | undefined, private readonly now: () => number = Date.now) {}

  /** `true`: Dieses Gerät (`owner`) darf den Versuch beginnen. Dieselbe Kennung darf wieder fragen. */
  claim(input: unknown): boolean {
    const { run, attempt, owner } = (input ?? {}) as Record<string, unknown>;
    if (!field(run) || !field(attempt) || !field(owner)) throw new BadRequest("run, attempt and owner are required");
    const now = this.now();
    const known = this.run(run);
    // Schon abgeglichen: fertig, wartet auf eine Antwort oder arbeitet woanders. Ein neuer Versuch steht vielleicht erst auf dem Gerät.
    if (known && runAttempt(known) === attempt) {
      const lease = known.lease;
      if (isRunFinished(known.status) || known.status === "needsYou" || (lease && lease.owner !== owner && toMs(lease.until) > now)) return false;
    }
    const key = `${run} ${attempt}`;
    const held = this.claims.get(key);
    if (held && held.owner !== owner && held.until > now) return false;
    this.claims.delete(key);
    this.claims.set(key, { owner, until: now + CLAIM_MS });
    if (this.claims.size > MAX_CLAIMS) for (const [k, c] of this.claims) if (c.until <= now || this.claims.size > MAX_CLAIMS) this.claims.delete(k);
    return true;
  }
}
