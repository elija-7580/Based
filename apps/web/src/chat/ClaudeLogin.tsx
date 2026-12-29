// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Claude-Abo anmelden, ohne Terminal: Claude Code auf dem verbundenen Rechner führt die Anmeldung aus und
// speichert sie selbst. Based öffnet nur dessen Anmeldeseite und reicht den Code weiter.
import type { CodingClient } from "@based/brain";
import { CHANNEL, type Channel } from "../shell/beta.js";
import { CodeSignIn, CodeUnclear, type CodeFlow } from "./CodeSignIn.js";

type Target = CodingClient["opts"] & { account?: string };
type Reply = { url?: string; ticket?: string; state?: string };

async function request(target: Target, body: Record<string, unknown>, signal?: AbortSignal): Promise<Reply> {
  const response = await (target.fetch ?? fetch)(target.url.replace(/\/+$/, "") + (target.account ? "/coding/accounts/" + encodeURIComponent(target.account) + "/login" : "/coding/claude/login"), {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store",
    headers: { Authorization: "Bearer " + target.token, "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: signal ?? null,
  });
  if (!response.ok) throw response.status;
  return await response.json() as Reply;
}

const GIVE_UP_MS = 60_000;
const REPLY_MS = 15_000;

/** Eine Anfrage mit Frist: Bleibt die Antwort aus, zählt das wie ein Fehler im Netz (Astra, E4-018). */
async function answerOf(target: Target, body: Record<string, unknown>, signal: AbortSignal, ms = REPLY_MS): Promise<Reply> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new Error("")), ms);
  try { return await request(target, body, AbortSignal.any([signal, limit.signal])); } finally { clearTimeout(timer); }
}
/** Kein Netz, keine Antwort oder ein Fehler am Server: Es sagt nichts darüber, ob die Anmeldung noch gilt. */
const unclear = (e: unknown) => typeof e !== "number" || e >= 500;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("")); }, { once: true });
});

/** „Based Notes“ für alle bietet keine Claude-Anmeldung an, auch nicht an einem selbst gebauten Server; ein Server mit
 *  fertigem Image lehnt sie auch für andere Kanäle ab. Dann meldet der Nutzer sein Claude Code selbst im Terminal an. */
export const ownClaudeSignIn = (server: string | undefined, channel: Channel = CHANNEL) => channel === "stable" || server === "terminal";

export function claudeFlow(target: Target, pollMs = 2000): CodeFlow {
  let ticket: string | undefined;
  let sent = false, open = false;
  return {
    async start(signal) {
      let reply: Reply;
      try { reply = await request(target, { action: "start" }, signal); } catch (e) {
        throw new Error(e === 404 ? "Update your Based server to sign in from here." :
          e === 409 ? "Check for another sign-in window or an existing account." : "");
      }
      ticket = reply.ticket;
      if (!ticket) throw new Error("");
      return reply.url;
    },
    async submit(code, signal) {
      sent = true;
      try { await answerOf(target, { action: "code", ticket, code }, signal); } catch (e) {
        if (unclear(e)) { open = true; throw new CodeUnclear("Could not confirm that your code arrived. Based keeps checking. If nothing happens, press “Finish sign-in” again."); }
        // Der erste Versuch kam doch an, deshalb nimmt der Server keinen zweiten: Das Nachfragen entscheidet.
        if (open) return;
        throw new Error("This sign-in expired. Start again to get a new code.");
      }
    },
    async settled(signal) {
      let answered = Date.now();
      for (;;) {
        await wait(pollMs, signal);
        let state: string | undefined;
        try { ({ state } = await answerOf(target, { action: "poll", ticket }, signal, Math.min(REPLY_MS, Math.max(1, GIVE_UP_MS - (Date.now() - answered))))); } catch (e) {
          // Kurz ohne Netz oder ein Fehler am Server beendet die Anmeldung nicht; erst nach einer Minute ohne Antwort.
          if (signal.aborted || !unclear(e)) throw e;
          if (Date.now() - answered >= GIVE_UP_MS) throw new Error("");
          continue;
        }
        answered = Date.now();
        if (state === "complete") { ticket = undefined; return; }
        if (state !== "waiting") {
          ticket = undefined;
          throw new Error(sent ? "Claude did not accept that code. Start again to get a new one." : "");
        }
      }
    },
    cancel() {
      if (ticket) void request(target, { action: "cancel", ticket }).catch(() => {});
      ticket = undefined;
    },
  };
}

export function ClaudeLogin({ target, local, onReady }: { target: Target; local: boolean; onReady: () => void }) {
  return <CodeSignIn testID="claude-login" resetKey={target.url + "\n" + target.token} site="claude.ai" onReady={onReady} autoOpen={!local}
    flow={() => claudeFlow(target)}
    startLabel={local ? "Sign in with Claude" : "Sign in on server"}
    intro={local ? "Sign in to your Claude subscription on this Mac." :
      "Your Claude program on the server handles sign-in for your own use."} />;
}
