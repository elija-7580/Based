// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { openNodeDatabase } from "@based/sync/node";
import { openWorkspace } from "@based/sync";
import { afterEach, expect, it } from "vitest";
import { AgentHost } from "./agents.js";
import type { Review } from "../inbox/approval.js";
import { routeFromHash, routeToHash } from "../shell/router.js";

const fixtures = () => {
  const db = openNodeDatabase();
  const host = new AgentHost(openWorkspace(db).store);
  const approval = { name: "mail_send", callID: "request", arguments: { to: "test@example.invalid", body: "sample" } };
  const id = host.agents.createRun({ kind: "request", title: "Send test", agentID: "test", status: "needsYou", approval }).id;
  const list = () => host.handle({ op: "pendingReviews" }) as Review[];
  const review = list()[0]!;
  const answer = (ok: boolean) => host.handle({ op: "reviewRequest", id, revision: review.revision, ok });
  cleanup.push(() => { host.dispose(); db.close(); });
  return { host, id, answer, review, list, approval };
};
const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach(f => f()));

it("keeps details out of URLs and tolerates invalid links", () => {
  const route = { name: "notifications" as const, request: "a/b?#" };
  expect(routeFromHash("#" + routeToHash(route))).toEqual(route);
  expect(routeFromHash("#notifications/%")).toEqual({ name: "notifications" });
});

it("clearing alerts leaves the actual request pending, even after 200 newer runs", async () => {
  const { host, id, list, answer } = fixtures();
  host.handle({ op: "inboxSync" });
  host.handle({ op: "inboxClear", scope: {} });
  for (let i = 0; i < 201; i++) host.agents.createRun({ kind: "main", title: String(i), agentID: "test", status: "done" });
  expect(list().map(r => r.id)).toEqual([id]);
  expect(await answer(false)).toBe("cancelled");
  expect(list()).toEqual([]);
  await expect(answer(true)).rejects.toThrow("already answered");
});

it("rejects changed arguments while tools load", async () => {
  const { host, id, answer, approval } = fixtures();
  const first = answer(true);
  host.agents.updateRun(id, { approval: { ...approval, arguments: { to: "changed@example.invalid" } } });
  await expect(first).rejects.toThrow("changed");
  expect(host.agents.run(id)?.data.status).toBe("needsYou");
});

it("queues a host-only request once and refuses a concurrent decision", async () => {
  const { answer, host, id } = fixtures();
  const decisions = await Promise.allSettled([answer(true), answer(false)]);
  expect(decisions.map(r => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(host.agents.run(id)?.data).toMatchObject({ status: "queued", resume: { ok: true, name: "mail_send" } });
});

it("sagt dem Chat den Stand genannter Rückfragen, vor und nach der Antwort", async () => {
  const { host, id, answer, review } = fixtures();
  const state = () => host.handle({ op: "requests", ids: [id, "unknown"] });
  expect(state()).toEqual([{ id, title: "Send test", status: "needsYou", review }]);
  await answer(false);
  expect(state()).toEqual([{ id, title: "Send test", status: "cancelled", result: "Declined: Send test" }]);
});

it("nennt zur Seite den Platz von jetzt, auch wenn sie fehlt oder im Papierkorb liegt", () => {
  const { host } = fixtures();
  const ask = (id: string) => host.agents.createRun({ kind: "request", title: "Move to Trash", agentID: "test", status: "needsYou", approval: { name: "trash_page", callID: "request", arguments: { id } } }).id;
  const gone = ask("does-not-exist");
  expect(host.handle({ op: "requests", ids: [gone] })).toMatchObject([{ page: { state: "missing" } }]);
});
