// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mehrere Dubletten zusammenführen: wählen, wer bleibt, und vorher sehen, was danach dasteht (28.12.2026). Das
// Zusammenführen selbst macht @based/brain/crm (`mergeMany`), ein Schritt für ⌘Z.
import { BasedButton, BasedInlineForm, BasedPicker, BasedPropertyRow } from "@based/ui/astryx";
import { useState } from "react";
import type { StoreClient } from "../worker/client.js";
import type { CompanyItem, PersonItem } from "../worker/customers.js";
import { runUndoableResult } from "../shell/pageUndo.js";
import { bestToKeep, mergedFields } from "./model.js";
import { companyLabel, exactLabel, message, personLabel } from "./parts.js";

export function MergeForm({ client, items, onClose, onDone }: { client: StoreClient; items: readonly (CompanyItem | PersonItem)[]; onClose: () => void; onDone: (keepID: string) => void }) {
  const [keepID, setKeepID] = useState(() => bestToKeep(items)?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const keep = items.find((r) => r.id === keepID) ?? items[0];
  if (!keep) return null;
  const drop = items.filter((r) => r.id !== keep.id);
  const fields = mergedFields(keep, drop);
  const other = fields.flatMap((f) => f.also.map((v) => `${f.label}: ${v}`));
  const company = "domains" in keep;
  const name = company ? companyLabel(keep) : personLabel(keep);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const done = await runUndoableResult<{ done: number; skipped: number }>(client, { op: "crm", q: { op: "mergeMany", keepID: keep.id, dropIDs: drop.map((r) => r.id) } }, (r) => `Merged ${r.done + 1} into ${name}`);
      if (!done.value.done) throw new Error("Nothing was merged. The records may have changed, close this and try again.");
      onDone(keep.id);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <BasedInlineForm title={`Merge ${items.length} ${company ? "companies" : "people"}`} subtitle="Notes, history, tasks and links of all of them stay together in one." onClose={onClose} busy={busy} guard={false} onSubmit={() => void save()} testID="people-merge"
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Merge" variant="primary" busy={busy} onClick={() => void save()} /></>}>
      <>
        <BasedPicker label="Keep" options={items.map((r) => ({ id: r.id, label: exactLabel(r) }))} value={keep.id} onChange={setKeepID} testID="people-merge-keep" />
        <div data-testid="people-merge-result">
          {fields.map((f) => <BasedPropertyRow key={f.label} label={f.label}>{f.value}</BasedPropertyRow>)}
        </div>
        {other.length ? <p className="t-desc" data-testid="people-merge-notes">Goes into the notes: {other.join(" · ")}</p> : null}
        {error ? <p className="t-desc" role="alert">{error}</p> : null}
      </>
    </BasedInlineForm>
  );
}
