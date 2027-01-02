// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Vor einem Lauf den verbundenen Server fragen, ob ihn schon ein anderes Gerät hat (apps/server/src/run-claims.ts).

import type { Brief, SessionRun } from "@based/brain";

/** `personal`: Mail, Kalender, Dienste und Geräte dieses Kontos. `computes`: Dateien und Befehle im Ordner des Projekts. */
export interface RunRights { personal: boolean; computes: boolean }
export const ALL_RIGHTS: RunRights = { personal: true, computes: true };
/** Sagt ein Server nur, dass die Verbindungen fehlen, fehlt vorsichtshalber beides. */
const rightsIn = ({ personal, computes }: Partial<Record<keyof RunRights, unknown>>): RunRights =>
  ({ personal: personal !== false, computes: computes === undefined ? personal !== false : computes === true });

const at = (url: string | undefined) => url?.replace(/\/+$/, "");
/** Der Lauf für eine Sitzung auf dem Server `url`. Kommt er von einem anderen, kennt der ihn nicht und muss das wissen. */
export const sessionRunAt = (run: SessionRun, url: string, from: string | undefined): SessionRun => (at(url) === at(from) ? run : { ...run, elsewhere: true });

/** So oft und in diesem Abstand fragt das Gerät nach, wenn sein neuer Lauf den Server noch nicht erreicht hat. */
const ARRIVAL_TRIES = 5;
const ARRIVAL_MS = 1_000;
/** Steht am wartenden Lauf, solange der Server ihn nicht kennt (home/waitReason.ts). */
export const RUN_UNSEEN = "Waiting for this run to sync to your server. It starts once the server has it.";
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Ohne Server und bei einem älteren (404) beginnt das Gerät wie früher selbst. Keine oder eine andere Antwort heißt „jetzt
 * nicht“: Der Runner fragt beim nächsten Takt wieder, und wer die Zusage schon hat, bekommt sie noch einmal. `limit`: Was
 * der Lauf auf diesem Gerät benutzen darf, falls andere am Auftrag mitgeschrieben haben.
 * `unknown`: Der Server kennt den Lauf noch nicht und kann das deshalb nicht sagen; der Abgleich folgt gleich. Bleibt er
 * aus, erfährt es `unseen`. `reads`: Der Server will vor dem Modell wissen, was der Lauf liest (`readsOnServer`).
 */
export function claimOnServer(server: () => { url: string; token: string } | undefined, get: typeof fetch = (...a) => fetch(...a), limit?: (run: string, rights: RunRights, reads: boolean) => void, wait: (ms: number) => Promise<void> = pause, unseen?: (run: string, attempt: string) => void) {
  return async (run: string, attempt: string, owner: string): Promise<boolean | "uncertain"> => {
    const s = server();
    if (!s) return true;
    try {
      for (let tries = 1; ; tries++) {
        const reply = await get(`${s.url.replace(/\/+$/, "")}/agents/v1/runs/claim`, {
          method: "POST", headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ run, attempt, owner, ...(limit && { limits: true }) }), signal: AbortSignal.timeout(10_000),
        });
        if (reply.status === 404 || reply.status === 405) return true;
        if (!reply.ok) return false;
        const { granted, uncertain, unknown, reads, ...rights } = (await reply.json() as Partial<Record<"granted" | "uncertain" | "unknown" | "reads" | keyof RunRights, unknown>> | null) ?? {};
        if (unknown === true && granted !== true) {
          if (tries >= ARRIVAL_TRIES) { unseen?.(run, attempt); return false; }
          await wait(ARRIVAL_MS);
          continue;
        }
        limit?.(run, rightsIn(rights), reads === true);
        return granted === true || (uncertain === true && "uncertain");
      }
    } catch {
      return false;
    }
  };
}

/** Antwort auf „was liest dieser Lauf?“: je Stück, ob es wegbleibt, und was der Lauf damit noch darf. */
export interface ReadsAnswer extends RunRights { withheld: readonly boolean[] }
const READS_TRIES = 3;
const NO_READS_ANSWER = "Your server did not answer, so Based could not check whose text this run reads. Check the connection to your server, then try again.";

/**
 * Den Server fragen, was ein Lauf dieser App nicht zu lesen bekommt. `request`: Der Text gehört zum Auftrag, er bleibt
 * stehen und zählt für die Rechte. Ohne Antwort beginnt der Lauf nicht: Sonst stünde Text anderer neben eigenen Mails.
 */
export function readsOnServer(server: () => { url: string; token: string } | undefined, get: typeof fetch = (...a) => fetch(...a), wait: (ms: number) => Promise<void> = pause) {
  return async (run: string, brief: Brief, request: boolean): Promise<ReadsAnswer> => {
    for (let tries = 1; ; tries++) {
      const s = server();
      const reply = s && await get(`${s.url.replace(/\/+$/, "")}/agents/v1/runs/reads`, {
        method: "POST", headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ run, pieces: brief.pieces, ...(request && { request: true }) }), signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
      if (reply?.ok) {
        const { withheld, ...rights } = (await reply.json() as Partial<Record<keyof ReadsAnswer, unknown>> | null) ?? {};
        if (Array.isArray(withheld) && typeof rights.personal === "boolean") return { withheld: withheld.map(flag => flag === true), ...rightsIn(rights) };
      }
      if (tries >= READS_TRIES) throw new Error(NO_READS_ANSWER);
      await wait(ARRIVAL_MS);
    }
  };
}

/** Steht in der Antwort eines Werkzeugs Text von anderen? Ohne Auskunft gilt sie als fremd: Dann fragt der Lauf, statt zu scheitern. */
export function othersOnServer(server: () => { url: string; token: string } | undefined, get: typeof fetch = (...a) => fetch(...a)) {
  return async (run: string, input: unknown, output: string): Promise<boolean> => {
    const s = server();
    try {
      const reply = s && await get(`${s.url.replace(/\/+$/, "")}/agents/v1/runs/reads`, {
        method: "POST", headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ run, tool: { input, output } }), signal: AbortSignal.timeout(10_000),
      });
      return !reply?.ok || (await reply.json() as { foreign?: unknown } | null)?.foreign !== false;
    } catch {
      return true;
    }
  };
}
