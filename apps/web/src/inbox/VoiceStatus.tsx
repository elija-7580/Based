// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { NotificationData } from "@based/brain";
import { derivedID } from "@based/core";
import type { ShellState } from "../worker/client.js";

export function voiceReceipt(snapshot: ShellState["agents"], pageID: string) {
  return snapshot?.notifications?.find(({ id, data }) => data.kind === "capture"
    && data.target?.type === "page" && data.target.id === pageID && data.captureID
    && data.captureFile?.mime?.startsWith("audio/") && ["inbox", "watch", "share"].some(source =>
      derivedID("capture-inbox-v1", source, data.captureID!) === id
      && derivedID("capture-page-v1", source, data.captureID!) === pageID))?.data;
}

export function VoiceStatus({ data, withProgress }: { data: NotificationData | undefined; withProgress?: boolean }) {
  if (data?.kind !== "capture" || !data.captureFile?.mime?.startsWith("audio/")) return null;
  const receipt = data.captureFiling;
  return <span className="t-desc voice-status" role="status" data-testid="voice-status">
    {withProgress ? "Recording" : "Waiting for filing"}
    {receipt?.status === "failed" ? " · File copy failed" + (receipt.reason ? " · " + receipt.reason : "")
      : receipt?.status === "copied" ? " · File copied · " + receipt.folder + " / " + receipt.filename
      : null}
  </span>;
}
