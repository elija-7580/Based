// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents → Runtimes: wo Agenten laufen können, ob es bereit ist, welche Agenten es nutzen, Läufe der letzten sieben Tage.
import { HerdrSection } from "../coding/HerdrSection.js";
import type { StoreClient } from "../worker/client.js";
import { AccountList } from "../coding/Accounts.js";
import { BasedButton } from "@based/ui/astryx";
import { StatusCircle } from "@based/ui";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { Icon } from "../icons.js";
import { elapsed } from "./model.js";
import type { RuntimeRow } from "./runtimes.js";
import { refreshPlanUsage, resetText, USAGE_WARN, type PlanUsage } from "./planUsage.js";

/** Verbrauch eines Abos (Vorbild Orca): je Fenster ein Balken, ab 80 % hervorgehoben; ohne Werte der Satz des Servers. */
function PlanUsageBars({ usage, now }: { usage: PlanUsage; now: number }) {
  if (usage.state !== "ok" || !usage.windows.length) return <span className="t-meta" data-testid="team-runtime-usage">{usage.note ?? "No usage reported yet"}</span>;
  return (
    <span className="team-usage" data-testid="team-runtime-usage">
      {usage.windows.map((w) => {
        const used = Math.round(w.usedPercent);
        const reset = resetText(w.resetsAt, now);
        return (
          <span key={w.label} className="team-usage-row" data-warn={w.usedPercent >= USAGE_WARN ? "" : undefined}>
            <span className="t-meta team-usage-label">{w.label}</span>
            <span className="team-rank-track team-usage-track" role="img" aria-label={`${w.label}: ${used} % used${reset ? `, ${reset}` : ""}`}>
              <span className="team-rank-bar" style={{ width: `${Math.max(used, 1)}%` }} />
            </span>
            <span className="t-meta team-usage-value">{`${used} % used · ${Math.max(0,100-used)} % left`}{reset ? ` · ${reset}` : ""}</span>
          </span>
        );
      })}
      {usage.stale ? <span className="team-usage-row"><span className="t-meta" role="status">Last known state. The server did not answer.</span><BasedButton label="Check again" variant="ghost" onClick={refreshPlanUsage} /></span> : null}
    </span>
  );
}

export function RuntimesView({ client, rows, now, onSetup, usage = [] }: { client?:StoreClient; rows: readonly RuntimeRow[]; now: number; onSetup: () => void; /** Abo-Verbrauch vom Server. */ usage?: readonly PlanUsage[] }) {
  if (!rows.length) return <><AccountList />{client?<HerdrSection client={client}/>:null}<p className="t-desc" data-testid="team-runtimes-empty">No runtime yet. Add an API key, Ollama or your Claude or ChatGPT plan in Settings → AI.</p></>;
  return (
    <><AccountList />{client?<HerdrSection client={client}/>:null}<ul className="group lines runtime-list" aria-label="Runtimes" data-testid="team-runtimes">
      {rows.map((r) => (
        <li key={r.kind} className="row" aria-label={r.name} data-state={r.state}>
          <StatusCircle state={r.state==="ready"?"done":"needs"}/>
          <ModelLogo model={r.kind} size={20} fallback={<Icon name="settings" />} />
          <span className="grow team-text">
            <strong>{r.name}</strong>
            <span className="t-desc" title={r.hint}>
              {r.where} · {r.state === "ready" ? "Ready" : "Needs setup"}
              {r.models.length ? ` · ${r.models.join(", ")}` : ""}
            </span>
            <span className="t-meta" data-testid="team-runtime-use">
              {r.agents.length ? r.agents.join(", ") : "No agent uses it"} · {r.runs} {r.runs === 1 ? "run" : "runs"} in 7 days{r.failed ? `, ${r.failed} failed` : ""}{r.lastMs ? ` · last ${elapsed(now - r.lastMs)} ago` : ""}
            </span>
            {(() => { const u = usage.find((x) => x.id === r.kind); return u ? <PlanUsageBars usage={u} now={now} /> : null; })()}
          </span>
          {r.state === "ready" ? null : <BasedButton label="Set up" variant="ghost" ariaLabel={`Set up ${r.name}`} onClick={onSetup} />}
        </li>
      ))}
    </ul></>
  );
}
