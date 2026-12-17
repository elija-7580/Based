// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import type { NotificationData } from "@based/brain/inbox";
import { filing, waiting } from "./filing.js";

it("requires a distinct destination and a completed idea receipt to leave the queue", () => {
  const data: NotificationData = {
    kind: "capture", state: "seen", v: 1, title: "Idea", key: "page:source", at: 0, target: { type: "page", id: "source" },
    captureFiling: { status: "copied", filename: "Voice note.m4a", folder: "Audio" },
  };
  const file = { ...data, captureFile: { id: "image", name: "Image.png", size: 1, mime: "image/png" } };
  expect(waiting(file)).toBe(false);
  expect(waiting({ ...file, captureFile: { ...file.captureFile, mime: "audio/mp4" } })).toBe(true);
  expect(waiting({ ...file, captureIdea: { status: "running" } })).toBe(true);
  expect(filing(data)).toEqual({ label: "Waiting for filing" });
  expect(filing({ ...data, captureIdea: { status: "filed" } }).page).toBeUndefined();
  expect(filing({ ...data, captureIdea: { status: "filed", pageID: "source" } }).page).toBeUndefined();
  expect(filing({ ...data, captureIdea: { status: "running", pageID: "draft" } }).page).toBeUndefined();
  expect(filing({ ...data, captureIdea: { status: "failed", reason: "No access" } })).toEqual({ label: "Filing failed · No access" });
  expect(filing({ ...data, captureIdea: { status: "filed", pageID: "result" } }).page).toBe("result");
});
