// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton, BasedShowMore } from "@based/ui/astryx";
import { routeToHash, type Route } from "../shell/router.js";
import { liveActivity } from "./board.js";

const idle = { needsYou: "No decisions pending", running: "No active runs", queued: "Nothing queued" };

export function AgentOverview({ snap, now, onNavigate }: { snap: AgentSnapshot; now: number; onNavigate: (r: Route) => void }) {
  const groups = useMemo(() => liveActivity(snap, now), [snap, now]);
  return (
    <section className="agent-overview" aria-label="Agent overview" data-testid="agent-overview">
      <div className="agent-overview-head">
        <h2 className="t-section">Overview</h2>
        <BasedButton label="All runs" keys="7" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "runs" })} />
      </div>
      <div className="agent-live">
        {groups.map(({ label, id, items }) => (
          <section key={id} className="agent-lane" aria-label={label} data-status={id}>
            <h3 className="t-label"><span className={"dot" + (!items.length ? "" : id === "needsYou" ? " error-dot" : id === "running" ? " agent" : " team-dot-queued")} />{label}<span className="t-meta">{items.length}</span></h3>
            {!items.length ? <span className="t-desc">{idle[id]}</span> : null}
            <BasedShowMore<(typeof items)[number]> items={items} limit={3} noun="items">
              {(shown) => shown.map((item) => {
                const route: Route = item.kind === "request" ? { name: "notifications", request: item.runID } : { name: "agent", id: item.runID };
                return (
                  <a key={item.runID} href={"#" + routeToHash(route)} className="agent-live-run" title={[item.title, item.preview].filter(Boolean).join(" · ")}
                    onClick={(e) => { e.preventDefault(); onNavigate(route); }}>
                    <span className="t-meta">{item.agent} · {item.state}</span>
                    <strong>{item.title}</strong>
                    {item.preview ? <span className="t-desc">{item.preview}</span> : null}
                  </a>
                );
              })}
            </BasedShowMore>
          </section>
        ))}
      </div>
      <h2 className="t-section">All agents</h2>
    </section>
  );
}
