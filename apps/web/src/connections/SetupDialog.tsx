// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { guarded } from "../shell/ViewBoundary.js";
import { useState } from "react";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { AI_OPTION, aiSetting } from "../shell/ai.js";
import { ConnectionIcon } from "./ConnectionIcon.js";
import { STATE_LABEL } from "./model.js";
import { setupStep, setupSteps, type SetupStep } from "./setup.js";
import type { ConnectionOffer, ConnectionItem } from "./sources.js";

const titles = { mail: "Mail", calendar: "Calendar", models: "AI models" };
const hints = {
  mail: "Pick a mail account. Your provider may require an app password.",
  calendar: "Choose a calendar. Check whether it can make changes before connecting.",
  models: "Choose a provider. Configured means the settings are saved. It does not confirm a successful model call.",
};

export const SetupDialog = guarded("SetupDialog", SetupDialogContent);
function SetupDialogContent({ items, offers, ai, onClose }: {
  items: ConnectionItem[]; offers: ConnectionOffer[]; ai: boolean; onClose: () => void;
}) {
  const steps = setupSteps(AI_OPTION);
  const [step, setStep] = useState<SetupStep>("mail");
  const [offer, setOffer] = useState<ConnectionOffer>();
  const [note, setNote] = useState("");
  const index = steps.indexOf(step);
  const next = steps[index + 1];
  const previous = steps[index - 1];
  const enabled = step !== "models" || ai;
  const existing = items.filter(item => setupStep(item) === step);
  const available = offers.filter(item => setupStep(item) === step);

  // Keep the selected form stable while account refreshes rebuild the registry.
  if (offer && enabled) return <BasedDialog key={offer.id} open title={`Connect ${offer.name}`} width={480} form
    testID="connection-dialog" onClose={() => setOffer(undefined)}>
    <offer.Form onCancel={() => setOffer(undefined)} onDone={message => {
      setOffer(undefined);
      setNote(message ?? "Settings saved.");
    }} />
  </BasedDialog>;

  return <BasedDialog key={step} open title={`${titles[step]} · ${index + 1} of ${steps.length}`}
    subtitle={hints[step]} onClose={onClose} testID="connections-setup"
    actions={<>
      {previous ? <BasedButton label="Back" variant="ghost" onClick={() => { setNote(""); setStep(previous); }} /> : null}
      <BasedButton label={next ? (existing.length || note ? "Next" : "Skip") : "Finish"} variant="primary"
        onClick={() => { setNote(""); if (next) setStep(next); else onClose(); }} />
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
        <BasedButton label="Set up" ariaLabel={`Set up ${o.name}`} onClick={() => { setNote(""); setOffer(o); }} />
      </li>)}</ul> : <p className="t-desc">No additional options are available on this device.</p>}
    </>}
  </BasedDialog>;
}
