// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { makeRecordID } from "@based/core";
import { basedTool } from "../tools/toolNames.js";
import type { Rec, RunApproval, RunData } from "./records.js";
import { runAttempt } from "./recovery.js";

type Scope = NonNullable<RunApproval["scope"]>;

/** Reine Abrufe und das Vorbereiten eines Entwurfs erteilen keine Rechte für eine spätere Änderung. */
export function externalWrite(name: string) {
  const tool = basedTool(name) ?? name;
  return /^(?:mcp__|github_|calendar_|booking_link_|cloud_drive_|kdrive_|secret_|share_|browser_|device_)/.test(tool)
    || ["mail_send", "mail_move", "mail_mark", "revoke_share", "desktop_control", "local_app_control"].includes(tool);
}

export function approvalEffect(write: boolean, name: string): Scope["effect"] {
  return write ? externalWrite(name) ? "external" : "write" : "read";
}

export function approvalScope(run: Rec<RunData>, chatID: string | undefined, write: boolean, name: string, now: number): Scope {
  const { agentID, projectID, account, deviceID } = run.data;
  return {
    id: makeRecordID(), runID: run.id, agentID, attempt: runAttempt(run.data), expiresAt: now + 86_400_000,
    effect: approvalEffect(write, name),
    ...(projectID && { projectID }), ...(chatID && { chatID }), ...(account && { account }), ...(deviceID && { deviceID }),
  };
}

/** Die Frist prüft ausschließlich der ausführende Host mit seiner Uhr. */
export function sameApprovalRun(run: Rec<RunData>, scope: Scope | undefined) {
  if (scope === undefined) return true; // ältere Fragen, serverseitig weiterhin gegen das Journal geprüft
  const d = run.data;
  return scope?.runID === run.id && scope.agentID === d.agentID && scope.projectID === d.projectID
    && scope.chatID === d.chatID && scope.account === d.account && scope.deviceID === d.deviceID
    && scope.attempt === runAttempt(d);
}
