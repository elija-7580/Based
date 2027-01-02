// OpenAI Chat Completions, gestreamt – auch für OpenAI-kompatible Server (Ollama, LM Studio, OpenRouter …).
// Portiert aus Swift `OpenAIProvider` / `OpenAIStream` (BasedBrain/AI/OpenAI.swift). Ollama läuft wie dort über
// seinen OpenAI-kompatiblen Endpunkt (`/v1`), ohne Schlüssel.
import type { JSONValue } from "@based/core";
import { AIError, hasImages, type AIProvider, type AIResponse, type ChatMessage, type ProviderEvent, type StreamOptions, type ToolCall } from "../messages.js";
import { HTTPFailure, RetryPolicy, streamSSE, type FetchLike } from "../retry.js";
import type { SSEEvent } from "../sse.js";

type Obj = { [key: string]: JSONValue };
const isObj = (v: JSONValue | undefined): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: JSONValue | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const int = (v: JSONValue | undefined): number | undefined => (typeof v === "number" ? v : undefined);

/** Welches Feld das Antwortlimit trägt: OpenAI will `max_completion_tokens`, ältere kompatible Server nur `max_tokens`. */
export type TokenField = "auto" | "max_tokens" | "max_completion_tokens";

export interface OpenAIOptions {
  id?: string;
  displayName?: string;
  apiKey: string;
  baseURL?: string;
  models?: readonly string[];
  tokenField?: TokenField;
  retry?: RetryPolicy;
  fetch?: FetchLike;
  /** See `AIProvider.local`. Only the caller knows whose server this is. */
  local?: boolean | undefined;
}

export const OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";

export class OpenAIProvider implements AIProvider {
  readonly imageInput = true;
  readonly local: boolean | undefined;
  readonly id: string;
  readonly displayName: string;
  readonly models: readonly string[];
  readonly baseURL: string;
  readonly tokenField: TokenField;
  retry: RetryPolicy;
  private readonly apiKey: string;
  private readonly fetch: FetchLike;

  constructor(o: OpenAIOptions) {
    this.id = o.id ?? "openai";
    this.local = o.local;
    this.displayName = o.displayName ?? "ChatGPT (OpenAI)";
    this.apiKey = o.apiKey;
    this.baseURL = (o.baseURL ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.models = o.models ?? [];
    this.tokenField = o.tokenField ?? "auto";
    this.retry = o.retry ?? new RetryPolicy();
    this.fetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init));
  }

  /** Lokale Modelle über Ollamas OpenAI-kompatiblen Endpunkt (kein Schlüssel nötig). */
  static ollama(o: { baseURL?: string; models?: readonly string[]; fetch?: FetchLike; retry?: RetryPolicy; local?: boolean | undefined } = {}): OpenAIProvider {
    return new OpenAIProvider({ id: "ollama", displayName: "Ollama (local)", apiKey: "ollama", baseURL: o.baseURL ?? OLLAMA_BASE_URL, ...(o.models ? { models: o.models } : {}), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.retry ? { retry: o.retry } : {}), local: o.local });
  }

  /** Der Feldname, der wirklich geschickt wird. */
  get resolvedTokenField(): "max_tokens" | "max_completion_tokens" {
    if (this.tokenField !== "auto") return this.tokenField;
    let host = "";
    try {
      host = new URL(this.baseURL).hostname;
    } catch {
      host = "";
    }
    return host.endsWith("openai.com") ? "max_completion_tokens" : "max_tokens";
  }

  async stream(messages: ChatMessage[], opts: StreamOptions): Promise<AIResponse> {
    const body = this.requestBody(messages, opts);
    body.stream = true;
    if (this.resolvedTokenField === "max_completion_tokens") body.stream_options = { include_usage: true };
    const onEvent = opts.onEvent ?? (() => undefined);
    return streamSSE({
      fetch: this.fetch, url: this.baseURL + "/chat/completions", headers: { Authorization: `Bearer ${this.apiKey}` }, body, policy: this.retry, signal: opts.signal, stay: hasImages(messages),
      makeState: () => new OpenAIStream(),
      handle: (state, e) => state.apply(e, onEvent),
      finish: state => state.response(),
    });
  }

  requestBody(messages: ChatMessage[], opts: Pick<StreamOptions, "model" | "tools" | "maxTokens">): Obj {
    if (!this.apiKey) throw AIError.missingKey(this.displayName);
    const msgs: JSONValue[] = [];
    for (const m of messages) {
      switch (m.role) {
        case "system": msgs.push({ role: "system", content: m.content }); break;
        case "user": {
          const images = m.images?.length ? m.images : m.jpeg ? [{ mimeType: "image/jpeg", data: m.jpeg }] : [];
          const content: JSONValue[] = m.content ? [{ type: "text", text: m.content }] : [];
          for (const image of images) content.push({ type: "image_url", image_url: { url: "data:" + image.mimeType + ";base64," + image.data } });
          msgs.push({ role: "user", content: images.length ? content : m.content });
          break;
        }
        case "assistant": {
          const o: Obj = { role: "assistant", content: m.content ? m.content : null };
          if (m.toolCalls?.length) o.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));
          msgs.push(o);
          break;
        }
        case "tool": msgs.push({ role: "tool", tool_call_id: m.toolCallID ?? "", content: m.content }); break;
      }
    }
    const body: Obj = { model: opts.model, messages: msgs, [this.resolvedTokenField]: opts.maxTokens };
    if (opts.tools.length > 0) body.tools = opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    return body;
  }
}

/** Faltet einen Chat-Completions-Strom zur fertigen Antwort. */
export class OpenAIStream {
  private text = "";
  private reasoning = "";
  private calls = new Map<number, { id: string; name: string; args: string; started: boolean }>();
  private finish: string | undefined;
  private done = false;
  private hasChoice = false;
  private usage = { inputTokens: 0, outputTokens: 0 };

  apply(e: SSEEvent, onEvent: (e: ProviderEvent) => void): boolean {
    const d = e.data.trim();
    if (d === "[DONE]") { this.done = true; return false; }
    let v: JSONValue;
    try {
      v = JSON.parse(d) as JSONValue;
    } catch {
      return false;
    }
    if (!isObj(v)) return false;
    if (v.error !== undefined && v.error !== null) {
      const err = isObj(v.error) ? v.error : {};
      throw new HTTPFailure(int(err.code) ?? 500, str(err.message) ?? JSON.stringify(v.error));
    }
    if (isObj(v.usage)) {
      const inputTokens = int(v.usage.prompt_tokens) ?? 0;
      const details = v.usage.prompt_tokens_details;
      const cached = isObj(details) ? int(details.cached_tokens) : undefined;
      this.usage = { inputTokens, outputTokens: int(v.usage.completion_tokens) ?? 0,
        ...(cached !== undefined && Number.isSafeInteger(cached) && cached > 0 && cached <= inputTokens && { cacheReadTokens: cached }) };
    }
    const choice = Array.isArray(v.choices) ? v.choices[0] : undefined;
    if (!isObj(choice)) return false;
    this.hasChoice = true;
    const f = str(choice.finish_reason);
    if (f) this.finish = f;
    const delta = choice.delta;
    if (!isObj(delta)) return false;
    let shown = false;
    const r = str(delta.reasoning_content) ?? str(delta.reasoning);
    if (r) {
      this.reasoning += r;
      onEvent({ type: "thinkingDelta", text: r });
      shown = true;
    }
    const t = str(delta.content);
    if (t) {
      this.text += t;
      onEvent({ type: "textDelta", text: t });
      shown = true;
    }
    for (const c of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      if (!isObj(c)) continue;
      const i = int(c.index) ?? 0;
      const cur = this.calls.get(i) ?? { id: "", name: "", args: "", started: false };
      const fn = isObj(c.function) ? c.function : {};
      const id = str(c.id);
      if (id) cur.id = id;
      const n = str(fn.name);
      if (n) cur.name += n;
      const a = str(fn.arguments) ?? "";
      cur.args += a;
      if (!cur.started && cur.id && cur.name) {
        cur.started = true;
        onEvent({ type: "toolStart", id: cur.id, name: cur.name });
        if (cur.args) onEvent({ type: "toolInputDelta", id: cur.id, json: cur.args });
        shown = true;
      } else if (cur.started && a) {
        onEvent({ type: "toolInputDelta", id: cur.id, json: a });
        shown = true;
      }
      this.calls.set(i, cur);
    }
    return shown;
  }

  response(): AIResponse {
    if (!this.hasChoice) throw AIError.badResponse("empty stream");
    // Some compatible servers send only one of finish_reason and [DONE].
    if (!this.finish && !this.done) throw AIError.network("The connection closed before the model finished its response.");
    if (this.calls.size && (this.finish === "length" || this.finish === "content_filter")) throw AIError.badResponse("The model returned incomplete tool arguments.");
    const toolCalls: ToolCall[] = [...this.calls.keys()].sort((a, b) => a - b).map((i) => {
      const c = this.calls.get(i)!;
      let args: JSONValue = {};
      try {
        args = JSON.parse(c.args || "{}") as JSONValue;
      } catch {
        throw AIError.badResponse("The model returned incomplete tool arguments.");
      }
      return { id: c.id || crypto.randomUUID(), name: c.name, arguments: args };
    });
    const r: AIResponse = { message: { role: "assistant", content: this.text, toolCalls }, usage: this.usage, thinking: this.reasoning };
    if (this.finish !== undefined) r.stopReason = this.finish;
    return r;
  }
}
