// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Aus einem gewonnenen Deal wird ein Projekt. Gibt es das Projekt schon, führt die Taste dorthin.
import { BasedButton, BasedField, BasedInlineForm, BasedPicker } from "@based/ui/astryx";
import { useState } from "react";
import { parseDay } from "../home/milestoneDay.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import type { DealItem } from "../worker/customers.js";
import { message } from "./parts.js";

const TEMPLATES = [{ id: "", label: "Blank" }, { id: "kickoff", label: "Client kickoff" }];

interface DealProjectProps {
  client: StoreClient;
  deal: DealItem;
  readOnly: boolean;
  onNavigate: (r: Route) => void;
}

export function DealProject({ client, deal, readOnly, onNavigate }: DealProjectProps) {
  const [open, setOpen] = useState(false);
  const { projectID } = deal;
  if (projectID) return <BasedButton label="Open project" variant="ghost" ariaLabel={`Open project for ${deal.title}`} onClick={() => onNavigate({ name: "project", id: projectID })} />;
  if (readOnly) return null;
  if (!open) return <BasedButton label="Start project" variant="ghost" ariaLabel={`Start project for ${deal.title}`} onClick={() => setOpen(true)} />;
  return <StartProject client={client} deal={deal} onNavigate={onNavigate} onClose={() => setOpen(false)} />;
}

function StartProject({ client, deal, onNavigate, onClose }: Omit<DealProjectProps, "readOnly"> & { onClose: () => void }) {
  const [name, setName] = useState(deal.title);
  const [template, setTemplate] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const day = parseDay(date);
  const ready = !!name.trim() && (!template || !!day);
  const create = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      const id = await client.customers<string>({ op: "handoffDeal", rowID: deal.rowID, name, ...(template && day ? { kickoffDay: day } : {}) });
      onNavigate({ name: "project", id });
    } catch (e) { setError(message(e)); setBusy(false); }
  };
  return <BasedInlineForm title="Start project" busy={busy} onClose={onClose} onSubmit={() => void create()} actions={<>
    <BasedButton label="Cancel" disabled={busy} onClick={onClose} />
    <BasedButton label="Create project" variant="primary" busy={busy} disabled={!ready} onClick={() => void create()} />
  </>}>
    <BasedField label="Project name" value={name} onChange={setName} autoFocus />
    <BasedPicker label="Project template" value={template} options={TEMPLATES} onChange={setTemplate} />
    {template ? <>
      <BasedField label="Follow-up date" placeholder="YYYY-MM-DD" value={date} onChange={setDate} disabled={busy}
        error={date.trim() && !day ? "Enter a valid date (YYYY-MM-DD)." : ""} />
      <p className="t-desc">Adds one follow-up for you in Tasks. You can reassign, move or delete it there. No message is sent.</p>
    </> : null}
    {error ? <p className="t-desc" role="alert">{error}</p> : null}
  </BasedInlineForm>;
}
