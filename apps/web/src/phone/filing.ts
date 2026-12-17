// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { NotificationData } from "@based/brain/inbox";

// Older servers have no captureIdea. A file copy, a transcript or the original page
// is never evidence that an agent delivered the idea to a destination.
export function filing(data: NotificationData): { label: string; page?: string } {
  const receipt = data.captureIdea;
  if (receipt && typeof receipt === "object" && "status" in receipt) {
    if (receipt.status === "filed" && "pageID" in receipt && typeof receipt.pageID === "string"
      && receipt.pageID.trim() && receipt.pageID !== data.target?.id) return { label: "Open filed note", page: receipt.pageID };
    if (receipt.status === "failed") {
      const reason = "reason" in receipt && typeof receipt.reason === "string" ? receipt.reason : "";
      return { label: reason ? "Filing failed · " + reason : "Filing failed" };
    }
    if (receipt.status === "running") return { label: "Filing in progress" };
  }
  return { label: "Waiting for filing" };
}
