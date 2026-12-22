// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsame Fachlogik (12.12.2026): Befehle und Leseschnittstellen, die Web, CLI, MCP und Agenten teilen.
// Übersicht und Verträge: docs/architecture/domain-commands.md.
import { execute, fail, type AnyCommand, type CommandContext, type CommandResult } from "./command.js";
import { TASK_COMMANDS } from "./taskCommands.js";
import { PROJECT_COMMANDS } from "./projectCommands.js";

export * from "./command.js";
export * from "./tasks.js";
export * from "./taskCommands.js";
export * from "./projects.js";
export * from "./roadmap.js";
export * from "./projectCommands.js";
export * from "./relations.js";
export * from "./links.js";
export * from "./callFollowUp.js";
// Gemeinsamer Eingang (inbox-contract.md). Hier statt in inbox/index.ts: `InboxItem` gibt es oben schon (ACP).
export * from "../inbox/unified.js";

/** Alle Befehle nach Name. */
export const DOMAIN_COMMANDS: ReadonlyMap<string, AnyCommand> = new Map([...TASK_COMMANDS, ...PROJECT_COMMANDS].map((c) => [c.name, c as AnyCommand]));

/** Befehl nach Name ausführen (Adapter, die Namen aus MCP/CLI bekommen). Unbekannter Name → `not-found`. */
export function runCommand(ctx: CommandContext, name: string, input: unknown): CommandResult<unknown> {
  const def = DOMAIN_COMMANDS.get(name);
  return def ? execute(def, ctx, input) : fail("not-found", `Unknown command “${name}”.`);
}
