// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { alwaysAsks, DECIDABLE_TOOLS, globMatch, parseLayer, type Rec, type RunData } from "@based/brain";

// An unknown tool could send data, grant access, alter a schedule or cost money.
// Keep permanent shortcuts limited to local, reversible work.
// The same list decides what an agent may do on the strength of a remembered decision.
const REMEMBERABLE = DECIDABLE_TOOLS;

/** A one-off project or server decision must never grant a workspace-wide permission. */
export function canAlwaysAllow(run: Rec<RunData> | undefined, tool: string, workspaceRules = ""): boolean {
  const r = run?.data;
  if (r?.status !== "needsYou" || r.projectID || r.external || r.kind === "request" || r.approval?.name !== tool || r.approval.server !== undefined) return false;
  if (!REMEMBERABLE.has(tool) || alwaysAsks({ tool })) return false;
  // Both approval surfaces append a line, which would invalidate a JSON policy.
  if (workspaceRules.trimStart().startsWith("{")) return false;
  const { errors, rules } = parseLayer(workspaceRules);
  return !errors.length && !rules.some((r) => globMatch(r.tool, `based.${tool}`));
}

/** „Always allow“ an die Regeln anhängen, wie sie jetzt stehen. Wirft, wenn sie das Werkzeug inzwischen selbst regeln. */
export function withAllowed(rules: string, tool: string): string {
  const line = `allow based.${tool}`, now = rules.trim();
  if (now.split("\n").includes(line)) return rules;
  const { errors, rules: list } = now.startsWith("{") ? { errors: ["json"], rules: [] } : parseLayer(now);
  if (errors.length || list.some((r) => globMatch(r.tool, `based.${tool}`))) throw new Error("The rules changed in the meantime. Check them in Settings.");
  return now ? `${now}\n${line}` : line;
}

export const PROJECT_RULES = [
  { label: "Ask before starting a specialist", line: "ask based.spawn_agent" },
  { label: "Ask before reading files in Based Drive", line: "ask based.drive_read" },
  { label: "Block outgoing email", line: "deny based.mail_send" },
] as const;

/** Only toggle our exact lines. Custom patterns, comments and ordering belong to the user. */
export function toggleProjectRule(text: string, line: string, checked: boolean): string {
  if (text.trimStart().startsWith("{")) return text;
  const lines = text.split("\n");
  if (!checked) return lines.filter((s) => s !== line).join("\n");
  if (lines.includes(line)) return text;
  return text ? `${text}\n${line}` : line;
}

export function projectRuleError(text: string): string | undefined {
  const { errors, rules, mode } = parseLayer(text);
  const invalid = errors[0] ?? rules.find((r) => /\s/.test(r.tool))?.tool;
  if (invalid !== undefined) return `Check this rule: ${invalid || "missing tool"}`;
  if (!text.trimStart().startsWith("{")) return;
  // parseLayer also accepts a Claude settings file and ignores unrelated settings.
  // Don't silently replace existing restrictions with an unrecognised JSON policy.
  const json = JSON.parse(text) as Record<string, unknown>;
  const policy = (json.permissions ?? json) as Record<string, unknown>;
  const effects = ["ask", "allow", "deny"];
  if (!policy || typeof policy !== "object" || Array.isArray(policy) || Object.keys(policy).some((k) => k !== "defaultMode" && !effects.includes(k))) {
    return "Use allow, ask, deny or defaultMode in the permissions object.";
  }
  if ("defaultMode" in policy && !mode) return "Check the default permission mode.";
  if (effects.some((e) => e in policy && !Array.isArray(policy[e]))) return "Use a list of tool names for each rule.";
}
