// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Führt der Server selbst keine Läufe aus, tun es die offenen Apps. Zwei Geräte sehen eine fällige Routine zur selben Zeit
// frei, bevor sie abgeglichen haben. Der Server ist die eine Stelle, die beide fragen können: Wer zuerst fragt, bekommt
// den Schritt, für so lange, wie eine Lease gilt (Regel: packages/brain/src/agents/recovery.ts, `RUN_NEW`). Nur im
// Speicher; nach einem Neustart zählt, was am Lauf steht.
import { BUDGET_BUSY, isRunFinished, RUN_NEW, runStep, toMs, type RunData } from "@based/brain";
import { BadRequest } from "./sync.js";

/** Wie die Lease eines Laufs (`AgentStore.claimRun`): Danach darf ein anderes Gerät übernehmen. */
const CLAIM_MS = 300_000;
const MAX_CLAIMS = 5_000;
const field = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

/** Ist der gefragte Versuch älter (< 0), derselbe (0) oder neuer als der bekannte? Von Hand wiederholt zählt vor von selbst. */
function newer(step: string, known: string): number {
  const [a, b] = [step, known].map((s) => s.split(" ")[0]!.split(".").map(Number));
  return (a![0]! - b![0]!) || ((a![1] ?? 0) - (b![1] ?? 0)) || 0;
}

export class RunClaims {
  private readonly claims = new Map<string, { owner: string; until: number }>();

  /** `executes`: Der Server führt Läufe selbst aus. Dann legen Geräte sie nur an (Termine fremder Kalender). */
  constructor(private readonly run: (id: string) => RunData | undefined, private readonly now: () => number = Date.now, private readonly executes: () => boolean = () => false) {}

  /** `true`: Dieses Gerät (`owner`) darf den Schritt beginnen. Dieselbe Kennung darf wieder fragen. */
  claim(input: unknown): boolean | "uncertain" {
    const { run, attempt, owner } = (input ?? {}) as Record<string, unknown>;
    if (!field(run) || !field(attempt) || !field(owner)) throw new BadRequest("run, attempt and owner are required");
    if (attempt !== RUN_NEW && this.executes()) return false;
    const now = this.now();
    const known = this.run(run);
    if (known) {
      if (attempt === RUN_NEW) return false;
      const { lease, status } = known;
      if (!isRunFinished(status) && lease && lease.owner !== owner && toMs(lease.until) > now) return false;
      // Die Freigabe steht vielleicht erst auf dem Gerät, das fragt. Ein neuer Versuch auch.
      const step = runStep(status === "needsYou" && known.approval ? { ...known, resume: { ...known.approval, ok: true } } : known);
      const age = newer(attempt, step);
      if (age < 0 || (age === 0 && (isRunFinished(status) || attempt !== step))) return false;
    }
    const key = `${run} ${attempt}`;
    const held = this.claims.get(key);
    if (held && held.owner !== owner) {
      if (held.until > now) return false;
      // Ein erlaubter Aufruf (Versuch mit Zusatz) ging an ein Gerät, das sich nicht mehr gemeldet hat: Vielleicht geschah er.
      if (attempt.includes(" ") && known?.result !== BUDGET_BUSY) return "uncertain";
    }
    this.claims.delete(key);
    this.claims.set(key, { owner, until: now + CLAIM_MS });
    if (this.claims.size > MAX_CLAIMS) for (const [k, c] of this.claims) if (c.until <= now || this.claims.size > MAX_CLAIMS) this.claims.delete(k);
    return true;
  }
}
