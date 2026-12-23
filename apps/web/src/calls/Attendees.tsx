// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { normalizeEmail } from "@based/brain/crm/domains";
import { BasedButton, BasedInlineForm, BasedField, BasedIconButton } from "@based/ui/astryx";
import { useState } from "react";
import { Icon } from "../icons.js";
import type { StoreClient } from "../worker/client.js";

export function Attendees({ client, callID, initial, close }: {
  client: StoreClient; callID: string; initial: string[]; close: () => void;
}) {
  const [people, setPeople] = useState(initial);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const email = normalizeEmail(input);
  const duplicate = email && people.some((p) => normalizeEmail(p) === email);
  const invalid = input.trim() && (!email || email !== input.toLowerCase().trim() ? "Enter one email address." : duplicate ? "Already listed." : "");
  const add = () => {
    if (busy || !email || invalid) return;
    setPeople([...people, email]);
    setInput("");
  };
  async function save() {
    if (busy || invalid) return;
    setBusy(true);
    setError("");
    try {
      await client.calls({ op: "attendees", id: callID, expected: initial, attendees: email ? [...people, email] : people });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save attendees. Try again.");
      setBusy(false);
    }
  }
  return (
    <BasedInlineForm busy={busy} title="Edit attendees" testID="call-attendees" onClose={close} onSubmit={() => void save()}
      subtitle="Save addresses in these meeting notes to match contacts. No invitations will be sent."
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={close} disabled={busy} />
        <BasedButton label="Save" variant="primary" keys="Mod+Enter" disabled={!!invalid} onClick={() => void save()} busy={busy} />
      </>}>
      {people.length ? (
        <ul className="backlinks-list">
          {people.map((p, i) => <li className="call-note" key={i}>
            <strong className="t-label grow call-result">{p}</strong>
            <BasedIconButton label={`Remove ${p}`} icon={<Icon name="close" />} onClick={() => setPeople(people.filter((_, j) => j !== i))} disabled={busy} />
          </li>)}
        </ul>
      ) : null}
      <BasedField type="email" label="Attendee email" value={input} onChange={setInput} autoFocus onEnter={add} error={invalid} disabled={busy} />
      <BasedButton label="Add attendee" onClick={add} disabled={!email || !!invalid || busy} />
      {error ? <p role="alert">{error}</p> : null}
    </BasedInlineForm>
  );
}
