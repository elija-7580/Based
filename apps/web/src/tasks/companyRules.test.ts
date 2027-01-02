// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { companyVerdict, type AgentSnapshot, type CompanyPolicyData } from "@based/brain";
import { afterEach, describe, expect, it } from "vitest";
import { policySummary } from "./CompanyRulesGroup.js";
import { loadCompanyRules, webBlocked, webRefusal } from "./companyRules.js";

function fake(initial: CompanyPolicyData | null) {
  let stored = initial, fails = false;
  let agents: AgentSnapshot | undefined;
  const subs = new Set<() => void>();
  return {
    agents: async <T,>() => { if (fails) throw new Error("closed"); return stored as T; },
    subscribe: (fn: () => void) => { subs.add(fn); return () => subs.delete(fn); },
    getState: () => ({ agents }),
    store: (p: CompanyPolicyData | null) => { stored = p; },
    event: (company?: CompanyPolicyData) => { agents = { ...(company ? { company } : {}) } as AgentSnapshot; subs.forEach((f) => f()); },
    fail: () => { fails = true; },
  };
}
const create = () => companyVerdict({ tool: "based.create_page" }, true)?.effect;
const deny: CompanyPolicyData = { v: 1, groups: { web: "deny" }, rules: "deny based.create_page", updatedAt: 1 };

afterEach(() => loadCompanyRules(fake(null)));

describe("Regeln für alle im Hauptthread", () => {
  it("liest sie vor dem Turn und folgt danach den Ereignissen", async () => {
    const c = fake(deny);
    await loadCompanyRules(c);
    expect(create()).toBe("deny");
    expect(webBlocked()).toContain("Not allowed on this server");
    c.event({ v: 1, askBeforeChanges: true, updatedAt: 2 });
    expect(create()).toBe("ask");
    expect(webBlocked()).toBeUndefined();
    c.event();
    expect(create()).toBeUndefined();
  });

  it("Deep Research: auch „immer fragen“ hält an, und eine Regel für eine Adresse gilt genau dort", async () => {
    await loadCompanyRules(fake({ v: 1, groups: { web: "ask" }, updatedAt: 1 }));
    expect(webBlocked()).toContain("can't ask for each step");
    await loadCompanyRules(fake({ v: 1, rules: "deny based.web_fetch(*example.org*)", updatedAt: 1 }));
    expect(webBlocked()).toBeUndefined();
    expect(webRefusal("web_fetch", { url: "https://example.org/a" })).toContain("Not allowed on this server");
    expect(webRefusal("web_fetch", { url: "https://example.com/a" })).toBeUndefined();
  });

  it("wirft, wenn sie sich nicht lesen lassen, und behält die letzten", async () => {
    const c = fake(deny);
    await loadCompanyRules(c);
    c.fail();
    await expect(loadCompanyRules(c)).rejects.toThrow("closed");
    expect(create()).toBe("deny");
  });

  it("ein anderer Workspace bringt seine eigenen Regeln mit", async () => {
    const first = fake(deny);
    await loadCompanyRules(first);
    await loadCompanyRules(fake(null));
    expect(create()).toBeUndefined();
    first.event(deny);
    expect(create()).toBeUndefined();
  });
});

it("fasst zusammen, was gilt", () => {
  expect(policySummary(undefined)).toBe("No rules. Each person decides.");
  expect(policySummary({ v: 1, askBeforeChanges: true, groups: { mail: "ask", delete: "deny" }, rules: "deny based.create_page" }))
    .toBe("Blocked: Delete. Always asked: Every change, Send messages. 1 more rule for single tools.");
});

it("shows execution rules even without tool restrictions, including zero and blocked lists", () => {
  const summary = policySummary({ v: 1, execution: { providers: [], models: ["claude/auto"], monthlyBudgetEUR: 0, subscriptionFallback: "chatgpt/auto" } });
  expect(summary).toContain("Allowed providers: none.");
  expect(summary).toContain("Allowed models: claude/auto.");
  expect(summary).toContain("Monthly budget: €0.");
  expect(summary).toContain("ChatGPT subscription");
});

it("discards a late policy read after sync revocation and stops it across workspace switches", async () => {
  const client = fake(null);
  const old = loadCompanyRules(client);
  client.event(deny);
  await old;
  expect(create()).toBe("deny");

  const late = loadCompanyRules(client);
  const next = loadCompanyRules(fake(deny));
  await expect(late).rejects.toThrow("workspace changed");
  await next;
  expect(create()).toBe("deny");
});
