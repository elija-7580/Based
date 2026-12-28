// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Andere Programme, die Coding-Agenten führen (Herdr, T3 Code, Orca; 28.12.2026). Based zeigt ihre Agenten in Coding,
// startet dort Aufgaben und führt den Lauf an der Aufgabe nach. Der Agent selbst gehört dem Programm: Freigaben
// beantwortet man dort. Der Anschluss steht im Server (apps/server/src/agent-hosts.ts).
import type { CodingRunSession } from "../agents/codingRuns.js";
import type { CodingWork } from "./sessions.js";

export type HostID = "herdr" | "t3" | "orca";
export const HOST_NAMES: Record<HostID, string> = { herdr: "Herdr", t3: "T3 Code", orca: "Orca" };
export const isHostID = (v: unknown): v is HostID => typeof v === "string" && Object.hasOwn(HOST_NAMES, v);

/** `needs`: wartet auf eine Antwort im Programm. `ready`: steht an seiner Eingabe. `unknown`: das Programm weiß es nicht. */
export type HostAgentState = "working" | "needs" | "ready" | "unknown";

export interface HostAgent {
  id: string;
  /** Anzeigename des Agenten („Claude Code“, „codex“). */
  name: string;
  /** Woran er arbeitet, wenn das Programm es sagt. */
  title?: string;
  state: HostAgentState;
  /** Er hat seit dem Start schon etwas beendet. Ohne das heißt `ready` nur, dass er offen ist. */
  answered?: boolean;
  folder: string;
  /** Aufgabe in Based, für die er gestartet wurde. `tracked`: der Server führt ihren Lauf. */
  work?: CodingWork & { tracked: boolean };
}

/** `agent`: so heißt der Lauf an der Aufgabe, wenn der Name mehr sagt als den Agenten („Claude Code · Opus“). */
export interface HostProgram { id: string; name: string; agent?: string }

export interface HostView {
  id: HostID;
  enabled: boolean;
  /** Warum gerade nichts zu sehen ist, in einem Satz für den Nutzer. */
  problem?: string;
  /** Womit man dort eine Aufgabe beginnen kann. Leer, solange das Programm nicht erreichbar ist. */
  programs: HostProgram[];
  /** Was man von Based aus nicht kann, weil das Programm keinen Weg dafür anbietet. */
  cannot?: "stop"[];
  agents: HostAgent[];
}

/** Stand eines Agenten in der Form, mit der `followCodingRun` rechnet. */
export const hostSession = (a: HostAgent): CodingRunSession => ({
  id: a.id, agentName: a.name, state: a.state === "ready" ? "idle" : "running", eventCount: a.answered ? 1 : 0, asking: a.state === "needs",
});
