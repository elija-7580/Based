// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { ServerProvider } from "../connections/serverAgents.js";
import type { AiConfig, ModelChoice } from "./aiConfig.js";
import { modelPreview, modelText, providerGroup, shortTitle, type ModelRow } from "./modelChoices.js";

const config = { isLocal: (c: ModelChoice) => c.kind === "ollama", planModels: () => undefined, providers: () => [] } as unknown as AiConfig;
const row = (kind: string, model: string): ModelRow => ({ id: model, label: "Auto", group: "", detail: "", keywords: "", api: false,
  choice: { kind, model, ref: `${kind}/${model}`, source: "device" } as unknown as ModelChoice });

const pick = (kind: string, model: string, extra: Partial<ModelChoice> = {}) => ({ ...row(kind, model).choice!, source: undefined, ...extra }) as ModelChoice;
/** Gerät mit dieser Aussage über die eigene Adresse; `rows` ist, was der verbundene Server über seine Anbieter meldet. */
const at = (local: boolean, rows: Partial<ServerProvider>[] = []) =>
  ({ isLocal: () => local, planModel: () => undefined, planModels: () => undefined, providers: () => rows }) as unknown as AiConfig;

describe("Beschriftung am Modellknopf auf Home", () => {
  it("nennt nur den Namen, mit Agenten-Details auch die Denkstufe", () => {
    expect(shortTitle(config, row("chatgpt", "auto"))).toBe("ChatGPT");
    expect(shortTitle(config, row("chatgpt", "auto"), true)).toBe("ChatGPT · Standard");
    expect(shortTitle(config, row("claude", "auto"), true)).toBe("Claude");
    expect(shortTitle(config, row("ollama", "llama3"))).toBe("llama3");
  });
  it("nennt ein beim Namen gewähltes Abo-Modell, die Denkstufe hat dann ihre eigene Pille", () => {
    const plan = { isLocal: () => false, providers: () => [], planModel: () => undefined, planModels: () => ({ models: [{ id: "gpt-a", name: "GPT A" }] }) } as unknown as AiConfig;
    expect(shortTitle(plan, row("chatgpt", "gpt-a"))).toBe("GPT A");
    expect(shortTitle(plan, row("chatgpt", "auto"))).toBe("ChatGPT");
    expect(shortTitle(plan, row("chatgpt", "auto"), true)).toBe("ChatGPT");
  });
  it("sagt weiter dazu, wenn jeder Aufruf kostet", () => {
    expect(shortTitle(config, row("openai", "gpt-5"))).toBe("gpt-5 · OpenAI API");
  });
  it("nennt einen eigenen Modellserver nur dann lokal, wenn seine Adresse oder der Based-Server das belegt", () => {
    const detail = (local: boolean, kind: string, extra: Partial<ModelChoice> = {}, rows: Partial<ServerProvider>[] = []) =>
      modelText(at(local, rows), pick(kind, "gpt-4.1", extra));
    // Auch unter einer lokalen Adresse kann ein Proxy zu einem bezahlten Dienst stehen.
    expect(detail(true, "compatible")).toMatchObject({ detail: "Local · Billing unknown", api: false });
    expect(detail(false, "compatible")).toMatchObject({ detail: "Remote · May charge", api: true });
    expect(detail(true, "ollama")).toMatchObject({ detail: "Local", api: false });
    expect(detail(false, "ollama")).toMatchObject({ detail: "Remote · May charge", api: true });
    expect(detail(false, "ollama", { source: "server" }, [{ id: "ollama", local: true }])).toMatchObject({ detail: "Local · Server", api: false });
    // Ohne diese Angabe kann das Ollama des Servers überall laufen; der Name allein macht es nicht kostenlos.
    for (const rows of [[], [{ id: "ollama" }], [{ id: "ollama", local: false }], [{ id: "openai", local: true }]])
      expect(detail(false, "ollama", { source: "server" }, rows)).toMatchObject({ detail: "Ollama API", api: true });
    expect(detail(false, "compatible", { source: "server" })).toMatchObject({ detail: "compatible API", api: true });
    // Hinter einer lokalen Adresse eines bezahlten Anbieters steht ein Proxy, kein eigenes Modell.
    expect(detail(true, "openai")).toMatchObject({ detail: "OpenAI API", api: true });
  });
  it("nennt ein Modell aus der Cloud von Ollama auch an einer lokalen Adresse nicht kostenlos", () => {
    for (const model of ["llama-synthetic:cloud", "llama-synthetic:120b-cloud"]) {
      const choice = pick("ollama", model);
      expect(modelText(at(true), choice)).toMatchObject({ detail: "Remote · May charge", api: true });
      expect(modelPreview(at(true), choice)).toMatch(/API price unknown$/);
    }
  });
  it("nennt ein Abo nur, wenn es belegt ist", () => {
    const claude = (rows: Partial<ServerProvider>[], extra: Partial<ModelChoice> = {}) => {
      const choice = pick("claude", "auto", extra);
      return [modelText(at(false, rows), choice).detail, modelPreview(at(false, rows), choice).split(" · ").at(-1)];
    };
    expect(claude([{ id: "claude", ready: true, subscription: true }])).toEqual(["Subscription", "Subscription"]);
    // Angemeldet reicht nicht: Claude Code läuft auch mit einem Konto, das nach Verbrauch abrechnet.
    for (const rows of [[], [{ id: "claude", ready: true }], [{ id: "claude", ready: true, subscription: false }], [{ id: "chatgpt", ready: true, subscription: true }]])
      expect(claude(rows)).toEqual(["Billing unknown", "Billing unknown"]);
    // Ein benanntes Konto und ChatGPT starten nur mit geprüfter Abo-Anmeldung.
    expect(claude([], { account: "work" })).toEqual(["Subscription", "Subscription"]);
    expect(modelText(at(false), pick("chatgpt", "auto")).detail).toBe("Subscription");
    // Leitet der Server die Sitzungen um, verneint er das Abo des Standardkontos; ein benanntes Konto erbt das nicht.
    const redirected: Partial<ServerProvider>[] = [{ id: "chatgpt", ready: true, subscription: false }];
    expect(modelText(at(false, redirected), pick("chatgpt", "auto")).detail).toBe("Billing unknown");
    expect(modelText(at(false, redirected), pick("chatgpt", "auto", { account: "work" })).detail).toBe("Subscription");
    expect([providerGroup("claude", true), providerGroup("claude", false)]).toEqual(["Claude subscription", "Claude"]);
  });
  it("behauptet für andere Agentenprogramme kein Abo", () => {
    expect(modelText(at(false), pick("acp", "synthetic"))).toMatchObject({ detail: "Billing unknown", api: false });
    expect(modelPreview(at(false), pick("acp", "synthetic"))).toMatch(/Billing unknown$/);
    const program = { name: "Synthetic Agent", location: "Your server" } as ModelChoice["program"];
    expect(modelText(at(false), pick("acp", "synthetic", { program }))).toMatchObject({ name: "Synthetic Agent", detail: "Your server", api: false });
  });
  it("nimmt ohne eigenes Modell die feste Beschriftung", () => {
    const { choice: _, ...auto } = row("x", "");
    expect(shortTitle(config, auto)).toBe("Auto");
  });
});
