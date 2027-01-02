// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { inConversation, isCheckIn, isConversationTurn, resultLine, saysNothing, toMs, type AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedLinkRow } from "@based/ui/astryx";
import { useBeeper, focusMessage } from "../messenger/session.js";
import { entries, label, byline } from "../messenger/model.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";

/** Navigation only. Keep the current draft and never start another check-in on Home. */
export function DailyBriefLink({ runs, nowMs, onNavigate }: {
  runs: AgentSnapshot["runs"]; nowMs: number; onNavigate: (route: Route) => void;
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
  const updates = entries(session?.threads ?? [], "brief", nowMs).filter(({ thread, reason }) => reason || thread.at >= dayStart(nowMs));
  const line = resultLine(summary);
  if (!line && !updates.length) return null;
  return <section className="home-briefing" aria-label="Daily briefing">
    {line && <BasedLinkRow label="Daily briefing" icon={<Icon name="chat" size={16} />}
      snippet={line} testID="daily-briefing-chat" onClick={() => onNavigate({ name: "chat", id: "main" })} />}
    {updates.slice(0, 4).map(({ thread, message, reason }) => <BasedLinkRow key={JSON.stringify([message.accountID, message.chatID, message.id])}
      label={label(thread.chat)} meta={reason ?? "Beeper"} icon={<Icon name="chat" size={16} />}
      snippet={byline(message) + " · " + (message.text ?? "No text").slice(0, 160)}
      onClick={() => { if (focusMessage(message)) onNavigate({ name: "notifications" }); }} />)}
  </section>;
}
