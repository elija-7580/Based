// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { ContextBudget } from "../context.js";
import { listedSpecs, ModelEngine, runTurn, type ChatEngine, type ChatRequest, type ToolResult } from "../engine.js";
import type { ChatEvent } from "../events.js";
import { AIError, type AIResponse, type ChatMessage, type ProviderEvent, type StreamOptions, type ToolSpec } from "../messages.js";

export const REPLAY_BYTES = 2 * 1024 * 1024;
export const REPLAY_COUNT = 24;
const encode = (s: string) => new TextEncoder().encode(s);

type Outcome<T> = { result: T } | { error: string; overflow: boolean };
type Effect =
  | { kind: "model"; key: string; deltas: ProviderEvent[]; outcome: Outcome<AIResponse> }
  | { kind: "tool"; key: string; events: ChatEvent[]; outcome: Outcome<ToolResult> };
interface Settings {
  provider: string;
  models: readonly string[];
  model: string;
  today: string;
  plan: boolean;
  system?: string;
  contextWindow?: number;
  maxSteps?: number;
  maxTokensPerReply?: number;
  specs?: ToolSpec[];
}

interface Trace {
  v: 1;
  id: string;
  runID: string;
  at: number;
  model: string;
  request: ChatRequest;
  settings?: Settings;
  events: ChatEvent[];
  effects: Effect[];
}

/** Hosts may supply private storage. The default is memory in this process only. */
export interface ReplayStorage {
  ids(): string[];
  read(id: string): string | undefined;
  write(id: string, body: string): void;
  remove(id: string): void;
}

function volatileStorage(): ReplayStorage {
  const rows = new Map<string, string>();
  return {
    ids: () => [...rows.keys()].reverse(),
    read: id => rows.get(id),
    write: (id, body) => { rows.set(id, body); },
    remove: id => { rows.delete(id); },
  };
}

// Fingerprint the full provider input without storing another copy of the growing history at each step.
// Authentication headers, the transport and provider instances never enter the trace.
async function modelKey(messages: ChatMessage[], o: StreamOptions) {
  const bytes = encode(JSON.stringify([messages, o.model, o.tools, o.maxTokens]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function resultOf<T>(outcome: Outcome<T>): T {
  if ("result" in outcome) return outcome.result;
  if (outcome.overflow) throw new AIError("http", outcome.error, 400, "context_length_exceeded");
  throw new Error(outcome.error);
}

function failed(error: unknown): Outcome<never> {
  return { error: error instanceof Error ? error.message : String(error), overflow: ContextBudget.isContextOverflow(error) };
}

function describeTrace(t: Trace, bytes: number) {
  const end = t.events.at(-1);
  if (end?.type !== "failed" && end?.type !== "result") throw new Error("Incomplete replay.");
  return {
    id: t.id, runID: t.runID, at: t.at, model: t.model, bytes,
    mode: t.settings ? "effects" : "events",
    status: end.type === "failed" || end.isError ? "failed" : "done",
    models: t.effects.filter(e => e.kind === "model").length,
    tools: t.events.filter(e => e.type === "toolUse").length,
  };
}

export class AgentReplays {
  private readonly storage: ReplayStorage;
  private generation = 0;
  private active = false;

  constructor(private readonly options: { storage?: ReplayStorage; onSkip?: () => void } = {}) {
    this.storage = options.storage ?? volatileStorage();
  }

  get enabled() { return this.active; }
  setEnabled(enabled: boolean) {
    this.active = enabled;
    if (!enabled) {
      if (this.options.storage) this.generation++;
      else this.clear();
    }
  }
  clear() {
    this.generation++;
    for (const id of this.storage.ids()) this.remove(id);
  }
  remove(id: string) { this.storage.remove(id); }

  private read(id: string) {
    const body = this.storage.read(id);
    if (!body || body.length > REPLAY_BYTES) throw new Error("Missing or oversized replay.");
    const t = JSON.parse(body) as Trace;
    if (t.v !== 1 || t.id !== id) throw new Error("Incompatible replay.");
    return { trace: t, summary: describeTrace(t, encode(body).length) };
  }

  /** Newest first. Excludes tool arguments and all message bodies. */
  list() { return this.storage.ids().map(id => this.read(id).summary); }

  /** Wrap the already-metered engine. No diagnostic failure may cause a second call or fail a live run. */
  capture(runID: string, original: ChatEngine, request: ChatRequest) {
    if (!this.active) return;
    const generation = this.generation;
    let remaining = REPLAY_BYTES;
    const skip = () => {
      try { this.options.onSkip?.(); } catch { /* Diagnostics must not interrupt a live run. */ }
    };
    const valid = () => generation === this.generation && remaining > 0;
    function append<T>(list: T[], item: T) {
      if (!valid()) return;
      try {
        const json = JSON.stringify(item);
        remaining -= encode(json).length;
        if (valid()) list.push(JSON.parse(json) as T);
      } catch { remaining = 0; }
    }
    try {
      const trace: Trace = {
        v: 1, id: crypto.randomUUID(), runID, at: Date.now(), model: original.label,
        request: structuredClone(request), events: [], effects: [],
      };
      let recorded = Promise.resolve();
      const engine = original instanceof ModelEngine ? original.withRuntime(o => {
        const p = o.provider;
        const today = (o.today ?? (() => new Date().toISOString().slice(0, 10)))();
        trace.settings = {
          provider: p.id, models: [...p.models], model: o.model, today, plan: o.policy?.mode === "plan",
          ...(o.system !== undefined ? { system: o.system } : {}),
          ...(o.maxSteps !== undefined ? { maxSteps: o.maxSteps } : {}),
          ...(o.maxTokensPerReply !== undefined ? { maxTokensPerReply: o.maxTokensPerReply } : {}),
          ...(o.contextWindow !== undefined ? { contextWindow: o.contextWindow } : {}),
          ...(o.tools ? { specs: listedSpecs(o.tools) } : {}),
        };
        return {
          ...o, today: () => today,
          provider: {
            id: p.id, displayName: p.displayName, models: p.models, local: p.local,
            async stream(messages, opts) {
              if (!valid()) return p.stream(messages, opts);
              let key: string;
              try { key = await modelKey(messages, opts); }
              catch { remaining = 0; return p.stream(messages, opts); }
              const deltas: ProviderEvent[] = [];
              try {
                const result = await p.stream(messages, opts.onEvent ? {
                  ...opts, onEvent: event => { append(deltas, event); opts.onEvent!(event); },
                } : opts);
                append(trace.effects, { kind: "model", key, deltas, outcome: { result } });
                return result;
              } catch (e) {
                append(trace.effects, { kind: "model", key, deltas, outcome: failed(e) });
                throw e;
              }
            },
          },
        };
      }, dispatch => async (host, call, policy, signal, emit) => {
        // Lese-Aufrufe können zusammen laufen (engine.ts); aufgezeichnet wird in der Reihenfolge der Aufrufe.
        const before = recorded;
        let done = () => {};
        recorded = new Promise<void>((resolve) => { done = resolve; });
        const events: ChatEvent[] = [];
        let key = "";
        try { key = JSON.stringify(call); } catch { remaining = 0; }
        try {
          const result = await dispatch(host, call, policy, signal, e => { append(events, e); emit(e); });
          await before;
          // A live desktop frame belongs to the next inference only. Dropping the
          // entire attempt also avoids a misleading replay with a missing input.
          if ("jpeg" in result && result.jpeg !== undefined) remaining = 0;
          append(trace.effects, { kind: "tool", key, events, outcome: { result } });
          return result;
        } catch (e) {
          await before;
          append(trace.effects, { kind: "tool", key, events, outcome: failed(e) });
          throw e;
        } finally {
          done();
        }
      }) : original;
      return {
        engine,
        push: (event: ChatEvent) => append(trace.events, event),
        finish: () => {
          if (generation !== this.generation) return;
          try {
            if (!valid()) return skip();
            const body = JSON.stringify(trace);
            const bytes = encode(body).length;
            if (bytes > REPLAY_BYTES) return skip();
            describeTrace(trace, bytes);
            this.storage.write(trace.id, body);
            for (const old of this.storage.ids().slice(REPLAY_COUNT)) this.remove(old);
          } catch { skip(); }
        },
      };
    } catch { skip(); return; }
  }

  /** Strict offline replay. No workspace, real provider, approvals, budget, or tool host is accepted here. */
  async replay(id: string, request?: ChatRequest) {
    const { trace: t, summary } = this.read(id);
    if (request && JSON.stringify(request) !== JSON.stringify(t.request)) throw new Error("Replay request mismatch.");
    let events = t.events;
    const s = t.settings;
    if (s) {
      let cursor = 0;
      let mismatch = false;
      const take = (kind: Effect["kind"], key: string) => {
        const effect = t.effects[cursor++];
        if (!effect || effect.kind !== kind || effect.key !== key) {
          mismatch = true;
          throw new Error("Replay effect mismatch.");
        }
        return effect;
      };
      const engine = new ModelEngine({
        ...s,
        today: () => s.today,
        policy: { mode: s.plan ? "plan" : "free" },
        tools: s.specs && {
          specs: s.specs, isWrite: () => false,
          call: async () => { throw new Error("No live tools in replay."); },
        },
        provider: {
          id: s.provider, displayName: s.provider, models: s.models,
          async stream(messages, opts) {
            const e = take("model", await modelKey(messages, opts));
            if (e.kind !== "model") throw new Error("Expected model.");
            for (const delta of e.deltas) opts.onEvent?.(delta);
            return resultOf(e.outcome);
          },
        },
      }, async (_host, call, _policy, _signal, emit) => {
        const e = take("tool", JSON.stringify(call));
        if (e.kind !== "tool") throw new Error("Expected tool.");
        for (const event of e.events) emit(event);
        return resultOf(e.outcome);
      });
      events = [];
      for await (const event of runTurn(engine, t.request, new AbortController().signal)) events.push(event);
      if (mismatch || cursor !== t.effects.length || JSON.stringify(events) !== JSON.stringify(t.events)) {
        throw new Error("Replay mismatch at effect " + cursor + ". No live calls made.");
      }
    }
    const end = events.at(-1);
    return { summary, text: end?.type === "result" ? end.text : "", events };
  }
}
