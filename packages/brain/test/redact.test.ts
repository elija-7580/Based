import { describe, expect, it, vi } from "vitest";
import {
  detectSensitive, ibanValid, luhnValid, placeholdersIn, redactionPlan, redactMessages, RedactingEngine, RedactingProvider, Redactor, ModelEngine, ScriptedEngine,
  type RedactKind,
} from "../src/index.js";
import { collect, ScriptedProvider } from "./helpers.js";

// Synthetische Testsätze (keine echten Daten): erwartete Arten in Reihenfolge.
const GOLDEN: { text: string; kinds: RedactKind[]; keep?: string[] }[] = [
  { text: "Schreib an anna.schmidt@example.org wegen des Termins.", kinds: ["EMAIL"] },
  { text: "Ruf mich an unter +49 30 1234567 oder 0151-23456789.", kinds: ["PHONE", "PHONE"] },
  { text: "Meine IBAN ist DE89 3704 0044 0532 0130 00, bitte überweisen.", kinds: ["IBAN"] },
  { text: "Card 4111 1111 1111 1111 expires soon; 4111 1111 1111 1112 is a typo.", kinds: ["CARD"], keep: ["4111 1111 1111 1112"] },
  { text: "Lieferadresse: Berliner Straße 12a, 10115 Berlin.", kinds: ["ADDRESS"] },
  { text: "Ship it to 221 Baker Street, London.", kinds: ["ADDRESS"] },
  { text: "Hauptstraße 5 ist das Büro.", kinds: ["ADDRESS"] },
  { text: "My key is sk-ant-api03-abcdefghijklmnopqrstuvwx and the GitHub token ghp_abcdefghijklmnopqrstuvwxyz0123.", kinds: ["SECRET", "SECRET"] },
  { text: "password: hunter2hunter2 in the config", kinds: ["SECRET"] },
  { text: "Meeting mit Anna Schmidt und Jonas am Montag.", kinds: ["PERSON", "PERSON"] },
  { text: "Am 10.11.2026 um 14:30 waren es 1234567 Besucher (2026-11-10).", kinds: [], keep: ["10.11.2026", "2026-11-10"] },
  { text: "Version 3.14.159 and order #12345678 are not sensitive.", kinds: [] },
];
const NAMES = ["Anna Schmidt", "Jonas Weber"];

describe("redaction rules (BSD-199, stage 1)", () => {
  it("checksums: Luhn and IBAN mod 97", () => {
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    expect(ibanValid("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(ibanValid("DE89 3704 0044 0532 0130 01")).toBe(false);
    expect(ibanValid("GB82WEST12345698765432")).toBe(true);
  });

  for (const g of GOLDEN) {
    it(`golden: ${g.text.slice(0, 40)}…`, () => {
      const found = detectSensitive(g.text, { names: NAMES });
      expect(found.map((d) => d.kind)).toEqual(g.kinds);
      const r = new Redactor({ names: NAMES });
      const out = r.redact(g.text);
      for (const d of found) expect(out.text).not.toContain(d.value);
      for (const k of g.keep ?? []) expect(out.text).toContain(k);
      // Rücktausch ergibt genau den Ausgangstext.
      expect(r.restore(out.text)).toBe(g.text);
    });
  }

  it("only selected kinds", () => {
    expect(detectSensitive("mail a@b.de, call +49 30 1234567", { kinds: new Set(["PHONE"]) }).map((d) => d.kind)).toEqual(["PHONE"]);
  });
});

describe("Redactor", () => {
  it("same value → same placeholder across texts, numbered per kind", () => {
    const r = new Redactor({ names: NAMES });
    const a = r.redact("Anna Schmidt: anna@example.org").text;
    const b = r.redact("Again anna@example.org and Jonas Weber").text;
    expect(a).toBe("<PERSON_1>: <EMAIL_1>");
    expect(b).toBe("Again <EMAIL_1> and <PERSON_2>");
    expect(r.turnSummary()).toEqual({ count: 3, kinds: { PERSON: 2, EMAIL: 1 } });
    r.beginTurn();
    expect(r.turnSummary().count).toBe(0);
  });

  it("restores placeholders the model wrote without brackets, leaves unknown ones", () => {
    const r = new Redactor();
    r.redact("x@y.de");
    expect(r.restore("Send to EMAIL_1 and <EMAIL_9>.")).toBe("Send to x@y.de and <EMAIL_9>.");
  });

  it("does not redact its own placeholders again", () => {
    const r = new Redactor({ names: ["Persona Name"] });
    const once = r.redact("Persona Name").text;
    expect(r.redact(once).text).toBe(once);
  });

  it("stream restorer holds back a placeholder split over deltas", () => {
    const r = new Redactor({ names: NAMES });
    r.redact("Anna Schmidt");
    const s = r.streamRestorer();
    const parts = ["Hello <PERS", "ON_1>, how", " are you? <", "PERSON_1>"].map((p) => s.push(p));
    expect(parts.join("") + s.flush()).toBe("Hello Anna Schmidt, how are you? Anna Schmidt");
    expect(parts[0]).toBe("Hello ");
  });

  it("JSON (tool arguments) both ways", () => {
    const r = new Redactor({ names: NAMES });
    const red = r.redactJSON({ title: "Call Anna Schmidt", tags: ["anna@example.org"], n: 3 });
    expect(red).toEqual({ title: "Call <PERSON_1>", tags: ["<EMAIL_1>"], n: 3 });
    expect(r.restoreJSON(red)).toEqual({ title: "Call Anna Schmidt", tags: ["anna@example.org"], n: 3 });
  });

  it("a local model can add detections (stage 2 interface)", async () => {
    const model = { id: "fake", detect: async (t: string) => [{ start: t.indexOf("Projekt Nordlicht"), end: t.indexOf("Projekt Nordlicht") + 17, kind: "PERSON" as const }] };
    const r = new Redactor({ model });
    const out = await r.redactAsync("Codename Projekt Nordlicht, mail a@b.de");
    expect(out.text).toBe("Codename <PERSON_1>, mail <EMAIL_1>");
  });
});

describe("redaction in the engine layer", () => {
  it("plan: off when disabled or local, warn for CLI engines", () => {
    expect(redactionPlan(false, "external")).toBe("off");
    expect(redactionPlan(true, "local")).toBe("off");
    expect(redactionPlan(true, "external")).toBe("redact");
    expect(redactionPlan(true, "cli")).toBe("warn");
  });

  it("provider sees only placeholders (prompt, history, tool results); tools run and answers show real values", async () => {
    const r = new Redactor({ names: NAMES });
    const provider = new ScriptedProvider([
      { calls: [{ id: "c1", name: "lookup", arguments: { who: "<PERSON_1>" } }] },
      { text: "Done: <PERSON_1> lives at <ADDRESS_1>." },
    ]);
    const calls: unknown[] = [];
    const tools = {
      specs: [{ name: "lookup", description: "", inputSchema: {} }],
      isWrite: () => false,
      call: async (_n: string, input: unknown) => {
        calls.push(input);
        return { text: "Anna Schmidt, Berliner Straße 12a, 10115 Berlin", isError: false };
      },
    };
    const engine = new ModelEngine({ provider: new RedactingProvider(provider, r), model: "m", tools, policy: { mode: "free" }, today: () => "2026-11-10" });
    const events = await collect(engine.run({ prompt: "Where does Anna Schmidt live?", history: [{ role: "user", content: "Mail: anna@example.org" }, { role: "assistant", content: "ok" }] }, new AbortController().signal));
    const sent = JSON.stringify(provider.seen);
    for (const secret of ["Anna Schmidt", "anna@example.org", "Berliner Straße"]) expect(sent).not.toContain(secret);
    expect(sent).toContain("<PERSON_1>");
    expect(calls).toEqual([{ who: "Anna Schmidt" }]);
    const text = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("");
    expect(text).toBe("Done: Anna Schmidt lives at Berliner Straße 12a, 10115 Berlin.");
    const deltas = events.filter((e) => e.type === "textDelta").map((e) => (e as { text: string }).text).join("");
    expect(deltas).toBe(text);
  });

  it("RedactingEngine wraps engines without a provider interface", async () => {
    const r = new Redactor({ names: NAMES });
    const inner = new ScriptedEngine({ script: (req) => [{ text: `You wrote: ${req.prompt}`, chunk: 5 }] });
    const events = await collect(new RedactingEngine(inner, r).run({ prompt: "Call Jonas Weber at +49 30 1234567" }, new AbortController().signal));
    expect(inner.requests[0]!.prompt).toBe("Call <PERSON_1> at <PHONE_1>");
    expect(events.find((e) => e.type === "text")).toEqual({ type: "text", text: "You wrote: Call Jonas Weber at +49 30 1234567" });
    expect(events.filter((e) => e.type === "textDelta").map((e) => (e as { text: string }).text).join("")).toBe("You wrote: Call Jonas Weber at +49 30 1234567");
  });
});

import { privacyGate } from "../src/redact/wrap.js";
describe("privacyGate (BSD-184)", () => {
  it("kein Treffer oder lokal → senden; Schwärzen an → schwärzen; sonst fragen; Wahl gilt", () => {
    expect(privacyGate({ hits: 0, reach: "external", redactAlways: false })).toBe("send");
    expect(privacyGate({ hits: 2, reach: "local", redactAlways: false })).toBe("send");
    expect(privacyGate({ hits: 2, reach: "external", redactAlways: false })).toBe("ask");
    expect(privacyGate({ hits: 2, reach: "external", redactAlways: true })).toBe("redact");
    expect(privacyGate({ hits: 2, reach: "external", redactAlways: false, decision: "redact" })).toBe("redact");
    expect(privacyGate({ hits: 2, reach: "external", redactAlways: false, decision: "raw" })).toBe("send");
    expect(privacyGate({ hits: 2, reach: "cli", redactAlways: false, decision: "redact" })).toBe("send");
  });
});

describe("placeholders stay inside their request (second review, 24.12.2026)", () => {
  const user = (content: string) => ({ role: "user" as const, content });

  it("a real address around something that looks like a placeholder is still redacted, and comes back whole", () => {
    const r = new Redactor();
    const out = r.redact("Write to eva+PERSON_1@example.org").text;
    expect(out).toBe("Write to <EMAIL_1>");
    expect(r.restore(out)).toBe("Write to eva+PERSON_1@example.org");
  });

  it("a number the person typed themselves is never handed out, wherever in the request it stands", () => {
    const r = new Redactor();
    const out = redactMessages(r, [user("Mail anna@example.org"), user("What does <EMAIL_1> mean?")]);
    expect(out.map((m) => m.content)).toEqual(["Mail <EMAIL_2>", "What does <EMAIL_1> mean?"]);
    expect(out.map((m) => r.restore(m.content))).toEqual(["Mail anna@example.org", "What does <EMAIL_1> mean?"]);
  });

  it("more than 9,999 details of one kind come back, also when streamed", () => {
    const r = new Redactor();
    for (let i = 0; i < 10_000; i++) r.redact(`p${i}@example.org`);
    const p = r.redact("last@example.org").text;
    expect(p).toBe("<EMAIL_10001>");
    const s = r.streamRestorer();
    expect(s.push("To <EMAIL_100") + s.push("01> now") + s.flush()).toBe("To last@example.org now");
    expect(placeholdersIn(p)).toEqual(["EMAIL_10001"]);
  });

  it("JSON keys that are content are redacted too; field names stay, equal keys lose nothing", () => {
    const r = new Redactor({ names: ["Anna Schmidt"] });
    const input = { page_id: "x", values: { "anna@example.org": 1, "Anna Schmidt": 2 } };
    const out = r.redactJSON(input);
    expect(out).toEqual({ page_id: "x", values: { "<EMAIL_1>": 1, "<PERSON_1>": 2 } });
    expect(r.restoreJSON(out)).toEqual(input);
    expect(Object.values(r.restoreJSON({ "<EMAIL_1>": 1, "EMAIL_1": 2 }) as object)).toEqual([1, 2]);
  });

  it("an invented placeholder brings back nothing from another request, and no tool runs with it", async () => {
    const r = new Redactor();
    r.redact("secret@example.org");
    const inner = new ScriptedProvider([{ text: "It is <EMAIL_1>.", calls: [{ id: "1", name: "create_page", arguments: { title: "<EMAIL_1>" } }] }]);
    const p = new RedactingProvider(inner, r);
    const res = await p.stream([user("Hello")], { model: "m", tools: [], maxTokens: 100 });
    expect(JSON.stringify(res.message)).not.toContain("secret@example.org");
    const ran: unknown[] = [];
    const host = p.guard({ specs: [], isWrite: () => true, call: async (_n, input) => { ran.push(input); return { text: "ok", isError: false }; } });
    expect((await host.call("create_page", res.message.toolCalls![0]!.arguments)).isError).toBe(true);
    expect(ran).toEqual([]);
    // Stand er so in einer Nachricht oder Seite, ist er Inhalt.
    await p.stream([user("Explain <PHONE_7>")], { model: "m", tools: [], maxTokens: 100 }).catch(() => undefined);
    expect((await host.call("create_page", { title: "<PHONE_7>" })).isError).toBe(false);
  });

  it("a guarded host still pins the call before the approval, and keeps what that adds", async () => {
    const p = new RedactingProvider(new ScriptedProvider([]), new Redactor());
    const ran: unknown[] = [];
    const host = p.guard({ specs: [], isWrite: () => true, settle: async (_n, input) => ({ ...(input as object), subject: "Re: <PHONE_7>" }), call: async (_n, input) => { ran.push(input); return { text: "ok", isError: false }; } });
    const settled = await host.settle!("mail_send", { text: "Fine" });
    expect((await host.call("mail_send", settled)).isError).toBe(false);
    expect(ran).toEqual([{ text: "Fine", subject: "Re: <PHONE_7>" }]);
    await expect(host.settle!("mail_send", { to: "<EMAIL_3>", text: "Fine" })).rejects.toThrow("Nothing was saved or run");
  });

  it("the next step only searches new text; names, kinds and exceptions apply at once", () => {
    const matchAll = vi.spyOn(String.prototype, "matchAll");
    // Die Mail-Regel läuft genau einmal je durchsuchtem Text.
    const searches = () => matchAll.mock.calls.filter(([re]) => (re as RegExp).source.startsWith("[A-Za-z0-9._%+-]+@")).length;
    try {
      const r = new Redactor({ names: ["Anna Schmidt"] });
      const history = Array.from({ length: 50 }, (_, i) => user(`Note ${i}: Anna Schmidt wrote to a${i}@example.org, Jonas did not.`));
      const first = redactMessages(r, history);
      expect(searches()).toBe(50);
      matchAll.mockClear();
      const second = redactMessages(r, [...history, user("Jonas asks b@example.org")]);
      expect(searches()).toBe(1);
      expect(second.slice(0, 50)).toEqual(first);
      expect(second[50]!.content).toBe("Jonas asks <EMAIL_51>");
      matchAll.mockClear();
      const names = ["Anna Schmidt"];
      r.configure({ names });
      redactMessages(r, history);
      expect(searches(), "gleiche Regeln: nichts neu durchsuchen").toBe(0);
      names.push("Jonas Weber");
      r.configure({ names });
      expect(redactMessages(r, history.slice(0, 1))[0]!.content).toBe("Note 0: <PERSON_1> wrote to <EMAIL_1>, <PERSON_2> did not.");
      r.configure({ names: ["Anna Schmidt", "Jonas Weber"], kinds: new Set(["PERSON"]), except: new Set(["Anna Schmidt"]) });
      expect(redactMessages(r, history.slice(0, 1))[0]!.content).toBe("Note 0: Anna Schmidt wrote to a0@example.org, <PERSON_2> did not.");
    } finally {
      matchAll.mockRestore();
    }
  });

  it("a names list changed in place is searched for anew", () => {
    const names = ["Anna Schmidt"];
    expect(detectSensitive("Anna and Jonas", { names }).map((d) => d.value)).toEqual(["Anna"]);
    names.push("Jonas Weber");
    expect(detectSensitive("Anna and Jonas", { names }).map((d) => d.value)).toEqual(["Anna", "Jonas"]);
  });
});
