// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Claude-Abo als Anbieter: Chat und Agenten laufen über die offizielle Claude-Code-CLI und deren Login (`claude`,
// dann `/login`), genau wie ChatGPT über Codex (BSD-257). Based registriert keinen OAuth-Client, liest keine Token
// und speichert keine Zugangsdaten: der Server meldet nur, ob eine Anmeldung da ist; die Turns laufen als
// ACP-Sitzung mit dem Claude-Code-Adapter auf dem Rechner, auf dem Claude Code angemeldet ist (based-server bzw.
// Desktop-Sidecar).
import type { CodexChatBackend, PlanAgent } from "./chatgpt.js";

/** Antwort von `GET /coding/claude`. */
export interface ClaudePlanStatus {
  /** Claude Code ist installiert, angemeldet, und es gibt einen Ordner für Chat-Sitzungen. */
  ready: boolean;
  installed: boolean;
  version: string | undefined;
  loggedIn: boolean;
  /** Ein Satz für die Oberfläche. */
  summary: string;
  /** Befehl fürs Terminal, der das Problem behebt. */
  fix: string | undefined;
  /** Agent-ID der Sitzung („claude“). */
  agent: string;
  /** Arbeitsordner für Chat-Sitzungen (erster `--coding-root`). */
  cwd: string | undefined;
  /** `terminal`: Based bietet hier keine eigene Anmeldung an, der Nutzer meldet Claude Code selbst an (`fix`). Fehlt bei älteren Servern. */
  signIn?: "terminal";
  /** Claude Code's own account report names a claude.ai plan. Absent: no proof. `loggedIn` only says that a login exists. */
  subscription?: true;
}

/** Modellnamen des Anbieters „Claude plan“: Claude Code wählt das Modell des Abos selbst. */
export const CLAUDE_PLAN_MODELS: readonly string[] = ["auto"];

/** Zustand aus den Funden (rein; der Server liefert Pfad, Version, Login). */
export function claudePlanStatus(input: { agentEnabled: boolean; path: string | undefined; version: string | undefined; loggedIn: boolean; npx: boolean; cwd: string | undefined; install: string }): ClaudePlanStatus {
  const base = { installed: input.path !== undefined, version: input.version, loggedIn: input.loggedIn, agent: "claude", cwd: input.cwd };
  if (!input.agentEnabled) return { ...base, ready: false, summary: "The Claude Code agent is turned off on this server.", fix: undefined };
  if (!input.path) return { ...base, ready: false, summary: "Claude Code is not installed there. Install it, then run `claude` once and log in with your Claude account.", fix: input.install };
  if (!input.loggedIn) return { ...base, ready: false, summary: "Claude Code is installed but no login was found. Run `claude` once in a terminal and log in with your Claude account.", fix: "claude" };
  if (!input.npx) return { ...base, ready: false, summary: "Node.js (npx) is needed to start Claude Code for Based.", fix: undefined };
  if (!input.cwd) return { ...base, ready: false, summary: "Claude Code is logged in, but the server has no folder for agents. Start based-server with --coding-root <folder>.", fix: undefined };
  // `claude --version` sagt „2.1.0 (Claude Code)“: Der Name steht schon da.
  const version = input.version?.replace(/\s*\(Claude Code\)$/i, "");
  return { ...base, ready: true, summary: `Logged in through Claude Code${version ? ` (${version})` : ""}.`, fix: undefined };
}

/** Der Claude-Agent für `CodexChatEngine` (`plan`). Sein Name sagt nichts über die Abrechnung, das belegt erst der Status. */
export function claudePlanAgent(backend: CodexChatBackend & { claude(): Promise<ClaudePlanStatus> }): PlanAgent {
  return { name: "Claude Code", label: "Claude Code", status: () => backend.claude() };
}
