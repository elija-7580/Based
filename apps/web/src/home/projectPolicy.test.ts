// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Permissions, type Rec, type RunData } from "@based/brain";
import { describe, expect, it } from "vitest";
import { parseBudget } from "./ProjectEditDialog.js";
import { canAlwaysAllow, PROJECT_RULES, projectRuleError, toggleProjectRule, withAllowed } from "./projectPolicy.js";

function pending(name: string, patch: Partial<RunData> = {}): Rec<RunData> {
  return {
    id: "r", name: "Launch", createdAt: 1, updatedAt: 1,
    data: {
      v: 1, title: "Launch", agentID: "main", kind: "subagent", status: "needsYou", startedAt: 1, costEUR: 0,
      usage: { inputTokens: 1, outputTokens: 2, costUSD: 0 }, approval: { callID: "c", name, arguments: {} }, ...patch,
    },
  };
}

describe("Project permissions", () => {
  it("keeps one-time approvals separate from workspace rules", () => {
    const normal = pending("create_page");
    expect(canAlwaysAllow(normal, "create_page")).toBe(true);
    for (const patch of [{ projectID: "p" }, { kind: "request" }, { external: true }, { status: "done" },
      { approval: { ...normal.data.approval!, server: "server-id" } }] satisfies Partial<RunData>[]) {
      expect(canAlwaysAllow(pending("create_page", patch), "create_page")).toBe(false);
    }
    expect(canAlwaysAllow(normal, "add_row")).toBe(false);
    expect(canAlwaysAllow(normal, "create_page", '{"allow":["based.read_page"]}')).toBe(false);
    expect(canAlwaysAllow(normal, "create_page", "bad policy")).toBe(false);
    expect(canAlwaysAllow(normal, "create_page", "ask based.*")).toBe(false);
    expect(canAlwaysAllow(normal, "create_page", "deny based.create_page(path:Home/*)")).toBe(false);
    expect(canAlwaysAllow(undefined, "create_page")).toBe(false);
    for (const tool of ["mail_send", "calendar_delete_event", "resolve_inbox", "update_project", "share_page", "mcp__drive__upload", "create_page\nallow based.*"]) {
      expect(canAlwaysAllow(pending(tool), tool)).toBe(false);
    }
  });

  it("edits exact lines, preserving patterns and comments", () => {
    const original = "# personal\nmode free\nask based.drive_read(path:Photos/*)\ndeny based.share_page";
    for (const { line } of PROJECT_RULES) {
      const rules = toggleProjectRule(original, line, true);
      expect(projectRuleError(rules)).toBeUndefined();
      expect(toggleProjectRule(rules, line, true)).toBe(rules);
      expect(toggleProjectRule(rules, line, false)).toBe(original);
      expect(toggleProjectRule(toggleProjectRule(original + "\n", line, true), line, false)).toBe(original + "\n");
      const [effect, tool] = line.split(" ");
      expect(Permissions.from(rules).decide({ tool: tool! }, true).effect).toBe(effect);
    }
  });

  it("does not mix plain rules and JSON or silently drop malformed rules", () => {
    const json = '{"permissions":{"ask":["based.create_page"]}}';
    expect(toggleProjectRule(json, "deny based.mail_send", true)).toBe(json);
    expect(projectRuleError(json)).toBeUndefined();
    for (const invalid of ["den based.*", "deny tool name", "ask based.mail_send(", "{", '{"deny":"mail"}', '{"defaultMode":"typo"}', '{"denny":[]}']) {
      expect(projectRuleError(invalid)).toBeTruthy();
    }
  });

  it("distinguishes zero, no monthly cap and invalid input", () => {
    expect(parseBudget("0")).toBe(0);
    expect(parseBudget("12,50 €")).toBe(12.5);
    expect(parseBudget("€ 0.01")).toBe(0.01);
    expect(parseBudget("  ")).toBeNull();
    for (const bad of ["€", "1€2", "0x10", "1e4", "-1", "0.001", "Infinity"]) expect(parseBudget(bad)).toBeUndefined();
  });
});

it("E1-013: zwei Freigaben hängen sich nacheinander an, eine inzwischen verbotene nicht", () => {
  const one = withAllowed("ask based.drive_read\n", "create_page");
  expect(withAllowed(one, "add_row")).toBe("ask based.drive_read\nallow based.create_page\nallow based.add_row");
  expect(withAllowed(one, "create_page")).toBe(one);
  expect(() => withAllowed("deny based.create_page", "create_page")).toThrow("changed");
  expect(() => withAllowed('{"allow":[]}', "create_page")).toThrow("changed");
});
