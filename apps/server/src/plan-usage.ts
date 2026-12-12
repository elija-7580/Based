// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abo-Verbrauch der Anbieter, deren CLI auf diesem Server angemeldet ist (12.12.2026, Vorbild Orca „Usage tracking“,
// stablyai/orca, MIT): wie viel vom 5-Stunden- und vom Wochen-Kontingent schon verbraucht ist und wann es zurückgesetzt
// wird. Gelesen werden dieselben Stellen wie bei Orca: Claude über `api.anthropic.com/api/oauth/usage` mit dem Token der
// Claude-Code-Anmeldung (`~/.claude/.credentials.json`), ChatGPT über `chatgpt.com/backend-api/wham/usage` mit dem
// Token der Codex-Anmeldung (`~/.codex/auth.json`). Nur lesen: abgelaufene Tokens werden nicht erneuert (das macht die
// CLI selbst beim nächsten Lauf), und weder Token noch Antwort verlassen den Server – nur Prozente und Zeiten.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type PlanID = "claude" | "chatgpt";

export interface UsageWindow {
  /** „5 hours“, „Week“ oder „Week (Fable)“. */
  label: string;
  /** 0–100. */
  usedPercent: number;
  /** Zeitpunkt der Rücksetzung (ms seit 1970); fehlt, wenn der Anbieter keinen nennt. */
  resetsAt?: number | undefined;
}

export interface PlanUsage {
  id: PlanID;
  name: string;
  /** ok: Werte da · signedOut: keine Anmeldung · expired: Anmeldung abgelaufen · error: Anbieter antwortet nicht. */
  state: "ok" | "signedOut" | "expired" | "error";
  windows: UsageWindow[];
  /** Kurzer Satz für die Oberfläche, wenn es keine Werte gibt. */
  note?: string | undefined;
  /** Abo-Stufe, wenn der Anbieter sie nennt („plus“, „pro“). */
  plan?: string | undefined;
}

export interface PlanUsageOptions {
  /** Heimatordner der CLIs (im Image /data/home). */
  home: string;
  /** CODEX_HOME, sonst `<home>/.codex`. */
  codexHome?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
  readText?: (path: string) => Promise<string>;
}

const TIMEOUT_MS = 10_000;
const pct = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : undefined);

/** Sekunden oder Millisekunden seit 1970, oder ISO-Zeit → ms (wie Orca: unter 1e10 sind es Sekunden). */
export function resetMs(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v > 1e10 ? v : v * 1000;
  if (typeof v !== "string" || !v.trim()) return undefined;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 1e10 ? n : n * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
}

type ClaudeWindow = { utilization?: number | undefined; used_percentage?: number | undefined; resets_at?: string | number | undefined } | null | undefined;

/** Antwort von `/api/oauth/usage` → Fenster (5 Stunden, Woche, Woche je Modell). */
export function claudeWindows(data: Record<string, unknown>): UsageWindow[] {
  const out: UsageWindow[] = [];
  const add = (label: string, w: ClaudeWindow) => {
    const used = pct(w?.utilization) ?? pct(w?.used_percentage);
    if (used !== undefined) out.push({ label, usedPercent: used, resetsAt: resetMs(w?.resets_at) });
  };
  add("5 hours", data.five_hour as ClaudeWindow);
  add("Week", data.seven_day as ClaudeWindow);
  const limits = Array.isArray(data.limits) ? data.limits as { kind?: string; percent?: number; resets_at?: string | number; scope?: { model?: { display_name?: string } | null } | null }[] : [];
  for (const l of limits) {
    const model = l?.scope?.model?.display_name?.trim();
    if (l?.kind === "weekly_scoped" && model) add(`Week (${model})`, { used_percentage: l.percent, resets_at: l.resets_at });
  }
  if (!limits.some((l) => l?.kind === "weekly_scoped")) {
    for (const [key, model] of [["seven_day_opus", "Opus"], ["seven_day_fable", "Fable"], ["seven_day_sonnet", "Sonnet"]] as const) add(`Week (${model})`, data[key] as ClaudeWindow);
  }
  return out;
}

type CodexWindow = { used_percent?: number; limit_window_seconds?: number; reset_at?: number } | null | undefined;

/** Antwort von `/backend-api/wham/usage` → Fenster; das kürzere ist das 5-Stunden-, das längere das Wochenfenster. */
export function codexWindows(data: Record<string, unknown>): UsageWindow[] {
  const rl = (data.rate_limit ?? {}) as { primary_window?: CodexWindow; secondary_window?: CodexWindow };
  const list = [rl.primary_window, rl.secondary_window].filter((w): w is NonNullable<CodexWindow> => !!w && pct(w.used_percent) !== undefined);
  list.sort((a, b) => (a.limit_window_seconds ?? 0) - (b.limit_window_seconds ?? 0));
  return list.map((w) => {
    const secs = w.limit_window_seconds ?? 0;
    const label = secs > 0 && secs <= 24 * 3600 ? (secs % 3600 === 0 ? `${secs / 3600} hours` : "Session") : "Week";
    return { label, usedPercent: pct(w.used_percent)!, resetsAt: resetMs(w.reset_at) };
  });
}

async function readJSON(read: (p: string) => Promise<string>, path: string): Promise<Record<string, unknown> | undefined> {
  try { return JSON.parse((await read(path)).replace(/^\uFEFF/, "")) as Record<string, unknown>; } catch { return undefined; }
}

async function get(f: typeof fetch, url: string, headers: Record<string, string>): Promise<{ status: number; body?: Record<string, unknown> }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await f(url, { headers, signal: ctl.signal });
    if (!r.ok) { await r.body?.cancel().catch(() => undefined); return { status: r.status }; }
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  } catch {
    return { status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function claude(o: Required<Pick<PlanUsageOptions, "home">> & { f: typeof fetch; now: number; read: (p: string) => Promise<string> }): Promise<PlanUsage> {
  const base = { id: "claude" as const, name: "Claude plan", windows: [] };
  const creds = await readJSON(o.read, join(process.env.CLAUDE_CONFIG_DIR ?? join(o.home, ".claude"), ".credentials.json"));
  const oauth = creds?.claudeAiOauth as { accessToken?: string; expiresAt?: number; subscriptionType?: string } | undefined;
  if (!oauth?.accessToken) return { ...base, state: "signedOut", note: "Sign in with `claude` on your server to see how much of your plan is used." };
  const plan = typeof oauth.subscriptionType === "string" ? oauth.subscriptionType : undefined;
  if (typeof oauth.expiresAt === "number" && oauth.expiresAt <= o.now) return { ...base, plan, state: "expired", note: "The sign-in renews with the next agent run on Claude." };
  const r = await get(o.f, "https://api.anthropic.com/api/oauth/usage", { Authorization: `Bearer ${oauth.accessToken}`, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "based-server" });
  if (r.status === 401) return { ...base, plan, state: "expired", note: "The sign-in renews with the next agent run on Claude." };
  if (!r.body) return { ...base, plan, state: "error", note: r.status === 429 ? "Claude asks to wait before reading usage again." : "Claude did not answer." };
  return { ...base, plan, state: "ok", windows: claudeWindows(r.body) };
}

async function chatgpt(o: { home: string; codexHome?: string | undefined; f: typeof fetch; read: (p: string) => Promise<string> }): Promise<PlanUsage> {
  const base = { id: "chatgpt" as const, name: "ChatGPT plan", windows: [] };
  const auth = await readJSON(o.read, join(o.codexHome ?? process.env.CODEX_HOME ?? join(o.home, ".codex"), "auth.json"));
  const tokens = auth?.tokens as { access_token?: string; account_id?: string } | undefined;
  if (!tokens?.access_token) return { ...base, state: "signedOut", note: "Sign in with `codex login` on your server to see how much of your plan is used." };
  const headers: Record<string, string> = { Authorization: `Bearer ${tokens.access_token}`, "User-Agent": "based-server", originator: "based" };
  if (tokens.account_id) headers["ChatGPT-Account-Id"] = tokens.account_id;
  const r = await get(o.f, "https://chatgpt.com/backend-api/wham/usage", headers);
  if (r.status === 401) return { ...base, state: "expired", note: "The sign-in renews with the next agent run on ChatGPT." };
  if (!r.body) return { ...base, state: "error", note: r.status === 429 ? "ChatGPT asks to wait before reading usage again." : "ChatGPT did not answer." };
  const plan = typeof r.body.plan_type === "string" ? r.body.plan_type : undefined;
  return { ...base, plan, state: "ok", windows: codexWindows(r.body) };
}

/** Verbrauch beider Abos; hält das Ergebnis 2 Minuten (die Anbieter begrenzen, wie oft man fragen darf). */
export function planUsage(o: PlanUsageOptions): () => Promise<PlanUsage[]> {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const read = o.readText ?? ((p: string) => readFile(p, "utf8"));
  let cache: { at: number; value: Promise<PlanUsage[]> } | undefined;
  return () => {
    const t = now();
    if (cache && t - cache.at < 120_000) return cache.value;
    const value = Promise.all([claude({ home: o.home, f, now: t, read }), chatgpt({ home: o.home, codexHome: o.codexHome, f, read })]);
    cache = { at: t, value };
    return value;
  };
}
