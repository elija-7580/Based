// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Freigabe mit ihren Einzelheiten: auf Home, in Tasks und auf der Lauf-Seite dasselbe wie im Chat. Bei einer Mail
// stehen die geprüften Empfänger da, und Allow wartet auf diese Prüfung.
import { BasedApproval, type BasedApprovalProps } from "@based/ui/astryx";
import { ApprovalDetails } from "./ApprovalDetails.js";
import { MAIL_UNCHECKED, useMailEnvelope } from "./useMailEnvelope.js";

export function ApprovalRequest({ tool, input, ...props }: { tool: string; input: unknown } & Omit<BasedApprovalProps, "checked">) {
  const mail = useMailEnvelope(tool, input);
  return <BasedApproval {...props} checked={!mail.needed || !!mail.envelope} details={<>
    <ApprovalDetails input={input} envelope={mail.envelope} mail={mail.needed} />
    {mail.failed ? <p className="t-desc approval-unchecked" role="alert">{MAIL_UNCHECKED}</p> : null}
  </>} />;
}
