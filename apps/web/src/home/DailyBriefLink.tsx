// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { Fragment } from "react";
import { inConversation, isCheckIn, isConversationTurn, resultLine, saysNothing, toMs, type AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedLinkRow } from "@based/ui/astryx";
import { useBeeper, focusMessage } from "../messenger/session.js";
import { Evidence } from "../messenger/Evidence.js";
import { briefLine, label, type Message } from "../messenger/model.js";
import { BRIEF_ROWS, todaysBrief } from "../messenger/today.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";

/** Navigation only. Keep the current draft and never start another check-in on Home. */
export function DailyBriefLink({ runs, tasks = [], nowMs, onNavigate }: {
  runs: AgentSnapshot["runs"]; tasks?: AgentSnapshot["tasks"]; nowMs: number; onNavigate: (route: Route) => void;
}) {
  let latest = dayStart(nowMs), summary = "";
  for (const { data } of runs) {
    if (!(isCheckIn(data) || (data.briefing && isConversationTurn(data))) || !inConversation(data)
      || data.external || data.projectID || data.status !== "done" || data.quiet || !data.result || saysNothing(data.result)) continue;
    const at = toMs(data.endedAt ?? data.startedAt);
    if (at < latest || at > nowMs) continue;
    latest = at;
    summary = data.result;
  }
  const session = useBeeper();
  const updates = todaysBrief(session?.threads ?? [], nowMs, tasks);
  const open = (message: Message) => { if (focusMessage(message)) onNavigate({ name: "notifications" }); };
  const line = resultLine(summary);
  if (!line && !updates.length) return null;
  return <section className="home-briefing" aria-label="Daily briefing">
    {line && <BasedLinkRow label="Daily briefing" icon={<Icon name="chat" size={16} />}
      snippet={line} testID="daily-briefing-chat" onClick={() => onNavigate({ name: "chat", id: "main" })} />}
    {updates.slice(0, BRIEF_ROWS).map(row => <Fragment key={row.key}>
      <BasedLinkRow label={label(row.thread.chat)} meta={row.reason ?? "Beeper"} icon={<Icon name="chat" size={16} />} snippet={briefLine(row)}
        onClick={() => open(row.message)} />
      <Evidence row={row} onOpen={entry => open(entry.message)} />
    </Fragment>)}
    {updates.length > BRIEF_ROWS && <BasedLinkRow label={`${updates.length - BRIEF_ROWS} more from Beeper`} snippet="Open them in the inbox"
      onClick={() => onNavigate({ name: "notifications" })} />}
  </section>;
}
