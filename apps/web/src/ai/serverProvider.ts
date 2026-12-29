// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { waitForServer, type AIProvider, type AIResponse, type ProviderEvent } from "@based/brain";

const gone = (message: string) => Object.assign(new Error(message), { status: 503 });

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
          body: JSON.stringify({ ref, messages, tools, maxTokens, ...(cache ? { cache } : {}) }), ...(signal ? { signal } : {}),
        });
        if (response.status === 409) throw new Error("Model changed. Refresh the connection and retry.");
        if (response.status >= 502 && response.status <= 504) throw gone("Model request failed (HTTP " + response.status + ").");
        if (!response.ok || !response.body) throw new Error("Model request failed (HTTP " + response.status + ").");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        try {
          for (;;) {
            // Bricht der Strom immer wieder mitten drin ab (sauber zu Ende oder als Netzfehler), ist es kein Neustart:
            // nicht weiter Tokens verbrauchen.
            const { value, done } = await reader.read().catch((e: unknown) => { if (signal?.aborted) throw e; return { value: undefined, done: true as const }; });
            if (done) throw ++cuts > 2 ? new Error("Model response interrupted. Try again.") : gone("Model response interrupted. Try again.");
            const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
            pending = lines.pop()!;
            for (const line of lines) {
              const frame = JSON.parse(line) as { event?: ProviderEvent; result?: AIResponse; error?: string };
              if (frame.error) throw new Error(frame.error);
              if (frame.event) emit(frame.event);
              if (frame.result) return frame.result;
            }
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
      };
      return waitForServer(() => attempt(shown), { signal: signal ?? new AbortController().signal, onWaiting: onReconnect, ...(onReconnect ? {} : { giveUpMs: -1 }) });
    },
  };
}
