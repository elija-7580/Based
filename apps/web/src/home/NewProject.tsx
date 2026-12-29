// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState } from "react";
import { BasedButton, BasedCheck, BasedInlineForm, BasedField, BasedTextArea } from "@based/ui/astryx";
import { keptForm } from "../shell/keptForm.js";
import type { StoreClient } from "../worker/client.js";

export function NewProject({ client, onClose: closed, onOpen }: { client: StoreClient; onClose: () => void; onOpen: (id: string) => void }) {
  const [kept] = useState(() => keptForm<{ name: string; goal: string; createLead?: boolean }>("project", { name: "", goal: "" }));
  const [name, setName] = useState(kept.begun?.name ?? "");
  const [goal, setGoal] = useState(kept.begun?.goal ?? "");

  const onClose = () => { kept.drop(); closed(); };
  const [createLead, setCreateLead] = useState(kept.begun?.createLead ?? true);
  useEffect(() => kept.keep({ name, goal, ...(!createLead ? { createLead } : {}) }), [kept, name, goal, createLead]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const create = async () => {
    if (!name.trim() || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      const p = await client.agents<{ id: string }>({ op: "createProject", name: name.trim(), goal: goal.trim(), createLead });
      kept.drop();
      onOpen(p.id);
    } catch {
      setError("Could not save the project. Your text is still here.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return <BasedInlineForm title="New project" testID="project-new" restored={!!kept.begun} onClose={onClose} busy={busy} onSubmit={create} actions={<>
    <BasedButton variant="ghost" label="Cancel" disabled={busy} onClick={onClose} />
    <BasedButton variant="primary" label="Create project" disabled={!name.trim()} busy={busy} onClick={create} keys="Mod+Enter" />
  </>}>
    <BasedField label="Name" value={name} onChange={setName} autoFocus required />
    <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What would a finished result look like?" />
    <BasedCheck label="Create a project agent" checked={createLead} onChange={setCreateLead} disabled={busy}
      description="Give this project its own lead. Leave unchecked to use the main agent." />
    <p className="t-desc">You can set rules and a monthly budget in the project before assigning work.</p>
    {error ? <p role="alert" className="t-desc">{error}</p> : null}
  </BasedInlineForm>;
}
