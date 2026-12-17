// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { NotificationData } from "@based/brain/inbox";

// Older servers have no captureIdea. A file copy, a transcript or the original page
// is never evidence that an agent delivered the idea to a destination.
export function filing(data: NotificationData): { label: string; page?: string; copied?: boolean } {
  const receipt = data.captureIdea;
  if (!receipt && data.captureFile && !data.captureFile.mime?.startsWith("audio/")) {
    const copy = data.captureFiling;
    if (copy?.status === "copied") return { label: "File copied to " + copy.folder + "/" + copy.filename, copied: true };
    if (copy?.status === "failed") return { label: "Copy failed · " + (copy.reason ?? copy.filename) };
    return { label: "Waiting for file sync" };
  }
  if (receipt) {
    if (receipt.status === "filed" && typeof receipt.pageID === "string"
      && receipt.pageID.trim() && receipt.pageID !== data.target?.id) return { label: "Open filed note", page: receipt.pageID };
    if (receipt.status === "failed") {
      const reason = typeof receipt.reason === "string" ? receipt.reason : "";
      return { label: reason ? "Filing failed · " + reason : "Filing failed" };
    }
    if (receipt.status === "running") return { label: "Filing in progress" };
  }
  return { label: "Waiting for filing" };
}

export function waiting(data: NotificationData) {
  const status = filing(data);
  return !status.page && !status.copied;
}
