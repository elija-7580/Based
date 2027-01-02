// BSD-199: der Redact-Schritt in der Engine-Schicht. `RedactingProvider` sitzt vor JEDEM Aufruf eines externen
// Modells (System-Prompt, Verlauf, Eingabe, Tool-Ergebnisse, die der Agent nachlädt) und tauscht in der Antwort
// (Text, Thinking, Tool-Argumente) zurück – so führen Werkzeuge mit echten Werten aus. `RedactingEngine` macht
// dasselbe für Engines ohne Anbieter-Schnittstelle (ScriptedEngine; später Server-Engines, die Text bekommen).
// CLI-Engines (Claude Code, Codex) schicken selbst an ihren Anbieter: dort nur Warnung (`redactionPlan`).
import type { JSONValue } from "@based/core";
import type { ChatEngine, ChatRequest, ToolHost } from "../engine.js";
import type { ChatEvent } from "../events.js";
import type { AIProvider, AIResponse, ChatMessage, StreamOptions } from "../messages.js";
import type { Redactor } from "./redactor.js";

/** Wo eine Engine ihr Modell aufruft. */
export type EngineReach = "external" | "local" | "cli";

export type RedactionPlan =
  /** Platzhalter vor dem Aufruf, Rücktausch danach. */
  | "redact"
  /** Aus oder nicht nötig (lokales Modell). */
  | "off"
  /** CLI-Engine: Based kann nicht schwärzen – nur Hinweis, kein Blockieren (Entscheidung 09.11.2026). */
  | "warn";

export function redactionPlan(enabled: boolean, reach: EngineReach): RedactionPlan {
  if (!enabled || reach === "local") return "off";
  return reach === "cli" ? "warn" : "redact";
}

/**
 * BSD-184: Privacy-Check vor dem Senden. Ohne Treffer, an ein lokales Modell oder mit eingeschaltetem Schwärzen geht
 * die Nachricht direkt raus; sonst fragt Based (Trotzdem senden / Schwärzen und senden / Lokales Modell). Eine
 * getroffene Wahl gilt für genau diese Nachricht.
 */
export type PrivacyGate = "send" | "redact" | "ask";
export function privacyGate(o: { hits: number; reach: EngineReach; redactAlways: boolean; decision?: "raw" | "redact" | undefined }): PrivacyGate {
  if (o.hits === 0 || o.reach === "local") return "send";
  if (o.redactAlways || o.decision === "redact") return o.reach === "cli" ? "send" : "redact";
  if (o.decision === "raw") return "send";
  return "ask";
}

export const CLI_REDACT_WARNING = "Redaction is on, but this engine sends your text to its provider itself — Based can't redact it. Use an API model for private content.";

/** Abo-Agent am Server: die Nachricht geht mit Platzhaltern raus, seine Werkzeuge lesen den Workspace aber selbst. */
export const PLAN_REDACT_WARNING = "Redaction is on. Your messages go out with placeholders, but this agent reads your pages itself, unredacted. Use an API model for private content.";

export function redactMessages(r: Redactor, messages: readonly ChatMessage[]): ChatMessage[] {
  if (messages.some(m => m.images?.length)) throw new Error("Redaction cannot hide details in pictures.");
  for (const m of messages) r.reserve(m.content, m.role !== "assistant");
  return messages.map((m) => {
    const out: ChatMessage = { ...m, content: r.redact(m.content).text };
    if (m.toolCalls) out.toolCalls = m.toolCalls.map((c) => ({ ...c, arguments: r.redactJSON(c.arguments) }));
    // rawContent kommt so vom Anbieter (mit Platzhaltern) und muss unverändert zurück (Thinking-Signaturen).
    return out;
  });
}

export const STRAY_PLACEHOLDER = "Nothing was saved or run. The call contains a placeholder that stands for no detail in this chat. Don't guess the value; ask the user for it.";

export class RedactingProvider implements AIProvider {
  constructor(private readonly inner: AIProvider, private readonly redactor: Redactor) {}

  get id() { return this.inner.id; }
  get displayName() { return this.inner.displayName; }
  get models() { return this.inner.models; }
  get local() { return this.inner.local; }

  /**
   * Werkzeuge für dieses Modell: Steht nach dem Rücktausch noch ein Platzhalter in den Angaben, hat das Modell ihn
   * erfunden. Dann wird nichts gespeichert. Was so in der Nachricht oder in einer gelesenen Seite stand, darf bleiben.
   */
  guard(host: ToolHost): ToolHost {
    const r = this.redactor;
    return {
      get specs() { return host.specs; },
      get listed() { return host.listed; },
      isWrite: (name) => host.isWrite(name),
      ...(host.asks ? { asks: (name: string) => host.asks!(name) } : {}),
      ...(host.recordsWrites ? { recordsWrites: (name: string) => host.recordsWrites!(name) } : {}),
      ...(host.parallel ? { parallel: (name: string) => host.parallel!(name) } : {}),
      ...(host.settle ? { settle: async (name: string, input: JSONValue, signal?: AbortSignal) => {
        if (r.hasStray(JSON.stringify(input) ?? "")) throw new Error(STRAY_PLACEHOLDER);
        const settled = await host.settle!(name, input, signal);
        // Was dabei dazukommt (Betreff der beantworteten Mail), schrieb nicht das Modell.
        r.reserve(JSON.stringify(settled) ?? "", true);
        return settled;
      } } : {}),
      call: async (name, input, signal) => r.hasStray(JSON.stringify(input) ?? "")
        ? { text: STRAY_PLACEHOLDER, isError: true }
        : host.call(name, input, signal),
    };
  }

  async stream(messages: ChatMessage[], opts: StreamOptions): Promise<AIResponse> {
    const r = this.redactor;
    const masked = redactMessages(r, messages);
    // Zurück kommt nur, was in dieser Anfrage stand: Ein erfundenes `<EMAIL_1>` holt keine Angabe aus einer anderen.
    const sent = r.issuedIn(JSON.stringify(masked));
    const text = r.streamRestorer(sent);
    const thinking = r.streamRestorer(sent);
    const onEvent = opts.onEvent;
    const res = await this.inner.stream(masked, {
      ...opts,
      ...(opts.cache ? { cache: { prefix: r.redact(opts.cache.prefix).text } } : {}),
      onEvent: onEvent && ((e) => {
        if (e.type === "textDelta") {
          const t = text.push(e.text);
          if (t) onEvent({ type: "textDelta", text: t });
        } else if (e.type === "thinkingDelta") {
          const t = thinking.push(e.text);
          if (t) onEvent({ type: "thinkingDelta", text: t });
        } else onEvent(e);
      }),
    });
    if (onEvent) {
      const t = text.flush();
      if (t) onEvent({ type: "textDelta", text: t });
      const th = thinking.flush();
      if (th) onEvent({ type: "thinkingDelta", text: th });
    }
    const message: ChatMessage = { ...res.message, content: r.restore(res.message.content, sent) };
    if (res.message.toolCalls) message.toolCalls = res.message.toolCalls.map((c) => ({ ...c, arguments: r.restoreJSON(c.arguments, sent) }));
    return { ...res, message, thinking: r.restore(res.thinking, sent) };
  }
}

/** Ereignisse einer Engine zurücktauschen (Deltas gepuffert, damit kein halber Platzhalter erscheint). */
export async function* restoreEvents(r: Redactor, events: AsyncIterable<ChatEvent>): AsyncGenerator<ChatEvent> {
  let text = r.streamRestorer();
  let thinking = r.streamRestorer();
  for await (const e of events) {
    switch (e.type) {
      case "textDelta": {
        const t = text.push(e.text);
        if (t) yield { ...e, text: t };
        break;
      }
      case "thinkingDelta": {
        const t = thinking.push(e.text);
        if (t) yield { ...e, text: t };
        break;
      }
      case "text": {
        const rest = text.flush();
        if (rest) yield { type: "textDelta", text: rest };
        text = r.streamRestorer();
        yield { ...e, text: r.restore(e.text) };
        break;
      }
      case "thinking":
        thinking.flush();
        thinking = r.streamRestorer();
        yield { ...e, text: r.restore(e.text) };
        break;
      case "toolUse":
        yield { ...e, input: r.restoreJSON(e.input) };
        break;
      case "toolResult":
        yield { ...e, output: r.restore(e.output) };
        break;
      case "result":
        yield { ...e, text: r.restore(e.text) };
        break;
      default:
        yield e;
    }
  }
}

export class RedactingEngine implements ChatEngine {
  constructor(private readonly inner: ChatEngine, private readonly redactor: Redactor) {}

  get label() { return this.inner.label; }

  run(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    const r = this.redactor;
    for (const t of [request.system ?? "", request.prompt]) r.reserve(t, true);
    if (request.images?.length) throw new Error("Redaction cannot hide details in pictures.");
    const redacted: ChatRequest = { prompt: r.redact(request.prompt).text };
    if (request.history) redacted.history = redactMessages(r, request.history);
    if (request.system) redacted.system = r.redact(request.system).text;
    return restoreEvents(r, this.inner.run(redacted, signal));
  }
}
