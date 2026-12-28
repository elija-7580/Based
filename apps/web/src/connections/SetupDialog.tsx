// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { AI_OPTION, aiSetting } from "../shell/ai.js";
import { ConnectionIcon } from "./ConnectionIcon.js";
import { STATE_LABEL } from "./model.js";
import { servesStep, setupStep, setupSteps, type SetupStep } from "./setup.js";
import type { ConnectionOffer, ConnectionItem } from "./sources.js";

const titles = { mail: "Mail", calendar: "Calendar", models: "AI models" };
const hints = {
  mail: "Pick a mail account. Your provider may require an app password.",
  calendar: "Choose a calendar. Check whether it can make changes before connecting.",
  models: "Choose a provider. Configured means the settings are saved. It does not confirm a successful model call.",
};

/** Wo die Einrichtung steht: liegt bei der Seite, weil das Fenster beim Verbinden einer Karte Platz macht. */
export interface SetupState { step: SetupStep; note: string }

export const SetupDialog = guarded("SetupDialog", SetupDialogContent);
/**
 * Geführte Einrichtung: das Fenster zählt nur auf, was es gibt. Verbunden wird in der Karte auf der Seite wie überall
 * (Elijá, 22. 12.: „popups reduzieren“; bis 25. 12. 2026 öffnete „Set up“ hier ein zweites Fenster mit den Feldern).
 */
function SetupDialogContent({ items, offers, ai, state, onState, onPick, onClose }: {
  items: ConnectionItem[]; offers: ConnectionOffer[]; ai: boolean; state: SetupState; onState: (s: SetupState) => void;
  onPick: (offer: ConnectionOffer) => void; onClose: () => void;
}) {
  const steps = setupSteps(AI_OPTION);
  const { step, note } = state;
  const setStep = (to: SetupStep) => onState({ step: to, note: "" });
  const index = steps.indexOf(step);
  const next = steps[index + 1];
  const previous = steps[index - 1];
  const enabled = step !== "models" || ai;
  const existing = items.filter(item => servesStep(item, step));
  const available = offers.filter(item => setupStep(item) === step);

  return <BasedDialog key={step} open title={`${titles[step]} · ${index + 1} of ${steps.length}`}
    subtitle={hints[step]} onClose={onClose} testID="connections-setup"
    actions={<>
      {previous ? <BasedButton label="Back" variant="ghost" onClick={() => setStep(previous)} /> : null}
      <BasedButton label={next ? (existing.length || note ? "Next" : "Skip") : "Finish"} variant="primary"
        onClick={() => { if (next) setStep(next); else onClose(); }} />
    </>}>
    {note ? <p role="status">{note}</p> : null}
    {!enabled ? <>
      <p className="t-desc">AI is off on this device. Enable it to configure a model, or finish without AI.</p>
      <BasedButton label="Enable AI on this device" onClick={() => aiSetting.set(true)} />
    </> : <>
      {existing.length ? <ul className="group setup-options">{existing.map(item => <li className="row" key={item.id}>
        <ConnectionIcon offer={item.offerID} fallback={item.icon} />
        <span className="grow setup-description"><strong>{item.name}</strong><span className="t-desc">{item.detail}</span></span>
        <span>{STATE_LABEL[item.state]}</span>
      </li>)}</ul> : null}
      {available.length ? <ul className="group setup-options">{available.map(o => <li className="row" key={o.id}>
        <ConnectionIcon offer={o.id} fallback={o.icon} />
        <span className="grow setup-description"><strong>{o.name}</strong><span className="t-desc">{o.purpose}</span></span>
        <BasedButton label="Set up" ariaLabel={`Set up ${o.name}`} onClick={() => onPick(o)} />
      </li>)}</ul> : <p className="t-desc">No additional options are available on this device.</p>}
    </>}
  </BasedDialog>;
}
