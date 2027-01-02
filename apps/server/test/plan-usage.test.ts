// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abo-Verbrauch (Vorbild Orca): Anmeldedateien der CLIs lesen, Anbieter fragen (hier Attrappen), Prozente und Zeiten
// liefern; nie ein Token nach außen.
import { afterEach, describe, expect, it } from "vitest";
import { claudeWindows, codexWindows, planUsage, resetMs } from "../src/plan-usage.js";
import { get, startApp } from "./helpers.js";

const NOW = Date.UTC(2026, 11, 12, 9, 0);
const files = (map: Record<string, string>) => async (p: string) => { const v = map[p]; if (v === undefined) throw new Error("ENOENT"); return v; };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close(); });

describe("Abo-Verbrauch", () => {
  it("Zeiten in Sekunden, Millisekunden oder ISO", () => {
    expect(resetMs(1_765_530_000)).toBe(1_765_530_000_000);
    expect(resetMs(1_765_530_000_000)).toBe(1_765_530_000_000);
    expect(resetMs("2026-12-12T14:00:00Z")).toBe(Date.UTC(2026, 11, 12, 14));
    expect(resetMs("")).toBeUndefined();
  });

  it("Claude: 5 Stunden, Woche und Woche je Modell", () => {
    const w = claudeWindows({
      five_hour: { utilization: 84, resets_at: "2026-12-12T14:00:00Z" },
      seven_day: { utilization: 31.5, resets_at: "2026-12-15T08:00:00Z" },
      limits: [{ kind: "weekly_scoped", percent: 12, resets_at: 1_765_800_000, scope: { model: { display_name: "Fable" } } }],
    });
    expect(w.map((x) => [x.label, x.usedPercent])).toEqual([["5 hours", 84], ["Week", 31.5], ["Week (Fable)", 12]]);
    expect(w[0]!.resetsAt).toBe(Date.UTC(2026, 11, 12, 14));
  });

  it("ChatGPT: kürzeres Fenster zuerst, Werte begrenzt", () => {
    const w = codexWindows({ rate_limit: { primary_window: { used_percent: 120, limit_window_seconds: 604800, reset_at: 1_765_800_000 }, secondary_window: { used_percent: 40, limit_window_seconds: 18000, reset_at: 1_765_550_000 } } });
    expect(w.map((x) => [x.label, x.usedPercent])).toEqual([["5 hours", 40], ["Week", 100]]);
  });

  it("liest die Anmeldungen, fragt beide Anbieter mit ihrem Token und hält das Ergebnis", async () => {
    const asked: { url: string; auth: string | null; account: string | null }[] = [];
    let t = NOW;
    const usage = planUsage({
      home: "/h", codexHome: "/h/.codex", now: () => t,
      readText: files({
        "/h/.claude/.credentials.json": JSON.stringify({ claudeAiOauth: { accessToken: "claude-token", expiresAt: NOW + 3_600_000, subscriptionType: "max" } }),
        "/h/.codex/auth.json": JSON.stringify({ tokens: { access_token: "codex-token", account_id: "acc-1" } }),
      }),
      fetch: (async (url: string, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        asked.push({ url, auth: h.get("authorization"), account: h.get("chatgpt-account-id") });
        return url.includes("anthropic")
          ? json({ five_hour: { utilization: 84, resets_at: "2026-12-12T14:00:00Z" }, seven_day: { utilization: 20 } })
          : json({ plan_type: "plus", rate_limit: { primary_window: { used_percent: 10, limit_window_seconds: 18000 } } });
      }) as typeof fetch,
    });
    const list = await usage();
    expect(list.map((p) => [p.id, p.state, p.plan])).toEqual([["claude", "ok", "max"], ["chatgpt", "ok", "plus"]]);
    expect(list[0]!.windows[0]).toEqual({ label: "5 hours", usedPercent: 84, resetsAt: Date.UTC(2026, 11, 12, 14) });
    expect(asked).toEqual([
      { url: "https://api.anthropic.com/api/oauth/usage", auth: "Bearer claude-token", account: null },
      { url: "https://chatgpt.com/backend-api/wham/usage", auth: "Bearer codex-token", account: "acc-1" },
    ]);
    expect(JSON.stringify(list)).not.toContain("token");
    t += 60_000;
    await usage();
    expect(asked).toHaveLength(2);
    t += 120_000;
    await usage();
    expect(asked).toHaveLength(4);
  });

  it("ohne Anmeldung, abgelaufen, abgewiesen, Anbieter stumm", async () => {
    const none = await planUsage({ home: "/h", codexHome: "/h/.codex", readText: files({}), fetch: (async () => json({})) as typeof fetch })();
    expect(none.map((p) => p.state)).toEqual(["signedOut", "signedOut"]);
    expect(none[0]!.note).toContain("Sign in with “claude”");

    const expired = await planUsage({
      home: "/h", codexHome: "/h/.codex", now: () => NOW,
      readText: files({
        "/h/.claude/.credentials.json": JSON.stringify({ claudeAiOauth: { accessToken: "x", expiresAt: NOW - 1 } }),
        "/h/.codex/auth.json": JSON.stringify({ tokens: { access_token: "y" } }),
      }),
      fetch: (async () => json({}, 401)) as typeof fetch,
    })();
    expect(expired.map((p) => p.state)).toEqual(["expired", "expired"]);

    const down = await planUsage({
      home: "/h", codexHome: "/h/.codex", now: () => NOW,
      readText: files({ "/h/.claude/.credentials.json": JSON.stringify({ claudeAiOauth: { accessToken: "x" } }), "/h/.codex/auth.json": JSON.stringify({ tokens: { access_token: "y" } }) }),
      fetch: (async (url: string) => { if (url.includes("anthropic")) return json({}, 429); throw new Error("offline"); }) as typeof fetch,
    })();
    expect(down.map((p) => [p.state, p.note])).toEqual([["error", "Claude asks to wait before reading usage again."], ["error", "ChatGPT did not answer."]]);
  });

  it("GET /agents/v1/usage gibt die Liste aus", async () => {
    const app = await startApp({ planUsage: async () => [{ id: "claude", name: "Claude plan", state: "ok", windows: [{ label: "5 hours", usedPercent: 50 }] }] });
    apps.push(app);
    const r = await get(`${app.url}/agents/v1/usage`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ usage: [{ id: "claude", name: "Claude plan", state: "ok", windows: [{ label: "5 hours", usedPercent: 50 }] }] });
    const empty = await startApp();
    apps.push(empty);
    expect((await get(`${empty.url}/agents/v1/usage`)).body).toEqual({ usage: [] });
  });
});
