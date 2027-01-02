// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { NotificationData } from "@based/brain";
import { derivedID } from "@based/core";
import { BasedButton } from "@based/ui/astryx";
import type { ShellState } from "../worker/client.js";

export function voiceReceipt(snapshot: ShellState["agents"], pageID: string) {
  return snapshot?.notifications?.find(({ id, data }) => data.kind === "capture"
    && data.target?.type === "page" && data.target.id === pageID && data.captureID
    && data.captureFile?.mime?.startsWith("audio/") && ["inbox", "watch", "share"].some(source =>
      derivedID("capture-inbox-v1", source, data.captureID!) === id
      && derivedID("capture-page-v1", source, data.captureID!) === pageID))?.data;
}

/** Stand der Ablage in Worten: erst gespeichert, dann beim Server in Arbeit, abgelegt oder gescheitert (mit Grund). */
export function voiceFiling(data: NotificationData): { label: string; page?: string } {
  const idea = data.captureIdea;
  if (idea?.status === "filed" && typeof idea.pageID === "string" && idea.pageID && idea.pageID !== data.target?.id) return { label: "Filed as idea", page: idea.pageID };
  if (idea?.status === "running") return { label: "Filing in progress" };
  if (idea?.status === "failed") return { label: "Filing failed" + (typeof idea.reason === "string" && idea.reason ? " · " + idea.reason : "") };
  return { label: "Waiting for filing" };
}

export function VoiceStatus({ data, withProgress, onOpen }: { data: NotificationData | undefined; withProgress?: boolean; onOpen?: (page: string) => void }) {
  if (data?.kind !== "capture" || !data.captureFile?.mime?.startsWith("audio/")) return null;
  const receipt = data.captureFiling;
  const filing = voiceFiling(data);
  const copy = receipt?.status === "failed" ? "File copy failed" + (receipt.reason ? " · " + receipt.reason : "")
    : receipt?.status === "copied" ? "File copied · " + receipt.folder + " / " + receipt.filename : undefined;
  // Im Eingang sagt `IdeaStatus` schon, wo die Ablage steht.
  const line = [withProgress ? undefined : filing.label, copy].filter(Boolean).join(" · ");
  if (!line) return null;
  return <span className="t-desc voice-status" role="status" data-testid="voice-status">
    {line}
    {!withProgress && filing.page && onOpen ? <BasedButton variant="ghost" label="Open idea" onClick={() => onOpen(filing.page!)} /> : null}
  </span>;
}
