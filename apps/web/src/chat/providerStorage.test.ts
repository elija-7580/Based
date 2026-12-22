// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { afterEach, beforeAll, expect, it, vi } from "vitest";

// Die beiden Module ziehen den halben Chat nach. Das erste Laden dauert auf einer vollen Maschine länger als ein
// Testfall dauern darf und sagt nichts über das Geprüfte: hier einmal vorab, die Fälle laden danach aus dem Cache.
beforeAll(async () => {
  await import("../shell/ai.js");
  await import("./aiConfig.js");
  vi.resetModules();
}, 60_000);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

for (const previous of [true, false, { providers: { ollama: { models: ["local"] } } }]) {
  it("preserves opt-in and models independently across restarts from " + JSON.stringify(previous), async () => {
    const data = new Map([["based.ai", JSON.stringify(previous)]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    const { aiSetting } = await import("../shell/ai.js");
    const { AiConfig } = await import("./aiConfig.js");
    expect(aiSetting.get()).toBe(previous === true);
    const config = new AiConfig();
    config.setPermission("askEdits");
    vi.resetModules();
    const afterRestart = (await import("../shell/ai.js")).aiSetting;
    expect(afterRestart.get()).toBe(previous === true);
    afterRestart.set(previous !== true);
    const settings = new AiConfig().getState().settings;
    expect(settings.permission).toBe("askEdits");
    if (typeof previous === "object") expect(settings.providers.ollama.models).toEqual(["local"]);
    vi.resetModules();
    expect((await import("../shell/ai.js")).aiSetting.get()).toBe(previous !== true);
    expect(data.get("based.ai")).toBe(JSON.stringify(previous));
    // Der erste Durchlauf lädt aiConfig.js und alles dahinter kalt (in der CI 2–8 s); die Prüfung selbst ist kurz.
  }, 30_000);
}
