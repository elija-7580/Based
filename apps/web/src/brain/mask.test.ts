// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Redactor, runTurn } from "@based/brain";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiConfig } from "../chat/aiConfig.js";
import { ChatController, type ChatBackend } from "../chat/controller.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { maskPeople, privacyMask } from "./mask.js";
import { brainSettings } from "./settings.js";

const SECRETS = ["Anna Schmidt", "Jonas Weber", "anna@example.org"];
const TEXT = "Anna Schmidt and Jonas Weber, anna@example.org";

/** Einstellungen mit einem Modell außer Haus und einem auf diesem Rechner; `answer` bildet die Antwort aus dem Text der Anfrage. */
function setup(answer: (sent: string) => string) {
  const local = new Map<string, string>();
  const storage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) };
  const secrets = new SecretStore(memoryKV());
  const config = new AiConfig({ storage, secrets: () => secrets, server: () => undefined, mask: privacyMask });
  config.setProvider("openai", { models: ["away"] });
  config.setProvider("ollama", { models: ["here"] });
  const sent: string[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] };
    const text = body.messages.filter((m) => m.role === "user").map((m) => m.content).join("\n");
    sent.push(JSON.stringify(body));
    const frame = (delta: object, finish: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    // Zwei Stücke, damit ein Platzhalter auch zerteilt ankommt.
    const out = answer(text), half = Math.ceil(out.length / 2);
    return new Response(frame({ content: out.slice(0, half) }, null) + frame({ content: out.slice(half) }, null) + frame({}, "stop") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof globalThis.fetch;
  const controller = new ChatController({ backend: {} as ChatBackend, config, fetch });
  return { config, controller, fetch, sent, use: async (ref: string) => { await config.setKey("openai", "k"); config.setModel(ref); } };
}

const signal = () => new AbortController().signal;

describe("Schwärzen an der Stelle, an der jede Anfrage an ein Modell entsteht", () => {
  beforeEach(() => {
    maskPeople(async () => ["Anna Schmidt"]);
    brainSettings().update((s) => ({ ...s, redact: { ...s.redact, enabled: true, names: ["Jonas Weber"] } }));
  });

  it("Ask AI, Autofill und Calls: außer Haus nur Platzhalter, zurück kommen die echten Angaben, auch beim Streamen", async () => {
    const t = setup((s) => "Written: " + s);
    await t.use("openai/away");
    const seen: string[] = [];
    expect(await t.controller.write("Rewrite.", TEXT, signal(), { onText: (x) => seen.push(x) })).toBe("Written: " + TEXT);
    for (const s of SECRETS) expect(t.sent.join()).not.toContain(s);
    expect(seen.at(-1)).toBe("Written: " + TEXT);
    expect(seen.join()).not.toMatch(/(PERSON|EMAIL)_\d/);
  });

  it("verändert das Modell die Schreibweise eines Platzhalters, steht trotzdem die echte Angabe da", async () => {
    const t = setup(() => "Hi \\<PERSON_1\\>, mail &lt;EMAIL_1&gt; or PERSON_2.");
    await t.use("openai/away");
    const out = await t.controller.write("", TEXT, signal());
    for (const s of SECRETS) expect(out).toContain(s);
    expect(out).not.toMatch(/[<>\\&]|_\d/);
  });

  it("erfindet das Modell einen Platzhalter, kommt ein Fehler statt eines Textes, der in der Seite landet", async () => {
    const t = setup(() => "Call <PHONE_7>.");
    await t.use("openai/away");
    await expect(t.controller.write("", TEXT, signal())).rejects.toThrow("nothing was changed");
    // Stand er schon im Text des Menschen, ist er keiner von uns.
    expect(await t.controller.write("", "Explain <PHONE_7>", signal())).toBe("Call <PHONE_7>.");
  });

  it("gilt auch für Engines (Agenten, Meetings) und nur für Modelle außer Haus, nur wenn eingeschaltet", async () => {
    const t = setup((s) => s);
    await t.use("openai/away");
    const run = async () => {
      const engine = await t.config.engine(t.config.activeModel()!, { fetch: t.fetch });
      let text = "";
      for await (const e of runTurn(engine, { prompt: TEXT }, signal())) if (e.type === "text") text = (e as { text: string }).text;
      return text;
    };
    expect(await run()).toBe(TEXT);
    expect(t.sent.at(-1)).not.toContain("Anna Schmidt");
    t.config.setModel("ollama/here");
    await run();
    expect(t.sent.at(-1)).toContain("Anna Schmidt");
    t.config.setModel("openai/away");
    brainSettings().update((s) => ({ ...s, redact: { ...s.redact, enabled: false } }));
    await run();
    expect(t.sent.at(-1)).toContain("Anna Schmidt");
  });

  it("sind die Namen nicht zu laden, geht nichts raus; einmal geladene gelten weiter", async () => {
    const t = setup((s) => s);
    await t.use("openai/away");
    let ok = false;
    maskPeople(async () => { if (!ok) throw new Error("worker"); return ["Anna Schmidt"]; });
    await expect(t.controller.write("", TEXT, signal())).rejects.toThrow("names it should hide");
    expect(t.sent).toEqual([]);
    ok = true;
    await t.controller.write("", TEXT, signal());
    ok = false;
    await t.controller.write("", TEXT, signal());
    expect(t.sent).toHaveLength(2);
    expect(t.sent.join()).not.toContain("Anna Schmidt");
  });

  it("wechselt das Modell, während die Nachricht vorbereitet wird, antwortet das geprüfte", async () => {
    const t = setup(() => "Hello");
    await t.use("ollama/here");
    const events: unknown[] = [];
    const backend = {
      chatList: async () => [], chatCreate: async () => ({ id: "c", title: "" }), chatLoad: async () => ({ info: { id: "c", title: "Named" }, events: [] }),
      chatSave: async (_id: string, _base: number, e: unknown[]) => { events.splice(0, events.length, ...e); return { events: e.length }; },
      chatDelete: async () => undefined, chatToolSpecs: async () => ({ specs: [], write: [] }), chatTool: async () => ({ text: "", isError: false }),
    } as unknown as ChatBackend;
    const c = new ChatController({ backend, config: t.config, fetch: t.fetch });
    const reached: string[] = [];
    c.hooks = { prepare: async (_text, ctx) => { reached.push(ctx.reach); t.config.setModel("openai/away"); return {}; } };
    c.send(TEXT);
    await vi.waitFor(() => expect(c.getState().running).toBe(false));
    expect(reached).toEqual(["local"]);
    expect(t.sent.map((x) => (JSON.parse(x) as { model: string }).model)).toEqual(["here"]);
  });

  it("Texte aus dem Chat (Zusammenfassen, Recherche) schwärzt genau eine Zuordnung, auch in der Anweisung", async () => {
    const t = setup((s) => "Written: " + s);
    await t.use("openai/away");
    t.controller.hooks = { mask: async () => new Redactor({ names: ["Anna Schmidt", "Jonas Weber"] }) };
    const write = await t.controller.maskedWrite({ redacted: true });
    expect(await write("About Jonas Weber", TEXT, signal())).toBe("Written: " + TEXT);
    for (const s of SECRETS) expect(t.sent.join()).not.toContain(s);
    expect(new Set(t.sent.join().match(/PERSON_\d+/g))).toEqual(new Set(["PERSON_1", "PERSON_2"]));
  });
});
