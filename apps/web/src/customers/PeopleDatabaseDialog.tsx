// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etappe 4b (entschieden von Elijá am 13.12.2026: „Eigene DB verknüpfen“): deine Personen-Datenbank wählen und ihre
// Spalten zuordnen. Based liest die Zeilen dann als Personen (Customers, @-Menü, Verlauf, Agenten, Telefonregister);
// nichts wird kopiert. Den Vorschlag für die Zuordnung macht brain/crm/peopleSource.ts (guessColumns).
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog, BasedPicker, type BasedPickerOption } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StoreClient } from "../worker/client.js";
import type { PeopleSourceState, SourceColumns, SourceField } from "../worker/customers.js";

const FIELDS: readonly { id: SourceField; label: string }[] = [
  { id: "phone", label: "Phone" }, { id: "email", label: "Email" }, { id: "company", label: "Company" }, { id: "title", label: "Job title" }, { id: "linkedin", label: "LinkedIn" },
];
const NONE = "";

export const PeopleDatabaseDialog = guarded("PeopleDatabaseDialog", PeopleDatabaseDialogContent);
function PeopleDatabaseDialogContent({ client, onClose, onDone }: { client: StoreClient; onClose: () => void; onDone: () => void }) {
  const [state, setState] = useState<PeopleSourceState>();
  const [dbID, setDB] = useState(NONE);
  const [columns, setColumns] = useState<SourceColumns>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    setError(undefined);
    client.customers<PeopleSourceState>({ op: "peopleSource" }).then((s) => {
      setState(s);
      if (s.source) { setDB(s.source.databaseID); setColumns(s.source.columns); }
    }, () => setError("Your databases could not be loaded."));
  }, [client]);
  useEffect(load, [load]);
  const choice = state?.choices.find((c) => c.databaseID === dbID);
  const dbOptions = useMemo<BasedPickerOption[]>(() => [
    { id: NONE, label: "None", description: "People live only in the Customers list" },
    ...(state?.choices ?? []).map((c) => ({ id: c.databaseID, label: c.title, description: c.rows === 1 ? "1 row" : `${c.rows} rows` })),
  ], [state]);
  const columnOptions: BasedPickerOption[] = [{ id: NONE, label: "None" }, ...(choice?.columns ?? []).map((c) => ({ id: c.id, label: c.name }))];
  const pickDB = (id: string) => { setDB(id); setColumns(state?.choices.find((c) => c.databaseID === id)?.guess ?? {}); };
  const save = async () => {
    if (!state || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await client.customers(dbID ? { op: "setPeopleSource", source: { databaseID: dbID, columns } } : { op: "setPeopleSource" });
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <BasedDialog open onClose={onClose} title="Your people database" busy={busy} onSubmit={() => void save()} testID="people-db-dialog"
      subtitle="Pick the database where you keep people. Its rows show up as people in Customers, in @ mentions and on your phone. Nothing is copied."
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} /><BasedButton label="Save" variant="primary" onClick={() => void save()} disabled={!state} busy={busy} /></>}>
      <BasedPicker label="Database" options={dbOptions} value={dbID} onChange={pickDB} testID="people-db-pick" />
      {choice ? (
        <>
          <p className="t-desc">The name is the row title. Match the other columns:</p>
          {FIELDS.map((f) => (
            <BasedPicker key={f.id} label={f.label} options={columnOptions} value={columns[f.id] ?? NONE} testID={`people-db-${f.id}`}
              onChange={(id) => setColumns((c) => { const n = { ...c }; if (id) n[f.id] = id; else delete n[f.id]; return n; })} />
          ))}
        </>
      ) : null}
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
      {error && !state ? <BasedButton label="Try again" onClick={load} /> : null}
    </BasedDialog>
  );
}
