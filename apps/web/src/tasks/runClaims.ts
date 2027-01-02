// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Vor einem Lauf den verbundenen Server fragen, ob ihn schon ein anderes Gerät hat (apps/server/src/run-claims.ts).

/** So oft und in diesem Abstand fragt das Gerät nach, wenn sein neuer Lauf den Server noch nicht erreicht hat. */
const ARRIVAL_TRIES = 5;
const ARRIVAL_MS = 1_000;
/** Steht am wartenden Lauf, solange der Server ihn nicht kennt (home/waitReason.ts). */
export const RUN_UNSEEN = "Waiting for this run to sync to your server. It starts once the server has it.";
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Ohne Server und bei einem älteren (404) beginnt das Gerät wie früher selbst. Keine oder eine andere Antwort heißt „jetzt
 * nicht“: Der Runner fragt beim nächsten Takt wieder, und wer die Zusage schon hat, bekommt sie noch einmal. `limit`: Ein
 * anderes Konto hat am Auftrag mitgeschrieben, der Lauf bekommt die persönlichen Verbindungen dieses Geräts nicht.
 * `unknown`: Der Server kennt den Lauf noch nicht und kann das deshalb nicht sagen; der Abgleich folgt gleich. Bleibt er
 * aus, erfährt es `unseen`.
 */
export function claimOnServer(server: () => { url: string; token: string } | undefined, get: typeof fetch = (...a) => fetch(...a), limit?: (run: string, limited: boolean) => void, wait: (ms: number) => Promise<void> = pause, unseen?: (run: string, attempt: string) => void) {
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
        const { granted, uncertain, personal, unknown } = (await reply.json() as { granted?: unknown; uncertain?: unknown; personal?: unknown; unknown?: unknown } | null) ?? {};
        if (unknown === true && granted !== true) {
          if (tries >= ARRIVAL_TRIES) { unseen?.(run, attempt); return false; }
          await wait(ARRIVAL_MS);
          continue;
        }
        limit?.(run, personal === false);
        return granted === true || (uncertain === true && "uncertain");
      }
    } catch {
      return false;
    }
  };
}
