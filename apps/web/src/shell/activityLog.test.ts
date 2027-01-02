// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_FILTERS, activityActor, activityText, exportActivity, readNotices, readActivity, readRetention, saveRetention, type ActivityEntry } from "./activityLog.js";

const server = { url: "https://based.example.org", token: "t" };
const entry = (action: string, over: Partial<ActivityEntry> = {}): ActivityEntry => ({ seq: 1, at: 0, action, actor: { kind: "owner", label: "owner@example.org" }, ...over });
const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
afterEach(() => vi.unstubAllGlobals());

describe("activity log", () => {
  it("says what happened and who did it", () => {
    expect(activityText(entry("member_role_changed", { target: { kind: "account", label: "mara@example.org" }, detail: { to: "member", signedOut: 1, linksEnded: 2 } }))).toBe("Made mara@example.org a member (1 sign-in ended, 2 links ended)");
    expect(activityText(entry("share_link_created", { target: { kind: "page", id: "p" }, detail: { kind: "invite", role: "edit" } }), () => "Team wiki")).toBe("Created an invitation to “Team wiki” (can edit)");
    expect(activityText(entry("share_link_created", { target: { kind: "page", id: "p" }, detail: { kind: "access", role: "view" } }))).toBe("Created a link to a page (can view)");
    expect(activityText(entry("agent_request_denied", { detail: { tool: "mail_send" } }))).toBe("Declined an agent's request to use mail_send");
    expect(activityText(entry("agent_rules_changed", { detail: { everyChange: true, blocked: 2, asked: 1, toolRules: 0 } }))).toBe("Changed the rules for all agents (2 blocked, 1 always asked, every change asked)");
    expect(activityText(entry("agent_rules_changed", { detail: { everyChange: false, blocked: 0, asked: 0, toolRules: 0 } }))).toBe("Removed the rules for all agents");
    expect(activityText(entry("member_joined", { detail: { role: "member", codeFrom: "mara@example.org" } }))).toBe("Joined as member with a code from mara@example.org");
    expect(activityText(entry("member_password_reset", { detail: { codeFrom: "mara@example.org" } }))).toBe("Set a new password with a code from mara@example.org");
    expect(activityText(entry("something_new"))).toBe("Something new");
    expect(activityActor(entry("sign_in"))).toBe("owner@example.org · Owner");
    expect(activityActor(entry("sign_in", { actor: { kind: "token", label: "Server token" } }))).toBe("Server token");
  });

  it("has a sentence for every action and a filter for every category of the server", () => {
    const source = readFileSync(new URL("../../../server/src/audit.ts", import.meta.url), "utf8");
    const table = /AUDIT_ACTIONS = \{([\s\S]*?)\} as const/.exec(source)![1]!;
    const categories = [...table.matchAll(/^ {2}(\w+): \[/gm)].map((m) => m[1]!), actions = [...table.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
    expect(actions.length).toBeGreaterThan(30);
    expect(ACTIVITY_FILTERS.map((f) => f.id).filter(Boolean)).toEqual(categories);
    const web = readFileSync(new URL("./activityLog.ts", import.meta.url), "utf8");
    for (const a of actions) expect(web, a).toContain(`case "${a}":`);
  });

  it("tells an older server, a refused device and broken entries apart", async () => {
    answer(404, { error: "not found" });
    expect(await readActivity(server)).toEqual({ state: "missing" });
    answer(403, { error: "no" });
    expect(await readActivity(server)).toEqual({ state: "refused" });
    answer(200, { entries: [null, { seq: "x" }, { seq: 2, at: 5, action: "sign_in", actor: { kind: "owner", label: "o" }, detail: { a: { b: 1 }, role: "owner" } }], more: true });
    expect(await readActivity(server, { category: "sign_in", before: 9 })).toEqual({ state: "ok", more: true, entries: [{ seq: 2, at: 5, action: "sign_in", actor: { kind: "owner", label: "o" }, detail: { role: "owner" } }] });
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe("https://based.example.org/audit/v1?category=sign_in&before=9");
    answer(500, "x");
    await expect(readActivity(server)).rejects.toThrow("Could not load the activity log.");
  });

  it("exports a file with the bytes the server sent", async () => {
    answer(200, "\uFEFF\"number\"");
    const file = await exportActivity(server, "csv", "members", new Date("2026-12-24T12:00:00Z"));
    expect(file).toMatchObject({ name: "based-activity-2026-12-24.csv", mime: "text/csv" });
    expect([...file.data.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("reads and sets how long entries are kept", async () => {
    answer(404, { error: "not found" });
    expect(await readRetention(server)).toBeUndefined();
    answer(200, { years: 2, canChange: true, hasAccount: true, expired: { 1: 7 } });
    expect(await readRetention(server, true)).toEqual({ years: 2, canChange: true, hasAccount: true, expired: { 1: 7 } });
    await saveRetention(server, 1, "pw");
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1]![1]!.body))).toEqual({ years: 1, current: "pw" });
    expect(activityText(entry("log_retention_changed", { detail: { from: 0, to: 1 } }))).toBe("Set this log to keep entries for 1 year");
    expect(activityText(entry("log_retention_changed", { detail: { from: 1, to: 0 } }))).toBe("Set this log to keep entries forever");
    expect(activityText(entry("log_entries_removed", { detail: { count: 12, before: "2025-12-26" } }))).toBe("Deleted 12 expired entries from this log, all from before Dec 26, 2025");
    expect(activityText(entry("log_entries_missed", { detail: { count: 1 } }))).toBe("1 entry is missing here because it could not be saved");
    expect(activityText(entry("log_entries_missed", { detail: { count: 3 } }))).toBe("3 entries are missing here because they could not be saved");
    expect(activityText(entry("log_export_stopped", { detail: { reason: "access_ended" } }))).toBe("An export of this log stopped because the access ended");
    expect(activityText(entry("content_exported", { detail: { agent: true } }))).toBe("An agent exported the whole workspace as a file");
  });
});

it("keeps policy blocks distinct from decisions by a person", async () => {
  const values = { first: 12, last: 18, count: 2, tool: "create_page" };
  answer(200, { status: "ok", notices: [
    { ...values, id: "p", rule: "repeated_policy_block" },
    { ...values, id: "d", rule: "repeated_denial" },
  ] });
  expect(await readNotices(server)).toMatchObject({ refusals: 1, urgent: [], details: [
    { blocked: true, label: "create page" }, { blocked: false, label: "create page" },
  ] });
});

it("passes on a run only when the server names a well-formed one", async () => {
  const values = { rule: "repeated_denial", first: 12, last: 18, count: 2, tool: "create_page" };
  answer(200, { status: "ok", notices: [
    { ...values, id: "a", runID: "3b0f7c1e-run" },
    { ...values, id: "b" },
    { ...values, id: "c", runID: "../settings" },
    { ...values, id: "d", runID: 7 },
  ] });
  const details = (await readNotices(server))!.details;
  expect(details.map(item => item.runID)).toEqual(["3b0f7c1e-run", undefined, undefined, undefined]);
  expect(details.slice(1).some(item => "runID" in item)).toBe(false);
});
