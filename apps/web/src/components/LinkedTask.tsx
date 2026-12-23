// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedButton, BasedFormDialog, BasedInlineForm, BasedField } from "@based/ui/astryx";
import { useState } from "react";
import { pushOpenLinks } from "../shell/openLinks.js";
import { linkOf } from "../shell/objects.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { StoreClient } from "../worker/client.js";

export const LinkedTask = guarded("LinkedTask", LinkedTaskDialog);
/** `create`: eigener Weg zur Aufgabe (Mail: der Server legt sie an und verbindet sie); `suggest`: Vorschlag für den Titel. */
function LinkedTaskDialog({ client, id, close, create, suggest, inline }: { client: StoreClient; id: string; close: () => void; /** An der Stelle statt als Fenster (Bereich „Connected“). */ inline?: boolean; create?: ((title: string) => Promise<string>) | undefined; suggest?: string | undefined }) {
  const [title, setTitle] = useState(suggest ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState("");
  async function submit() {
    if (!title.trim() || busy || created) return;
    setBusy(true);
    try {
      const row = create ? await create(title.trim()) : await client.command<string>({ op: "linkedTask", from: id, title });
      setCreated(row);
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t save. Try again."); }
    finally { setBusy(false); }
  }
  const Frame = inline ? BasedInlineForm : BasedFormDialog;
  return <Frame onClose={close} busy={busy} title={created ? "Task linked" : "Create linked task"}
    onSubmit={() => void submit()} actions={<>
      <BasedButton label={created ? "Done" : "Cancel"} variant="ghost" onClick={close} disabled={busy} />
      {created ? <BasedButton label="Open task" variant="primary" onClick={() => { close(); pushOpenLinks([linkOf({ type: "task", id: created })]); }} /> :
        <BasedButton label="Create" keys="Enter" variant="primary" busy={busy} disabled={!title.trim()} onClick={() => void submit()} />}
    </>}>
    {created ? <p role="status">{title}</p> : <BasedField label="Task title" onEnter={() => void submit()} autoFocus value={title} onChange={setTitle} disabled={busy} error={error} />}
  </Frame>;
}
