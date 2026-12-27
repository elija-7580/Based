// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Vor einem Lauf den verbundenen Server fragen, ob ihn schon ein anderes Gerät hat (apps/server/src/run-claims.ts).

/**
 * Ohne Server und bei einem älteren (404) beginnt das Gerät wie früher selbst. Keine oder eine andere Antwort heißt „jetzt
 * nicht“: Der Runner fragt beim nächsten Takt wieder, und wer die Zusage schon hat, bekommt sie noch einmal.
 */
export function claimOnServer(server: () => { url: string; token: string } | undefined, get: typeof fetch = (...a) => fetch(...a)) {
  return async (run: string, attempt: string, owner: string): Promise<boolean | "uncertain"> => {
    const s = server();
    if (!s) return true;
    try {
      const reply = await get(`${s.url.replace(/\/+$/, "")}/agents/v1/runs/claim`, {
        method: "POST", headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ run, attempt, owner }), signal: AbortSignal.timeout(10_000),
      });
      if (reply.status === 404 || reply.status === 405) return true;
      if (!reply.ok) return false;
      const { granted, uncertain } = (await reply.json() as { granted?: unknown; uncertain?: unknown } | null) ?? {};
      return granted === true || (uncertain === true && "uncertain");
    } catch {
      return false;
    }
  };
}
