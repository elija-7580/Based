// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Schreibstil (Einstellungen → Memories → „Learn how I write“, opt-in): höchstens wöchentlich liest das Chat-Modell
// Schreibproben und beschreibt den Stil. Regeln, Prompt und Budget: packages/brain/src/memory/learn.ts. Der Stand steht
// auf diesem Gerät (localStorage). Mehrere Tabs: nur einer liest (Web Lock). Tatsachen werden aus Seiten nicht gelernt.
import { workspaceKey } from "../shell/localWorkspace.js";
import { markStyle, parseLearnState, parseStyle, Redactor, styleDue, stylePrompt, STYLE_REFRESH_MS, STYLE_SYSTEM, type LearnState } from "@based/brain";
import type { BrainClient } from "./client.js";
import type { BrainSettingsStore } from "./settings.js";

const KEY = workspaceKey("based.brain.learn");
export const LEARN_TICK_MS = 60_000;

export interface LearnerOptions {
  client: Pick<BrainClient, "styleSamples" | "saveStyle" | "personNames">;
  settings: Pick<BrainSettingsStore, "getState">;
  /** Ein Aufruf des Chat-Modells ohne Werkzeuge. */
  write: (system: string, prompt: string, signal: AbortSignal) => Promise<string>;
  /** Modell eingerichtet und AI an? */
  canWrite: () => boolean;
  now?: () => number;
  storage?: { get(): unknown; set(v: LearnState): void };
}

const localState = {
  get(): unknown {
    try {
      const raw = globalThis.localStorage?.getItem(KEY);
      return raw ? JSON.parse(raw) : undefined;
    } catch {
      return undefined;
    }
  },
  set(v: LearnState) {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(v));
    } catch {
      // nur für diese Sitzung
    }
  },
};

export class Learner {
  private busy = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private abort = new AbortController();
  private readonly storage: NonNullable<LearnerOptions["storage"]>;

  /** `o.now` wird bei jedem Schritt gelesen (E2E stellt die Uhr vor, statt Minuten zu warten). */
  constructor(readonly o: LearnerOptions) {
    this.storage = o.storage ?? localState;
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  start() {
    this.timer ??= setInterval(() => void this.tickLocked(), LEARN_TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.abort.abort();
    this.abort = new AbortController();
  }

  private async tickLocked() {
    const locks = globalThis.navigator?.locks;
    if (!locks) return void (await this.tick());
    await locks.request(workspaceKey("based.brain.learn"), { ifAvailable: true }, async (lock) => {
      if (lock) await this.tick();
    });
  }

  /** Seit dem Merken nicht pausiert und nicht vergessen, auch nicht in einem anderen Fenster (Astra, E4-002). */
  private stillWanted(noted: (s: LearnState) => boolean): boolean {
    return this.o.settings.getState().memories.learn === true && noted(parseLearnState(this.storage.get()));
  }

  /** Ein Modellaufruf; ist Privacy-Redact an, gehen nur Platzhalter raus und die Antwort bekommt die Werte zurück. */
  private async ask(system: string, prompt: string, wanted: () => boolean): Promise<string | undefined> {
    const r = this.o.settings.getState().redact;
    if (!r.enabled) return wanted() ? this.o.write(system, prompt, this.abort.signal) : undefined;
    const names = await this.o.client.personNames().catch(() => [] as string[]);
    if (!wanted()) return undefined;
    const redactor = new Redactor({ names: [...names, ...r.names], kinds: new Set(r.kinds) });
    return redactor.restore(await this.o.write(system, redactor.redact(prompt).text, this.abort.signal));
  }

  /** Ein Schritt: höchstens ein Modellaufruf. Gibt zurück, was getan wurde (für Tests). */
  async tick(): Promise<"off" | "idle" | "style"> {
    if (this.busy || this.o.settings.getState().memories.learn !== true || !this.o.canWrite()) return "off";
    this.busy = true;
    try {
      const state = parseLearnState(this.storage.get());
      // Schreibproben nur holen, wenn der Stil überhaupt fällig sein kann (noch nie oder eine Woche her).
      if (state.style && this.now() - state.style.at < STYLE_REFRESH_MS) return "idle";
      const samples = await this.o.client.styleSamples();
      if (styleDue(state, samples, this.now())) {
        const marked = markStyle(state, samples, this.now());
        this.storage.set(marked);
        const wanted = () => this.stillWanted((s) => s.style !== undefined && s.style.at === marked.style?.at);
        const answer = await this.ask(STYLE_SYSTEM, stylePrompt(samples), wanted);
        if (answer === undefined || !wanted()) return "off";
        const style = parseStyle(answer);
        if (style) await this.o.client.saveStyle(style);
        return "style";
      }
      return "idle";
    } catch {
      return "idle";
    } finally {
      this.busy = false;
    }
  }
}
