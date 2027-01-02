// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { ChatPart } from "@based/brain";
import { BasedApproval } from "@based/ui/astryx";
import { ChangePreview } from "../components/ChangePreview.js";
import { ApprovalDetails } from "../home/ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "../home/useMailEnvelope.js";
import { ShowBrowser } from "./AgentBrowserPanel.js";
import type { PendingApproval } from "./controller.js";
import { acpKind, approvalDetail, basedTool, COMMAND_LABEL, isCommand } from "./steps.js";

export const PREVIEW_UNCHECKED = "Could not check what this would change.";

/** Nennt die Vorschau nur den Titel, der schon in der Frage steht? Dann bringt sie nichts Neues. */
export const repeatsTitle = (preview: string, title: string): boolean =>
  !!title && /^\+ page: “(.+)”$/u.exec(preview.trim())?.[1] === title;

/**
 * Die Freigabe steht anstelle ihrer Schrittzeile: Frage, Folgen, Antwort, jedes einmal (elements.md „Schritte im
 * Chat“, wie am iPhone). Die Zeile darüber nannte vorher denselben Schritt und denselben Titel noch einmal.
 */
export function StepApproval({ part, label, target, approval, onAnswer }: {
  part: ChatPart; /** Was er tun will („Create page“). */ label: string; /** Womit, mit Namen statt Kennung. */ target: string;
  approval: PendingApproval; onAnswer: (key: string, ok: boolean) => void;
}) {
  const { name, arguments: input } = approval.call;
  const wanted = approval.preview ? undefined : approvalDetail(name, input);
  const mail = useMailEnvelope(basedTool(name), input);
  // Agenten vom Server melden nur eine Zeile, nicht die Mail; ihre Mail fragt der Server im Eingang selbst noch einmal.
  const sends = mail.needed && !acpKind(input);
  const command = isCommand(part) || acpKind(input) === "execute" || name.trim() === wanted;
  // Ein Agent kann einen Schritt als Lesen ankündigen und dann einen Befehl zur Freigabe schicken: Dann steht „Command“ sichtbar darüber.
  const named = !command || label === COMMAND_LABEL;
  // Ließ sich die Änderung nicht vorausberechnen, steht der Aufruf selbst da.
  const shown = approval.preview ?? wanted ?? (approval.unchecked ? JSON.stringify(input, null, 2) : undefined);
  const action = label.toLowerCase();
  return (
    <BasedApproval key={approval.key} testID="chat-approval" always={false} checked={!approval.checking && (!sends || !!mail.envelope)}
      text={wanted === target || !target ? `Based wants to ${action}.` : `Based wants to ${action} “${target}”.`}
      onAnswer={(choice) => onAnswer(approval.key, choice !== "deny")}
      details={<>
        {sends ? <ApprovalDetails input={input} envelope={mail.envelope} mail />
          : approval.checking && !wanted ? <p className="t-desc" role="status">Checking what would change…</p>
          : shown && repeatsTitle(shown, target) ? null
          : <ChangePreview text={shown} title={approval.preview ? undefined : command ? "Command" : "Details"} bare={named} />}
        {!sends && approval.unchecked ? <p className="t-desc chat-tool-note" role="status">{PREVIEW_UNCHECKED}</p> : null}
        {sends && mail.failed ? <p className="t-desc chat-tool-note" role="alert">{MAIL_UNCHECKED}</p> : null}
        <ShowBrowser tool={name} input={input} name="Based" />
      </>} />
  );
}
