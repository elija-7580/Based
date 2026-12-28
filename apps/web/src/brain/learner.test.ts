// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { LearnState } from "@based/brain";
import { describe, expect, it } from "vitest";
import { Learner } from "./learner.js";
import { DEFAULT_BRAIN_SETTINGS, type BrainSettings } from "./settings.js";

const NOW = 10_000_000_000;
const NOTE = "I am building Based, a notes app that should replace Notion for me. Anna (anna@example.org) designs the website. ".repeat(20);
const STYLE = "- Short sentences.\n- German.";

function setup(opts: { learn?: boolean; canWrite?: boolean; redact?: boolean; samples?: string; answer?: string; during?: () => void } = {}) {
  const settings: BrainSettings = { ...DEFAULT_BRAIN_SETTINGS, redact: { ...DEFAULT_BRAIN_SETTINGS.redact, enabled: opts.redact === true }, memories: { suggest: false, learn: opts.learn !== false } };
  const calls: { system: string; prompt: string }[] = [];
  const styles: string[] = [];
  let reads = 0;
  let state: unknown;
  const learner = new Learner({
    settings: { getState: () => settings },
    canWrite: () => opts.canWrite !== false,
    now: () => NOW,
    storage: { get: () => state, set: (v: LearnState) => { state = JSON.parse(JSON.stringify(v)); } },
    write: async (system, prompt) => {
      calls.push({ system, prompt });
      opts.during?.();
      return opts.answer ?? STYLE;
    },
    client: {
      styleSamples: async () => { reads += 1; return opts.samples ?? NOTE; },
      saveStyle: async (body) => { styles.push(body); return "style"; },
      personNames: async () => [],
    },
  });
  return { settings, forget: () => { state = undefined; }, learner, calls, styles, reads: () => reads };
}

describe("Learner (writing style)", () => {
  it("does nothing while the setting is off or no model is set up", async () => {
    for (const o of [{ learn: false }, { canWrite: false }]) {
      const t = setup(o);
      expect(await t.learner.tick()).toBe("off");
      expect(t.calls).toHaveLength(0);
      expect(t.reads()).toBe(0);
    }
  });

  it("reads the writing style once a week, not again every minute", async () => {
    const t = setup();
    expect(await t.learner.tick()).toBe("style");
    expect(t.styles).toEqual([STYLE]);
    expect(await t.learner.tick()).toBe("idle");
    expect(t.calls).toHaveLength(1);
  });

  it("E4-002: an answer that arrives after Pause or Forget is not saved", async () => {
    const during: { act?: () => void } = {};
    const t = setup({ during: () => during.act?.() });
    during.act = t.forget;
    expect(await t.learner.tick()).toBe("off");
    expect(t.calls).toHaveLength(1);
    during.act = () => { t.settings.memories.learn = false; };
    expect(await t.learner.tick()).toBe("off");
    expect(t.calls).toHaveLength(2);
    expect(t.styles).toEqual([]);
  });

  it("does not retry a failed call every minute", async () => {
    const t = setup({ answer: "no bullets" });
    expect(await t.learner.tick()).toBe("style");
    expect(t.styles).toEqual([]);
    expect(await t.learner.tick()).toBe("idle");
    expect(t.calls).toHaveLength(1);
  });

  it("waits until there is enough text", async () => {
    const t = setup({ samples: "milk" });
    expect(await t.learner.tick()).toBe("idle");
    expect(t.calls).toHaveLength(0);
  });

  it("sends only placeholders when redaction is on", async () => {
    const t = setup({ redact: true });
    await t.learner.tick();
    expect(t.calls[0]!.prompt).toContain("Writing samples");
    expect(t.calls[0]!.prompt).not.toContain("anna@example.org");
  });
});
