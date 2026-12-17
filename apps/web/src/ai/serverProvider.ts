// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { AIProvider, AIResponse, ProviderEvent } from "@based/brain";

/** Der Serverschlüssel bleibt am Server. Werkzeugentscheidungen trifft weiter die lokale Engine. */
export function serverProvider(server: { url: string; token: string }, ref: string, request = fetch): AIProvider {
  const slash = ref.indexOf("/");
  const id = ref.slice(0, slash);
  return {
    id, displayName: id, models: [ref.slice(slash + 1)],
    async stream(messages, { tools, maxTokens, signal, onEvent }) {
      const response = await request(server.url.replace(/\/+$/, "") + "/agents/v1/model", {
        method: "POST", headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
        body: JSON.stringify({ ref, messages, tools, maxTokens }), ...(signal ? { signal } : {}),
      });
      if (response.status === 409) throw new Error("Model changed. Refresh the connection and retry.");
      if (!response.ok || !response.body) throw new Error("Model request failed (HTTP " + response.status + ").");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) throw new Error("Model response interrupted. Try again.");
          const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
          pending = lines.pop()!;
          for (const line of lines) {
            const frame = JSON.parse(line) as { event?: ProviderEvent; result?: AIResponse; error?: string };
            if (frame.error) throw new Error(frame.error);
            if (frame.event) onEvent?.(frame.event);
            if (frame.result) return frame.result;
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    },
  };
}
