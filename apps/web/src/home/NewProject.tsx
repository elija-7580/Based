// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useRef, useState } from "react";
import { BasedButton, BasedInlineForm, BasedField, BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";

export function NewProject({ client, onClose, onOpen }: { client: StoreClient; onClose: () => void; onOpen: (id: string) => void }) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const create = async () => {
    if (!name.trim() || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const p = await client.agents<{ id: string }>({ op: "createProject", name: name.trim(), goal: goal.trim() });
      onOpen(p.id);
    } catch {
      setError("Could not save the project. Your text is still here.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return <BasedInlineForm title="New project" testID="project-new" onClose={onClose} busy={busy} onSubmit={create} actions={<>
    <BasedButton variant="ghost" label="Cancel" disabled={busy} onClick={onClose} />
    <BasedButton variant="primary" label="Create project" disabled={!name.trim()} busy={busy} onClick={create} keys="Mod+Enter" />
  </>}>
    <BasedField label="Name" value={name} onChange={setName} autoFocus required />
    <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What would a finished result look like?" />
    <p className="t-desc">You can set rules and a monthly budget in the project before assigning work.</p>
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </BasedInlineForm>;
}
