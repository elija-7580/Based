import { describe, expect, it, vi } from "vitest";
import { AiConfig } from "../chat/aiConfig.js";
import { aiOn, aiSetting, readStored } from "./ai.js";
import { memoryKV, SecretStore } from "./secrets.js";

describe("AI-Schalter: Regel", () => {
  it("Standard aus; gespeicherte Wahl gilt", () => {
    expect(aiOn(true, undefined, false)).toBe(false);
    expect(aiOn(true, true, false)).toBe(true);
    expect(aiOn(true, false, true)).toBe(false);
    expect(aiOn(true, "ja", false)).toBe(false);
  });
  it("Beta-Build (ohne Option): immer aus, auch mit gespeicherter Wahl oder Standard an", () => {
    expect(aiOn(false, true, true)).toBe(false);
  });
});

describe("AI-Schalter: Ablage", () => {
  const memory = (init: Record<string, string> = {}) => {
    const m = new Map(Object.entries(init));
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it("zieht den alten Schalter um; danach überschreibt ihn die Modellwahl nicht mehr", () => {
    const s = memory({ "based.ai": "true" });
    expect(readStored(s)).toBe(true);
    s.setItem("based.ai", JSON.stringify({ v: 1, model: "compatible/m" }));
    expect(readStored(s)).toBe(true);
  });

  it("hält gespeicherte Modelle nicht für den Schalter", () => {
    expect(readStored(memory({ "based.ai": JSON.stringify({ v: 1 }) }))).toBeUndefined();
  });

  it("Schalter und Modelle teilen sich keinen Schlüssel", () => {
    const s = memory();
    vi.stubGlobal("localStorage", s);
    try {
      const config = new AiConfig({ storage: s, secrets: () => new SecretStore(memoryKV()) });
      config.setPermission("free");
      const saved = s.m.get("based.ai.models");
      expect(saved).toContain("free");
      aiSetting.set(true);
      expect(s.m.get("based.ai.models")).toBe(saved);
      expect(readStored(s)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
