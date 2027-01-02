// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Beim Schreiben mit dem Stift wird nach jeder Pause gelesen. Die Übersicht soll davon nicht voll werden.
import type { StoredChatEvent } from "@based/brain";
import { expect, it, vi } from "vitest";
import { pictureRuns } from "./runtime.js";

const spent = (model: string, costUSD: number): StoredChatEvent[] => [{ type: "usage", inputTokens: 10, outputTokens: 1, costUSD, model } as StoredChatEvent];
type Op = { op: string; id: string; data?: { status: string; usage: { costUSD: number } }; patch?: { addUsage: { costUSD: number } } };

it("ein Eintrag je Sitzung, Tag und Modell; der Verbrauch kommt dazu", async () => {
  const ops: Op[] = [], client = { agents: vi.fn(async (op: Op) => { ops.push(op); return { id: op.id }; }) };
  let day = new Date(2026, 11, 30, 10);
  const record = pictureRuns(client as never, () => day);
  for (const c of [0.1, 0.2, 0.3]) record(spent("a", c));
  await vi.waitFor(() => expect(ops).toHaveLength(3));
  expect(ops.map((o) => o.op)).toEqual(["createRun", "updateRun", "updateRun"]);
  expect(ops[0]!.data).toMatchObject({ status: "done", usage: { costUSD: 0.1 } });
  expect(ops.slice(1).map((o) => [o.id, o.patch!.addUsage.costUSD])).toEqual([[ops[0]!.id, 0.2], [ops[0]!.id, 0.3]]);
  record(spent("b", 1));
  day = new Date(2026, 11, 31, 10);
  record(spent("b", 1));
  await vi.waitFor(() => expect(ops).toHaveLength(5));
  expect(ops.slice(3).map((o) => o.op)).toEqual(["createRun", "createRun"]);
});

it("lässt sich der Eintrag nicht mehr ergänzen, geht der Verbrauch in einen neuen", async () => {
  const ops: Op[] = [], client = { agents: async (op: Op) => { ops.push(op); if (op.op === "updateRun") throw new Error("gone"); return { id: op.id }; } };
  const record = pictureRuns(client as never);
  record(spent("a", 1));
  record(spent("a", 2));
  await vi.waitFor(() => expect(ops.map((o) => o.op)).toEqual(["createRun", "updateRun", "createRun"]));
  expect(ops[2]!.data!.usage.costUSD).toBe(2);
});
