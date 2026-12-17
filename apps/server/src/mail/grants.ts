// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { causeOf, mailRevision, type AgentStore, type Rec, type RunData, type ToolCall } from "@based/brain";
import type { EffectLedger } from "../effect-ledger.js";
import type { Logger } from "../log.js";

type Rule = { routine: string; revision: string; account: string; to: string };
function valid(rule: Rule) {
  return rule && [rule.routine, rule.revision, rule.account, rule.to].every((v) => typeof v === "string" && v.trim() === v && v.length)
    && /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/.test(rule.to);
}

/** Optional server configuration. A synced run or a general tool allow rule cannot mint a grant. */
export class MailSendGrants {
  private rules: Rule[] = [];

  constructor(private agents: AgentStore, private ledger: EffectLedger, raw: string, log?: Logger) {
    try {
      const rules = JSON.parse(raw);
      if (!Array.isArray(rules) || !rules.every(valid)) throw new Error();
      this.rules = rules;
    } catch { log?.warning("Invalid BASED_MAIL_AUTO_SEND. Sending requires approval."); }
  }

  private match(run: Rec<RunData>) {
    const cause = causeOf(run.data);
    if (cause?.event !== "mail.received" || !run.data.scheduleID) return;
    const schedule = this.agents.schedules().find((s) => s.id === run.data.scheduleID);
    if (!schedule?.data.enabled || mailRevision(schedule) !== cause.mailRevision) return;
    return this.rules.find((r) => r.routine === schedule.id && r.account === cause.mailAccountID && r.revision === cause.mailRevision);
  }

  private scope(run: Rec<RunData>, rule: Rule) {
    return [rule, run.id, run.data.trigger, run.data.agentID, run.data.projectID, run.data.instructions];
  }

  register(run: Rec<RunData>) {
    const rule = this.match(run);
    if (rule) this.ledger.record("mail:" + run.id, undefined, "mail_send", this.scope(run, rule));
  }

  claim(run: Rec<RunData>, call: ToolCall) {
    if (call.name !== "mail_send" || run.data.retryCount || run.data.resume) return;
    const args = call.arguments;
    const rule = this.match(run);
    if (!rule || !args || typeof args !== "object" || Array.isArray(args) || args.account !== rule.account || args.to !== rule.to ||
      typeof args.subject !== "string" || typeof args.text !== "string" ||
      Object.keys(args).some((k) => !["account", "to", "subject", "text"].includes(k))) return;
    const id = "mail:" + run.id;
    return this.ledger.claim(id, "mail_send", this.scope(run, rule)) ? id : undefined;
  }
}
