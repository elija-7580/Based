// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { hasImages, waitForServer, type AIProvider, type AIResponse, type ProviderEvent } from "@based/brain";

const gone = (message: string) => Object.assign(new Error(message), { status: 503 });
/** Antwort des Anbieters mit Status. Nicht als `status`: daran erkennt `waitForServer` einen Based-Server, der neu startet. */
const refused = (message: string, httpStatus: number) => Object.assign(new Error(message), httpStatus ? { httpStatus } : {});

/** Der Serverschlüssel bleibt am Server. Werkzeugentscheidungen trifft weiter die lokale Engine. */
export function serverProvider(server: { url: string; token: string }, ref: string, request = fetch, onReconnect?: (waiting: boolean) => void): AIProvider {
  const slash = ref.indexOf("/");
  const id = ref.slice(0, slash);
  return {
    id, imageInput: true, displayName: id, models: [ref.slice(slash + 1)],
    async stream(messages, { tools, maxTokens, signal, onEvent, cache }) {
      // Ein Modellaufruf ändert nichts und lässt sich wiederholen. Schon gezeigter Text bleibt stehen, bis die neue
      // Fassung ganz da ist (sie ersetzt ihn). Hat der Aufruf schon ein Werkzeug begonnen, stünde es doppelt da.
      let shown = false, tool = false, cuts = 0;
      const attempt = async (quiet: boolean) => {
        const emit = (e: ProviderEvent) => {
          if (e.type === "toolStart") tool = true;
          if (quiet && (e.type === "textDelta" || e.type === "thinkingDelta")) return;
          shown = true;
          onEvent?.(e);
        };
        try { return await once(emit); }
        catch (e) { throw tool && !signal?.aborted ? new Error("Model response interrupted. Try again.") : e; }
      };
      const once = async (emit: (e: ProviderEvent) => void): Promise<AIResponse> => {
        // A server that predates image support must reject the whole turn, never accept just its text.
        const path = messages.some(m => m.images !== undefined) ? "/agents/v1/model-images" : "/agents/v1/model";
        const response = await request(server.url.replace(/\/+$/, "") + path, {
          method: "POST", headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
          body: JSON.stringify({ ref, messages, tools, maxTokens, ...(cache ? { cache } : {}) }), ...(signal ? { signal } : {}), ...(hasImages(messages) ? { redirect: "error" as const } : {}),
        });
        if (response.status === 409) throw new Error("Model changed. Refresh the connection and retry.");
        if (response.status >= 502 && response.status <= 504) throw gone("Model request failed (HTTP " + response.status + ").");
        if (!response.ok || !response.body) throw refused("Model request failed (HTTP " + response.status + ").", response.status);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const interrupted = () => {
          const message = "Model response interrupted. Try again.";
          return ++cuts > 2 ? new Error(message) : gone(message);
        };
        const invalid = () => new Error("Invalid model response. Try again.");
        let pending = "";
        try {
          for (;;) {
            // Bricht der Strom immer wieder mitten drin ab (sauber zu Ende oder als Netzfehler), ist es kein Neustart:
            // nicht weiter Tokens verbrauchen.
            const { value, done } = await reader.read().catch((e: unknown) => {
              if (signal?.aborted) throw e;
              throw interrupted();
            });
            const lines = (pending + decoder.decode(value, { stream: !done })).split("\n");
            pending = lines.pop()!;
            // A clean EOF can delimit a complete final frame. A partial frame still needs recovery.
            if (done && pending) lines.push(pending);
            for (const line of lines) {
              if (!line.trim()) continue;
              let frame: { event?: ProviderEvent; result?: AIResponse; error?: string };
              try { frame = JSON.parse(line); }
              catch { throw done ? interrupted() : invalid(); }
              if (!frame || typeof frame !== "object" || Array.isArray(frame)) throw invalid();
              if (frame.error !== undefined) {
                if (typeof frame.error !== "string" || !frame.error) throw invalid();
                throw refused(frame.error, Number(/\(HTTP (\d{3})\)/.exec(frame.error)?.[1] ?? 0));
              }
              if (frame.event !== undefined) {
                if (typeof frame.event?.type !== "string") throw invalid();
                emit(frame.event);
              }
              if (frame.result !== undefined) {
                if (!frame.result || typeof frame.result !== "object" || Array.isArray(frame.result)) throw invalid();
                return frame.result;
              }
              if (!frame.event) throw invalid();
            }
            if (done) throw interrupted();
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
      };
      return waitForServer(() => attempt(shown), { signal: signal ?? new AbortController().signal, onWaiting: onReconnect, ...(onReconnect ? {} : { giveUpMs: -1 }) });
    },
  };
}
