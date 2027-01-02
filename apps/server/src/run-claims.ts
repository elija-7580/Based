// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Führt der Server selbst keine Läufe aus, tun es die offenen Apps. Zwei Geräte sehen eine fällige Routine zur selben Zeit
// frei, bevor sie abgeglichen haben. Der Server ist die eine Stelle, die beide fragen können: Wer zuerst fragt, bekommt
// den Schritt, für so lange, wie eine Lease gilt (Regel: packages/brain/src/agents/recovery.ts, `RUN_NEW`).
// Bis die Lease am Lauf selbst steht, muss auch ein neuer Serverprozess die vorherige Zusage beachten.
import { createHash } from "node:crypto";
import { BUDGET_BUSY, dependencyEdge, isRunFinished, retryWaits, RUN_NEW, runStep, toMs, type Rec, type RunData } from "@based/brain";
import type { SqlDatabase } from "@based/sync";
import { BadRequest } from "./sync.js";

/** Wie die Lease eines Laufs (`AgentStore.claimRun`): Danach darf ein anderes Gerät übernehmen. */
const CLAIM_MS = 300_000;
const MAX_CLAIMS = 5_000;
const field = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Ist der gefragte Versuch älter (< 0), derselbe (0) oder neuer als der bekannte? Von Hand wiederholt zählt vor von selbst. */
function newer(step: string, known: string): number {
  const [a, b] = [step, known].map((s) => s.split(" ")[0]!.split(".").map(Number));
  return (a![0]! - b![0]!) || ((a![1] ?? 0) - (b![1] ?? 0)) || 0;
}

export class RunClaims {
  private readonly claims = new Map<string, { owner: string; until: number }>();

  /** `executes`: Der Server führt Läufe selbst aus. Dann legen Geräte sie nur an (Termine fremder Kalender). */
  constructor(private readonly run: (id: string) => RunData | undefined, private readonly now: () => number = Date.now,
    private readonly executes: () => boolean = () => false, private readonly db?: SqlDatabase) {}

  /**
   * Hält eine unabhängige Prüfung den Schritt zurück (ADR 0020)? Ältere Apps kennen die Pflicht nicht, hier gilt sie
   * trotzdem. Nur Schritte mit Prüfpflicht: Ein gewöhnlicher Vorgänger steht vielleicht erst auf dem fragenden Gerät.
   */
  private reviewHolds(run: RunData): boolean {
    const runs = {
      get: (id: string): Rec<RunData> | undefined => {
        const data = this.run(id);
        return data && { id, name: "", data, createdAt: 0, updatedAt: 0 };
      },
    };
    const deps: unknown[] = Array.isArray(run.dependsOn) ? run.dependsOn : [];
    const guarded = run.review !== undefined || deps.some((id) => typeof id === "string" && this.run(id)?.review !== undefined);
    return guarded && deps.some((id) => dependencyEdge(run, id, runs) !== "ready");
  }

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
      if (known.paused || retryWaits(known, now) || (status === "queued" && (known.pendingEffect || known.approval))) return false;
      if (!isRunFinished(status) && lease && lease.owner !== owner && toMs(lease.until) > now) return false;
      // Die Freigabe steht vielleicht erst auf dem Gerät, das fragt. Ein neuer Versuch auch.
      const step = runStep(status === "needsYou" && known.approval ? { ...known, resume: { ...known.approval, ok: true } } : known);
      const age = newer(attempt, step);
      if (age < 0 || (age === 0 && (isRunFinished(status) || attempt !== step))) return false;
      if (this.reviewHolds(known)) return false;
    }
    const key = JSON.stringify([run, attempt]);
    const approved = attempt.includes(" ");
    const uncertain = approved && known?.result !== BUDGET_BUSY;
    if (this.db) {
      // Nur lokale, undurchsichtige Kennungen. Anders als gewöhnliche Leases darf der Nachweis einer
      // vergebenen Freigabe nicht durch Zeitablauf verschwinden. Ohne Speicherung keine Zusage.
      this.db.exec("CREATE TABLE IF NOT EXISTS server_run_claims (step TEXT PRIMARY KEY, holder TEXT NOT NULL, until INTEGER NOT NULL, approved INTEGER NOT NULL)");
      this.db.run("DELETE FROM server_run_claims WHERE approved = 0 AND until <= ?", [now]);
      const step = hash(key), holder = hash(owner);
      const granted = this.db.all(`INSERT INTO server_run_claims VALUES (?, ?, ?, ?)
        ON CONFLICT(step) DO UPDATE SET holder = excluded.holder, until = excluded.until
        WHERE (holder = excluded.holder AND until > ?) OR (until <= ? AND ? = 0)
        RETURNING step`, [step, holder, now + CLAIM_MS, Number(approved), now, now, Number(uncertain)]);
      if (granted.length) return true;
      const held = this.db.all("SELECT until FROM server_run_claims WHERE step = ?", [step])[0];
      return held && Number(held.until) <= now && uncertain ? "uncertain" : false;
    }
    const held = this.claims.get(key);
    if (held && held.owner !== owner) {
      if (held.until > now) return false;
      // Ein erlaubter Aufruf (Versuch mit Zusatz) ging an ein Gerät, das sich nicht mehr gemeldet hat: Vielleicht geschah er.
      if (uncertain) return "uncertain";
    }
    this.claims.delete(key);
    this.claims.set(key, { owner, until: now + CLAIM_MS });
    if (this.claims.size > MAX_CLAIMS) for (const [k, c] of this.claims) if (c.until <= now || this.claims.size > MAX_CLAIMS) this.claims.delete(k);
    return true;
  }
}
