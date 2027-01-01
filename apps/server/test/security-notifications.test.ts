// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import type { AuditEntry } from "../src/audit.js";
import { reserveSecurityNotification, securityNotices } from "../src/security-notifications.js";

const minute = 60_000;
const now = 14 * minute;
const actor = { kind: "member", id: "m1", label: "synthetic@example.invalid" };
const failure = (seq: number): AuditEntry => ({
  seq, at: seq * minute, action: "sign_in_failed", actor: { kind: "unknown", label: "Someone" },
  target: { kind: "account", label: actor.label },
});
const success = (seq: number): AuditEntry => ({ seq, at: seq * minute, action: "sign_in", actor });
const denial = (seq: number, id = "main", tool = "remember"): AuditEntry => ({
  seq, at: seq * minute, action: "agent_request_denied", actor, target: { kind: "run", id },
  detail: { tool, arguments: "private" },
});
const context = {
  scope: "server/a", manage: () => true,
  failedAccount: (row: AuditEntry) => row.target?.label === actor.label ? actor.id : undefined,
  rootRun: (id: string) => id === "child" ? "main" : undefined,
  canReadRun: () => true,
};
function log(...entries: AuditEntry[]) {
  return { list: () => ({ entries: [...entries].reverse(), more: false }) };
}
const sequence = [failure(1), failure(2), success(3)];
const read = (...entries: AuditEntry[]) => securityNotices(log(...entries), context, now).notices;

describe("server security notices", () => {
  it("counts only confirmed failure rows, resets at success and keeps the first trigger on replay", () => {
    expect(read(failure(1), failure(1), success(2), failure(3), success(4))).toEqual([]);
    const first = read(...sequence);
    expect(first).toMatchObject([{ first: minute, last: 3 * minute, count: 2, accuracy: "minimum", triggered: 3 }]);
    expect(read(...sequence, ...sequence)).toEqual(first);
    expect(read(...sequence, failure(4), failure(5), success(6))).toEqual([{ ...first[0], count: 4, last: 6 * minute }]);
    expect(JSON.stringify(first)).not.toContain(actor.label);
  });

  it("never infers lockouts, accounts or successful sign-ins from devices", () => {
    expect(read(failure(1), failure(2), failure(3))).toEqual([]);
    expect(read({ ...failure(1), target: { kind: "account", label: "unknown" } }, failure(2), success(3))).toEqual([]);
    expect(read(failure(1), failure(2), { ...success(3), actor: { ...actor, id: "m2" } })).toEqual([]);
    expect(read(failure(1), failure(2), { ...success(3), actor: { ...actor, kind: "device" } })).toEqual([]);
    expect(securityNotices(log(failure(13), failure(14), success(15)), context, 16 * minute).notices).toEqual([]);
    expect(securityNotices(log(...sequence), context, now + 24 * 60 * minute).notices).toEqual([]);
  });

  it("groups only separate denials of the same known tool and proven root", () => {
    expect(read(denial(1), denial(1), denial(2, "other"), denial(3, "main", "create_page"),
      { ...denial(4), action: "agent_request_closed" }, { ...denial(5), action: "agent_request_allowed" },
      denial(6, "main", "/private/file"), denial(7, "main", "/private/file"))).toEqual([]);
    const entries = [denial(1), denial(2, "child"), denial(3)];
    const notices = read(...entries);
    expect(notices).toMatchObject([{ rule: "repeated_denial", runID: "main", count: 3, triggered: 2, tool: "remember" }]);
    expect(JSON.stringify(notices)).not.toContain("private");
    const revoked = securityNotices(log(...entries), { ...context, canReadRun: () => false }, now);
    expect(revoked.notices[0]).not.toHaveProperty("runID");
    expect(revoked.notices[0]?.id).toBe(notices[0]?.id);
    const other = securityNotices(log(...entries), { ...context, scope: "server/b" }, now);
    expect(other.notices[0]?.id).not.toBe(notices[0]?.id);
  });

  it("checks access before reading, reports gaps and isolates evaluation failures", () => {
    const list = vi.fn(() => { throw new Error("offline"); });
    expect(securityNotices({ list }, { ...context, manage: () => false }, now)).toEqual({ status: "forbidden", notices: [] });
    expect(list).not.toHaveBeenCalled();
    expect(securityNotices({ list }, context, now)).toEqual({ status: "unavailable", notices: [] });
    expect(securityNotices(log({ ...success(1), action: "log_entries_missed" }), context, now).status).toBe("partial");
  });

  it("keeps a truncated group in the overview without replaying its notification", () => {
    const rows = [...sequence, ...Array.from({ length: 1997 }, (_, i) => ({
      ...success(i + 4), at: now, action: "sign_out",
    }))].reverse();
    const paged = vi.fn(({ before = Number.MAX_SAFE_INTEGER, limit = 200 } = {}) => ({
      entries: rows.filter((entry) => entry.seq < before).slice(0, limit), more: true,
    }));
    expect(securityNotices({ list: paged }, context, now)).toMatchObject({
      status: "partial", notices: [{ triggered: null, count: 2 }],
    });
    expect(paged).toHaveBeenCalledTimes(10);
  });

  it("reserves only fresh urgent notices once across windows with a shared device claim", () => {
    const notice = read(...sequence)[0]!;
    const seen = new Set<string>();
    const device = {
      enabled: true, permission: "granted" as const, connectedAfter: 0, authorized: () => true,
      claim: vi.fn((id: string) => !seen.has(id) && seen.add(id).has(id)),
    };
    const { connectedAfter: _, ...offline } = device;
    expect(reserveSecurityNotification(notice, offline)).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, enabled: false })).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, permission: "denied" })).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, authorized: () => false })).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, connectedAfter: 3 })).toBeUndefined();
    expect(reserveSecurityNotification(read(denial(1), denial(2))[0]!, device)).toBeUndefined();
    expect(reserveSecurityNotification({ ...notice, triggered: null }, device)).toBeUndefined();
    expect(device.claim).not.toHaveBeenCalled();
    expect(reserveSecurityNotification(notice, device)).toBe("New security notice in Based");
    expect(reserveSecurityNotification({ ...notice, count: 4 }, { ...device })).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, claim: () => { throw new Error(); } })).toBeUndefined();
    expect(reserveSecurityNotification(notice, { ...device, claim: () => true })).toBeDefined();
  });
});

it("groups only confirmed locks and keeps distinct rules and workspaces apart", () => {
  const lock = { ...success(4), action: "access_locked" as const };
  const notices = read(...sequence, lock, lock, { ...lock, seq: 5, at: 5 * minute });
  expect(notices).toHaveLength(2);
  expect(notices[0]).toMatchObject({ rule: "access_locked", first: 4 * minute, last: 5 * minute, count: 2, triggered: 4 });
  expect(JSON.stringify(notices)).not.toContain(actor.label);
  expect(securityNotices(log(lock), { ...context, scope: "other" }, now).notices[0]?.id).not.toBe(notices[0]?.id);
});

it("distinguishes confirmed policy blocks, replayed calls, separate runs and human decisions", () => {
  const block = (seq: number, call: string, id = "main") => ({
    ...denial(seq, id), action: "agent_policy_blocked", detail: { tool: "remember", request: call.repeat(64) },
  });
  const denied = { ...denial(4), detail: { tool: "remember", request: "c".repeat(64) } };
  const rows = [block(1, "a"), block(2, "a"), block(3, "a", "other"), denied, { ...denied, seq: 5 }];
  expect(read(...rows)).toEqual([]);
  expect(read(...rows, block(6, "b"))).toMatchObject([{ rule: "repeated_policy_block", count: 2, triggered: 6, runID: "main" }]);
});
