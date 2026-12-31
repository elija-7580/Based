// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";
import { settleApproval } from "./settleApproval.js";

const asked = { runID: "r1", callID: "c1", tool: "create_page" };
const setup = (waiting: boolean, accepted = true) => {
  const log: string[] = [];
  const agents = { pendingApprovals: waiting ? [{ runID: "r1", call: { id: "c1", name: "create_page", arguments: {} } }] : [], approve: async (_r: string, _c: string, ok: boolean) => { log.push(ok ? "allow" : "deny"); return accepted; } };
  const client = { agents: vi.fn(async (q: unknown) => { log.push("rule " + (q as { allowTool: string }).allowTool); }) };
  return { log, agents: agents as never, client: client as never };
};

it("„Always allow“ schreibt keine Regel, wenn die Anfrage nicht mehr wartet", async () => {
  const s = setup(false);
  await expect(settleApproval(s.client, s.agents, asked, "always")).rejects.toThrow("already answered");
  expect(s.log).toEqual([]);
});

it("antwortet zuerst und schreibt danach die Regel; einmal erlauben und ablehnen schreiben keine", async () => {
  const s = setup(true);
  await settleApproval(s.client, s.agents, asked, "always");
  expect(s.log).toEqual(["allow", "rule create_page"]);
  s.log.length = 0;
  await settleApproval(s.client, s.agents, asked, "allow");
  await settleApproval(s.client, s.agents, asked, "deny");
  expect(s.log).toEqual(["allow", "deny"]);
});

it("auch einmal erlauben und ablehnen sagen es, wenn die Anfrage nicht mehr wartet", async () => {
  const s = setup(false);
  await expect(settleApproval(s.client, s.agents, asked, "allow")).rejects.toThrow("already answered");
  await expect(settleApproval(s.client, s.agents, asked, "deny")).rejects.toThrow("already answered");
  expect(s.log).toEqual([]);
});

it("kam die Antwort nicht an, entsteht keine Regel", async () => {
  const s = setup(true, false);
  await expect(settleApproval(s.client, s.agents, asked, "always")).rejects.toThrow("already answered");
  expect(s.log).toEqual(["allow"]);
});

it("dieselbe Kennung mit anderen Angaben ist eine andere Anfrage", async () => {
  const s = setup(true);
  await expect(settleApproval(s.client, s.agents, { ...asked, args: { title: "Read" } }, "allow")).rejects.toThrow("has changed");
  expect(s.log).toEqual([]);
  await settleApproval(s.client, s.agents, { ...asked, args: {} }, "allow");
  expect(s.log).toEqual(["allow"]);
});

it("binds the gesture to the displayed approval even when the tool, target and call ID are reused", async () => {
  const { client } = setup(true);
  const old = { callID: "c1", name: "create_page", arguments: {}, server: "first" };
  const current = { ...old, server: "second" };
  const approve = vi.fn(async () => true);
  const agents = { pendingApprovals: [{ runID: "r1", call: { id: "c1", name: old.name, arguments: {} }, approval: current }], approve };
  await expect(settleApproval(client, agents, { ...asked, expected: old }, "always")).rejects.toThrow("has changed");
  await expect(settleApproval(client, agents, asked, "allow")).rejects.toThrow("has changed");
  await expect(settleApproval(client, setup(true).agents, { ...asked, expected: old }, "allow")).rejects.toThrow("has changed");
  expect(approve).not.toHaveBeenCalled();
  await settleApproval(client, agents, { ...asked, expected: current }, "deny");
  expect(approve).toHaveBeenCalledExactlyOnceWith("r1", "c1", false, current);
});
