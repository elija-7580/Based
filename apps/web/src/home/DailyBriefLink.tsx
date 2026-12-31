// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { inConversation, isCheckIn, isConversationTurn, resultLine, saysNothing, toMs, type AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedLinkRow } from "@based/ui/astryx";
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
  return <BasedLinkRow label="Daily briefing" meta="Main chat" icon={<Icon name="chat" size={16} />}
    snippet={resultLine(summary)} testID="daily-briefing-chat" onClick={() => onNavigate({ name: "chat", id: "main" })} />;
}
