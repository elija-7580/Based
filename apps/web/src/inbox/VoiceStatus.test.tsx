// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import { getRecord, NOTIFICATION_TYPE, saveQuickCapture, type NotificationData } from "@based/brain";
import type { ShellState } from "../worker/client.js";
import { VoiceStatus, voiceReceipt } from "./VoiceStatus.js";

it("distinguishes the local original, file copy and failure for the matching recording only", () => {
  const store = new WorkspaceStore({ node: "local", persistence: new MemoryPersistence() });
  const asset = { id: "c".repeat(64), name: "Voice note.m4a", size: 180, mime: "audio/mp4" };
  const page = saveQuickCapture(store, { source: "inbox", id: "note", duration: 4, at: Date.now(), asset });
  const id = derivedID("capture-inbox-v1", "inbox", "note");
  const entry = getRecord<NotificationData>(store, NOTIFICATION_TYPE, id)!;
  const snapshot = { notifications: [entry] } as ShellState["agents"];
  expect(voiceReceipt(snapshot, "wrong")).toBeUndefined();
  const data = voiceReceipt(snapshot, page)!;
  expect(renderToStaticMarkup(<VoiceStatus data={data} />)).toContain("Waiting for filing");
  const receipt = { filename: "idea.m4a", folder: "Notes" };
  const render = (status: "pending" | "copied" | "failed") => renderToStaticMarkup(
    <VoiceStatus data={{ ...data, captureFiling: { ...receipt, status, reason: "Try again" } }} />,
  );
  expect(render("pending")).toContain("Waiting for filing");
  expect(render("failed")).toContain("Waiting for filing · File copy failed · Try again");
  expect(render("copied")).toContain("Waiting for filing · File copied · Notes / idea.m4a");
  expect(renderToStaticMarkup(<VoiceStatus data={{ ...data, captureFile: { ...asset, mime: "image/png" } }} />)).toBe("");
});
