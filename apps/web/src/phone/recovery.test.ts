// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it, vi } from "vitest";

const slot = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => false }));
vi.mock("../shell/storage.js", () => ({ deviceNode: { get: () => "device" } }));
vi.mock("../shell/secrets.js", () => ({ indexedDBKV: () => ({
  get: async () => slot.value,
  deleteIf: async (_: string, test: (value: unknown) => boolean) => { if (slot.value !== undefined && test(slot.value)) slot.value = undefined; },
}) }));
vi.mock("../capture/recordingJournal.js", () => ({
  discardRecording: async () => undefined,
  recoverRecordings: async () => [{ id: "cut", at: 2, duration: 3, file: new File(["b"], "cut.webm", { type: "audio/webm" }) }],
}));
const { forgetVoice, recoverVoice } = await import("./recovery.js");

it("eine nicht mehr lesbare Datei im Fach verdeckt die abgebrochene Aufnahme nicht", async () => {
  const file = new File(["a"], "old.webm", { type: "audio/webm" });
  slot.value = { id: "old", source: "inbox", at: 1, file };
  expect((await recoverVoice())?.id).toBe("old");
  file.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError"));
  expect((await recoverVoice())?.id).toBe("cut");
});

it("Vergessen löscht nur die eigene Aufnahme, auch wenn sich ihre Datei nicht mehr lesen lässt (#609)", async () => {
  const file = new File(["a"], "old.webm", { type: "audio/webm" });
  file.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotFoundError"));
  const own = { id: "own", source: "inbox" as const, at: 1, file };
  // Inzwischen hat ein anderes Fenster seine Aufnahme abgelegt.
  slot.value = { ...own, id: "other" };
  await forgetVoice(own);
  expect(slot.value).toMatchObject({ id: "other" });
  slot.value = own;
  await forgetVoice(own);
  expect(slot.value).toBeUndefined();
});
