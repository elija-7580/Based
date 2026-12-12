// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { planUsageStore, usageWarnings, warningText, type PlanUsage } from "./planUsage.js";

const NOW = new Date(2026, 11, 12, 9, 0).getTime();
const claude: PlanUsage = { id: "claude", name: "Claude plan", state: "ok", windows: [{ label: "5 hours", usedPercent: 84.4, resetsAt: new Date(2026, 11, 12, 14, 0).getTime() }, { label: "Week", usedPercent: 31 }] };
const chatgpt: PlanUsage = { id: "chatgpt", name: "ChatGPT plan", state: "ok", windows: [{ label: "Week", usedPercent: 92 }] };

describe("Abo-Verbrauch", () => {
  it("warnt ab 80 %, je Abo das vollste Fenster, das vollste Abo zuerst", () => {
    expect(usageWarnings([claude, chatgpt]).map((w) => [w.id, w.window.label])).toEqual([["chatgpt", "Week"], ["claude", "5 hours"]]);
    expect(usageWarnings([{ ...claude, windows: [{ label: "5 hours", usedPercent: 79.9 }] }])).toEqual([]);
    expect(usageWarnings([{ ...claude, state: "expired" }])).toEqual([]);
  });

  it("Satz mit Rücksetzung", () => {
    const [w] = usageWarnings([claude]);
    expect(warningText(w!, NOW)).toMatch(/^Claude plan: 84 % of the 5-hour limit used · resets 14:00$/);
    expect(warningText(usageWarnings([chatgpt])[0]!, NOW)).toBe("ChatGPT plan: 92 % of the weekly limit used");
  });

  it("fragt den Server mit Token, ohne Server leer", async () => {
    const asked: string[] = [];
    let server: { url: string; token: string } | undefined = { url: "https://srv/", token: "t" };
    const s = planUsageStore({ server: () => server, fetch: (async (url: string, init?: RequestInit) => { asked.push(`${url} ${new Headers(init?.headers).get("authorization")}`); return new Response(JSON.stringify({ usage: [claude] })); }) as typeof fetch });
    await s.refresh();
    expect(asked).toEqual(["https://srv/agents/v1/usage Bearer t"]);
    expect(s.get()).toEqual([claude]);
    server = undefined;
    await s.refresh();
    expect(s.get()).toEqual([]);
  });
});
