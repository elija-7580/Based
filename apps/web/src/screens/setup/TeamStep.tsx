// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schritt „team“ (Elijá, 26.12.2026, Karte „Vorschlag als Liste“): Der Main Agent schlägt Team und Modelle vor, man
// ändert jede Zeile oder sagt in einem Satz, was fehlt. Regeln und Prompt: team/onboardingTeam.ts.
import { MAIN_AGENT_ID, type TeamResult } from "@based/brain";
import { BasedButton, BasedField, BasedIconButton } from "@based/ui/astryx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { aiConfig, providerInfo } from "../../chat/aiConfig.js";
import { ModelPicker } from "../../chat/ModelPicker.js";
import { modelText } from "../../chat/modelChoices.js";
import { ModelLogo } from "../../connections/ConnectionIcon.js";
import { Icon } from "../../icons.js";
import { runUndoableResult } from "../../shell/pageUndo.js";
import { draftText } from "../../team/draftText.js";
import { applyTeamAnswer, firstTeam, rowText, teamChanges, teamPrompt, TEAM_SYSTEM, type TeamRow } from "../../team/onboardingTeam.js";
import type { SetupProps } from "../AiSetup.js";
import { SetupFrame, SetupRow } from "./SetupFrame.js";
import { firstRun } from "../../shell/firstRun.js";

export function TeamStep({ client, steps, next, back, skip }: SetupProps) {
  const config = aiConfig();
  const ai = useSyncExternalStore(config.subscribe, config.getState);
  const snap = useSyncExternalStore(client.subscribe, client.getState).agents;
  const models = config.models().filter((m) => m.usable);
  const [edited, setEdited] = useState<TeamRow[]>();
  const [before, setBefore] = useState<TeamRow[]>();
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState<"asking" | "saving">();
  const [error, setError] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => { if (!ai.loaded) void config.load(); }, [config, ai.loaded]);
  useEffect(() => { void client.agentSnapshot().catch(() => setError("Couldn’t read your agents. Go back and try again.")); }, [client]);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; request.current?.abort(); }; }, []);

  // Bis jemand etwas ändert, folgt der Vorschlag den verbundenen Modellen.
  const rows = edited ?? firstTeam(snap, models.map((m) => ({ ref: m.ref, plan: providerInfo(m.kind).viaServer === true })));
  const changes = teamChanges(rows, snap);
  const count = changes.fresh.length + changes.updates.length + (changes.main === undefined ? 0 : 1);
  const change = (r: TeamRow[]) => { setBefore(undefined); setError(undefined); setEdited(r); };
  const main = rows.find((r) => r.id === MAIN_AGENT_ID)!;
  const choice = (main.model ? models.find((m) => m.ref === main.model) ?? config.taskModel(main.model) : undefined) ?? config.activeModel();

  const send = async () => {
    if (!ask.trim() || busy || !choice) return;
    setError(undefined);
    setBusy("asking");
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const answer = await draftText({ client, config, choice, system: TEAM_SYSTEM, signal: controller.signal, maxTokens: 3000,
        data: teamPrompt(rows, models.map((m) => ({ ref: m.ref, name: modelText(config, m).name })), ask) });
      const changed = applyTeamAnswer(rows, answer, models.map((m) => m.ref));
      setBefore(rows);
      setEdited(changed);
      setAsk("");
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      else if (request.current === controller) setError("The model took too long. Try again or change the rows yourself.");
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = undefined;
      setBusy(undefined);
    }
  };
  const stop = () => { const c = request.current; request.current = undefined; c?.abort(); };

  const hire = async () => {
    if (busy) return;
    setError(undefined);
    setBusy("saving");
    try {
      if (changes.fresh.length) {
        const n = changes.fresh.length;
        const done = await runUndoableResult<TeamResult | undefined>(client, { op: "agents", q: { op: "saveTeam", input: { squads: [], newAgents: changes.fresh } } }, () => (n === 1 ? "Hired 1 agent" : `Hired ${n} agents`));
        if (!done.value) throw new Error("Couldn’t save the team. Close other Based windows and try again.");
        // Scheitert danach etwas, legt ein zweiter Klick dieselben Agenten nicht noch einmal an.
        const ids = new Map(changes.fresh.map((f, i) => [f.key, done.value!.agentIDs[i]!]));
        setEdited(rows.map((r) => (ids.has(r.key) ? { ...r, id: ids.get(r.key)! } : r)));
      }
      for (const u of changes.updates) await client.agents({ op: "updateAgent", ...u });
      if (changes.main !== undefined) await client.agents({ op: "saveMain", patch: changes.main ? { model: changes.main } : {}, clear: changes.main ? [] : ["model"] });
      // Nur das Formular, das gespeichert hat, blättert weiter: Ein später neu geöffnetes behält seine Eingabe (Astra, E14-009).
      if (here.current && firstRun.get()?.step === "team") next();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(undefined); }
  };

  return (
    <SetupFrame step="team" steps={steps} title="Meet your team" back={back} busy={busy === "saving"}
      lead={models.length ? "Your main agent suggests who does what. Nobody starts before you hand them a task." : "They are still waiting for a brain. Connect a model first, then your main agent suggests a team."}
      leave={count && models.length ? { label: "Not now", onClick: next, disabled: busy === "saving" } : { label: "Skip", onClick: skip }}
      {...(count && models.length ? {} : { forward: next })}
      next={count && models.length ? { label: changes.fresh.length ? "Hire this team" : "Save changes", onClick: () => void hire(), busy: busy === "saving", disabled: busy === "asking" } : { label: "Continue", onClick: next }}>
      {models.length ? <>
        <ul className="tour-points" data-testid="setup-team">
          {rows.map((r) => (
            <SetupRow key={r.key} mark={<ModelLogo model={r.model || choice?.ref} size={20} fallback={<Icon name="agent" size={20} />} />} title={r.name} text={rowText(r)}
              aside={<>
                <ModelPicker config={config} testID={`setup-team-model-${r.key}`} label={`Model for ${r.name}`} short="name" disabled={!!busy}
                  fixed={{ value: r.model, id: "", label: "Task default", detail: "", scope: r.id === MAIN_AGENT_ID ? "The main agent and its routines" : "This agent and its routines", onChange: (model) => change(rows.map((x) => (x.key === r.key ? { ...x, model } : x))) }} />
                {r.id ? null : <BasedIconButton label={`Leave out ${r.name}`} icon={<Icon name="close" size={16} />} disabled={!!busy} onClick={() => change(rows.filter((x) => x.key !== r.key))} />}
              </>} />
          ))}
        </ul>
        {choice ? (
          <section className="setup-ask" aria-label="Change the team">
            <BasedField label="Tell your main agent what else you need" value={ask} onChange={setAsk} onEnter={() => void send()} disabled={!!busy}
              placeholder="Someone who prepares my meetings" hint="Your sentence and the names and roles above go to the model of your main agent." />
            <span className="tour-actions">
              {busy === "asking" ? <><BasedButton label="Stop" variant="ghost" onClick={stop} /><span className="t-desc" role="status">Thinking about your team…</span></>
                : <BasedButton label="Ask" ariaLabel="Ask the main agent" disabled={!ask.trim() || !!busy} onClick={() => void send()} />}
              {before && !busy ? <><BasedButton label="Undo" variant="ghost" onClick={() => change(before)} /><span className="t-desc" role="status">Changed. Look it over, nothing is saved yet.</span></> : null}
            </span>
          </section>
        ) : null}
      </> : null}
      {error ? <p className="chat-error t-desc" role="alert">{error}</p> : null}
    </SetupFrame>
  );
}
