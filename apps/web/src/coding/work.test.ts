// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { TranscriptItem } from "@based/brain";
import { expect, it, vi } from "vitest";
import { routeFromHash, routeToHash } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import type { CodingModel } from "./model.js";
import { lastAnswer } from "./SessionTask.js";
import { startCodingOnTask } from "./work.js";

it("Adressen: Coding, eine Sitzung, der Start an einer Aufgabe", () => {
  for (const r of [{ name: "coding" }, { name: "coding", session: "s/1" }, { name: "coding", task: "row-1" }] as const) expect(routeFromHash(routeToHash(r))).toEqual(r);
});

it("Vorschlag für das Ergebnis: der letzte Text des Agenten seit der letzten Nachricht", () => {
  const user = { kind: "user", text: "go" }, turn = (...parts: unknown[]) => ({ kind: "assistant", turn: { parts } });
  const text = (t: string) => ({ kind: "text", text: t }), last = (...items: unknown[]) => lastAnswer(items as TranscriptItem[]);
  expect(last(user, turn(text("Looking…"), { kind: "tool" }, text(" Fixed. ")))).toBe("Fixed.");
  expect(last(user, turn(text("Fixed.")), user)).toBe("");
  expect(last()).toBe("");
});

it("Beginn an einer Aufgabe: erst kommt sie am Server an, dann entsteht die Sitzung; ohne Verbindung geht es trotzdem weiter", async () => {
  vi.useFakeTimers();
  try {
    let arrived!: () => void;
    const create = vi.fn(async () => undefined);
    const model = { create } as unknown as CodingModel;
    const start = (syncNow: () => Promise<unknown>) => startCodingOnTask({ syncNow } as unknown as StoreClient, model, { agent: "claude", cwd: "/code" }, "row-1", "");
    const first = start(() => new Promise<void>((r) => { arrived = r; }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(create).not.toHaveBeenCalled();
    arrived();
    await first;
    expect(create).toHaveBeenCalledTimes(1);
    await start(() => Promise.reject(new Error("offline")));
    expect(create).toHaveBeenCalledTimes(2);
    const silent = start(() => new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(5_000);
    await silent;
    expect(create).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); }
});
