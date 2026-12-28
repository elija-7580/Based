// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { actionsFor, answerAnywhere, ANYWHERE_OFF, ANYWHERE_SHORTCUTS, ANYWHERE_SYSTEM, anywherePrompt, anywhereShortcut, anywhereShortcutError, applyShortcut, EMPTY_CONTEXT, isAnywhereWindow, type AnywhereContext, type AnywhereService } from "./anywhere.js";

const ctx = (p: Partial<typeof EMPTY_CONTEXT>) => ({ ...EMPTY_CONTEXT, ...p });

function service(o: Partial<AnywhereService> & { seen?: { system: string; prompt: string }[] } = {}): AnywhereService {
  return {
    enabled: () => true, subscribe: () => () => undefined,
    personal: async () => "",
    write: async (system, prompt) => { o.seen?.push({ system, prompt }); return " Sure, Friday works. "; },
    ...o,
  };
}

describe("write anywhere: what goes to the model", () => {
  it("names the app and sends the selection, or else the field, as context", () => {
    expect(anywherePrompt(" Reply ", ctx({ app: "Mail", title: "Re: Friday", text: "Can we meet Friday?" })))
      .toBe("Instruction: Reply\n\nApp: Mail – Re: Friday\n\nText in the field so far (context only, do not repeat it):\nCan we meet Friday?");
    const p = anywherePrompt("Improve", ctx({ app: "Notes", text: "whole field", selection: "just this" }));
    expect(p).toContain("Selected text (your answer replaces it):\njust this");
    expect(p).not.toContain("whole field");
    expect(anywherePrompt("Write a haiku", EMPTY_CONTEXT)).toBe("Instruction: Write a haiku");
  });

  it("offers only the quick actions that fit what was read", () => {
    expect(actionsFor(EMPTY_CONTEXT)).toEqual([]);
    expect(actionsFor(ctx({ text: "Hello" })).map((a) => a.id)).toEqual(["reply", "continue"]);
    expect(actionsFor(ctx({ text: "Hello", selection: "Hel" })).map((a) => a.id)).toEqual(["improve", "shorter"]);
  });

  it("recognises its own window", () => {
    expect(isAnywhereWindow("?window=anywhere")).toBe(true);
    expect(isAnywhereWindow("?window=meeting-prompt")).toBe(false);
    expect(isAnywhereWindow("")).toBe(false);
  });
});

describe("write anywhere: answering a request", () => {
  const ask = { id: "1", instruction: "Reply that Friday works", context: ctx({ app: "Mail", text: "Can we meet Friday?" }) };

  it("writes with what the memory knows and returns trimmed text", async () => {
    const seen: { system: string; prompt: string }[] = [];
    const a = await answerAnywhere(ask, service({ seen, personal: async (q) => (q.includes("Friday") ? "How the user writes:\n- Short." : "") }), new AbortController().signal);
    expect(a).toEqual({ id: "1", text: "Sure, Friday works." });
    expect(seen[0]!.system.startsWith(ANYWHERE_SYSTEM)).toBe(true);
    expect(seen[0]!.system).toContain("- Short.");
    expect(seen[0]!.prompt).toContain("App: Mail");
  });

  it("works without memory, and when looking it up fails", async () => {
    const seen: { system: string; prompt: string }[] = [];
    await answerAnywhere(ask, service({ seen, personal: async () => { throw new Error("worker gone"); } }), new AbortController().signal);
    expect(seen[0]!.system).toBe(ANYWHERE_SYSTEM);
  });

  it("takes nothing from a password field, from Based itself or without access, and only the end of a long field", async () => {
    for (const flag of ["secure", "own", "needs_access"] as const) {
      const context = ctx({ app: "Safari", title: "Bank hunter2", text: "hunter2", selection: "hunter2", [flag]: true });
      const seen: { system: string; prompt: string }[] = [], asked: string[] = [];
      await answerAnywhere({ id: "1", instruction: "Write", context }, service({ seen, personal: async (q) => { asked.push(q); return ""; } }), new AbortController().signal);
      expect(JSON.stringify([seen, asked])).not.toContain("hunter2");
      expect(actionsFor(context)).toEqual([]);
    }
    const long = "a".repeat(5_000_000) + "the end";
    for (const c of [ctx({ text: long }), ctx({ title: long })]) expect(anywherePrompt("Continue", c).length).toBeLessThan(4200);
    expect(anywherePrompt("Continue", ctx({ text: long }))).toContain("the end");
  });

  it("E9-001: a selection goes to the model whole or is never replaced", () => {
    const whole = "START" + "ü".repeat(5000) + "ENDE";
    const p = anywherePrompt("Improve", ctx({ selection: whole }));
    expect(p).toContain(whole);
    expect(p).toContain("your answer replaces it");
    // Von der Hülle gekürzt oder erst hier: keine Schnellwahl, und das Modell weiß, dass nichts ersetzt wird
    for (const c of [ctx({ selection: "the end", selection_cut: true }), ctx({ selection: "a".repeat(30_000) })]) {
      expect(actionsFor(c)).toEqual([]);
      expect(anywherePrompt("Improve", c)).toContain("does not replace it");
    }
  });

  it("E9-029: white space around the selection stays, once", async () => {
    const say = (selection: string, more: Partial<AnywhereContext> = {}) =>
      answerAnywhere({ id: "1", instruction: "Improve", context: ctx({ selection, ...more }) }, service({ write: async () => "  schönes\n" }), new AbortController().signal);
    expect((await say("altes ")).text).toBe("schönes ");
    expect((await say("\t altes\n")).text).toBe("\t schönes\n");
    expect((await say("altes ", { selection_cut: true })).text).toBe("schönes");
    expect((await say("   ")).text).toBe("schönes");  });

  it("stopped or turned off while preparing: the model is never called", async () => {
    for (const how of ["stop", "off"] as const) {
      const seen: { system: string; prompt: string }[] = [];
      const abort = new AbortController();
      let on = true;
      const a = await answerAnywhere(ask, service({ seen, enabled: () => on, personal: async () => { if (how === "stop") abort.abort(); else on = false; return ""; } }), abort.signal);
      expect(seen).toEqual([]);
      expect(a).toEqual({ id: "1", error: how === "stop" ? "Stopped." : ANYWHERE_OFF });
    }
  });

  it("turned off: no memory lookup, no model, and an answer that arrives later is dropped", async () => {
    const personal = vi.fn(async () => ""), write = vi.fn(async () => "Hello");
    expect(await answerAnywhere(ask, service({ enabled: () => false, personal, write }), new AbortController().signal)).toEqual({ id: "1", error: ANYWHERE_OFF });
    expect(personal).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    let on = true;
    expect(await answerAnywhere(ask, service({ enabled: () => on, write: async () => { on = false; return "Hello"; } }), new AbortController().signal)).toEqual({ id: "1", error: ANYWHERE_OFF });
  });

  it("says what went wrong: empty instruction, no model, empty answer, stopped", async () => {
    const signal = new AbortController().signal;
    expect((await answerAnywhere({ ...ask, instruction: "  " }, service(), signal)).error).toBe("Tell Based what to write.");
    expect((await answerAnywhere(ask, service({ write: async () => { throw new Error("No model is set up."); } }), signal)).error).toBe("No model is set up.");
    expect((await answerAnywhere(ask, service({ write: async () => "  " }), signal)).error).toBe("The model returned nothing. Try again.");
    const abort = new AbortController();
    const stopped = answerAnywhere(ask, service({ write: async () => { abort.abort(); throw new Error("aborted"); } }), abort.signal);
    expect((await stopped).error).toBe("Stopped.");
  });
});

describe("write anywhere: the shortcut", () => {
  it("falls back to the default for anything it doesn't know", () => {
    expect(anywhereShortcut(undefined)).toBe(ANYWHERE_SHORTCUTS[0].id);
    expect(anywhereShortcut("Super+Q")).toBe(ANYWHERE_SHORTCUTS[0].id);
    expect(anywhereShortcut("Alt+Shift+Space")).toBe("Alt+Shift+Space");
  });

  it("applies changes in order, so a slow turn-off never undoes the next turn-on", async () => {
    const seen: (string | null)[] = [];
    const enable = async (s: string | null) => {
      if (s === null) await new Promise((r) => setTimeout(r, 20));
      seen.push(s);
    };
    void applyShortcut(() => null, enable);
    await applyShortcut(() => "Control+Alt+Space", enable);
    expect(seen).toEqual([null, "Control+Alt+Space"]);
  });

  it("says why a shortcut can't be used and forgets it once one works", async () => {
    let told = 0;
    const off = anywhereShortcutError.subscribe(() => { told += 1; });
    await applyShortcut(() => "Control+Alt+B", async () => { throw new Error("already registered"); });
    expect(anywhereShortcutError.get()).toBe("already registered");
    await applyShortcut(() => "Alt+Shift+Space", async () => true);
    expect(anywhereShortcutError.get()).toBeUndefined();
    expect(told).toBe(2);
    off();
  });
});
