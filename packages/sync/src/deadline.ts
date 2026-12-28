// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Anfragen mit Zeitgrenze. Nach Ruhezustand oder Netzwechsel kann eine Anfrage ohne Antwort und ohne Fehler offen
// bleiben. Der Abgleich wartet immer nur auf eine Runde: Ohne Grenze stünde er dann, bis die App neu startet.

/** So lange darf eine gewöhnliche Anfrage samt Antwort dauern. */
export const REQUEST_LIMIT_MS = 60_000;
/** Höchste Grenze nach mehreren abgelaufenen Anfragen (sehr langsame Leitung, großes Paket). */
export const REQUEST_LIMIT_MAX_MS = 10 * 60_000;

export class RequestTimeoutError extends Error {
  constructor(readonly afterMs: number) {
    super("The connection to the sync server timed out");
    this.name = "RequestTimeoutError";
  }
}

/**
 * `run` bis zum Ende, höchstens `ms` lang. Danach oder wenn `outer` abbricht, endet das Warten sofort, auch wenn `run`
 * sein Abbruchsignal nicht beachtet (eine hängende Anfrage tut das womöglich nicht).
 */
export async function withDeadline<T>(ms: number, outer: AbortSignal | null | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onOuter: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      const end = (reason: unknown) => {
        reject(reason);
        abort.abort(reason);
      };
      onOuter = () => end(outer?.reason ?? new DOMException("Aborted", "AbortError"));
      if (outer?.aborted) return onOuter();
      outer?.addEventListener("abort", onOuter);
      timer = setTimeout(() => end(new RequestTimeoutError(ms)), ms);
      run(abort.signal).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    if (onOuter) outer?.removeEventListener("abort", onOuter);
  }
}

/**
 * Die Grenze je Art von Anfrage. Läuft sie ab, verdoppelt sie sich bis `REQUEST_LIMIT_MAX_MS`: Was auf einer langsamen
 * Leitung nur länger braucht, kommt so beim nächsten oder übernächsten Versuch durch, statt für immer zu scheitern.
 */
export class RequestLimits {
  private readonly raised = new Map<string, number>();
  constructor(private readonly base = REQUEST_LIMIT_MS) {}

  async run<T>(kind: string, outer: AbortSignal | null | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ms = this.raised.get(kind) ?? this.base;
    const started = Date.now();
    try {
      const result = await withDeadline(ms, outer, run);
      // Wieder schnell: Die Leitung war nur vorübergehend weg.
      if (Date.now() - started < this.base / 2) this.raised.delete(kind);
      return result;
    } catch (e) {
      if (e instanceof RequestTimeoutError) this.raised.set(kind, Math.min(ms * 2, Math.max(this.base, REQUEST_LIMIT_MAX_MS)));
      throw e;
    }
  }
}

const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * `fetch` mit Zeitgrenze für Anfrage und Antwort zusammen; die Antwort kommt vollständig gelesen zurück. `kindOf`: welche
 * Anfragen sich eine Grenze teilen (Standard: je Methode). Kurze und lange gehören getrennt, sonst nimmt die schnelle
 * Antwort der kurzen der langen die Verlängerung wieder weg.
 */
export function limitedFetch(fetcher: typeof fetch, base = REQUEST_LIMIT_MS, kindOf: (method: string, url: string) => string = (method) => method): typeof fetch {
  const limits = new RequestLimits(base);
  return (input, init) => limits.run(kindOf(init?.method ?? "GET", typeof input === "string" ? input : input instanceof URL ? input.href : input.url), init?.signal, async (signal) => {
    const res = await fetcher(input, { ...init, signal });
    const body = NO_BODY.has(res.status) ? null : await res.arrayBuffer();
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  });
}
