// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { BasedMenu, BasedButton, BasedDialog, BasedField, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import type { JSONValue } from "@based/core";
import { useState } from "react";
import { jobs, jobsFor, type Job } from "../shell/workspaceJobs.js";
import type { StoreClient } from "../worker/client.js";
import { RelatedPassages } from "./RelatedPassages.js";
import type { Route } from "../shell/router.js";
import { ChangePreview } from "./ChangePreview.js";

type ActionProps = { client: StoreClient; job: Job; id: string; close: () => void; onNavigate?: (route: Route) => void };

export function WorkspaceAction({ client, job, id, close, onNavigate }: ActionProps) {
  return job === "recall" ? <RelatedPassages client={client} id={id} close={close} onNavigate={onNavigate} />
    : <ActionForm client={client} job={job} id={id} close={close} />;
}

function ActionForm({ client, job, id, close }: Omit<ActionProps, "job"> & { job: Exclude<Job, "recall"> }) {
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState("unchanged");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [preview, setPreview] = useState("");
  const [undo, setUndo] = useState<string>();
  const input = (): JSONValue => {
    switch (job) {
      case "update_rows": {
        const rows: unknown = JSON.parse(text);
        if (!Array.isArray(rows) || !rows.length) throw new Error("Provide an array of rows.");
        return { rows };
      }
      case "update_run": return { id, ...(status === "unchanged" ? {} : { status }), ...(text ? { result: text } : {}) };
      case "person_context": return { person: id };
      case "add_log": return { title, text, about: [id] };
      case "notify_user": return { body: text, page_id: id };
    }
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const check = job === "update_rows" && !preview && !undo;
      const r = await client.workspaceJob(job, undo ? {} : input(), undo ? { undo } : { preview: check });
      if (r.isError) setError(r.text);
      else if (check) {
        if (r.text) setPreview(r.text);
        else setError("No changes to apply. Check row IDs, fields and values.");
      } else {
        setResult(r.text || "Done");
        setUndo(r.undo);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Action failed"); }
    finally { setBusy(false); }
  };
  const read = job === "person_context";
  const label = undo ? "Undo" : read ? "Show" : job === "update_rows" && !preview ? "Preview" : "Apply";
  return <BasedDialog open form onSubmit={() => { if (!result) void submit(); }} title={jobs[job]} onClose={close} busy={busy} actions={<>
    <BasedButton label="Close" variant="ghost" onClick={close} disabled={busy} />
    {(!result || undo) && <BasedButton label={label} keys={undo ? undefined : "Mod+Enter"} variant="primary" busy={busy} onClick={() => void submit()} />}
  </>}>
    {result ? <pre tabIndex={0}>{result}</pre> : <>
      {job === "add_log" && <BasedField autoFocus label="Title" value={title} onChange={setTitle} />}
      {job === "update_run" && <BasedPicker label="Status" value={status} options={["unchanged", "running", "needsYou", "done", "failed"].map(id => ({ id, label: id }))} onChange={setStatus} />}
      {job === "person_context" ? <p className="t-desc">Show contact history and related records for this person.</p> :
        <BasedTextArea autoFocus={job !== "add_log"} label={job === "update_rows" ? "Rows (JSON array, up to 200)" : job === "update_run" ? "Replacement result (optional)" : "Text"}
          value={text} disabled={busy} onChange={value => { setText(value); setPreview(""); }}
          placeholder={job === "update_rows" ? JSON.stringify([{ id, title: "New title", values: { Status: "Done" } }]) : ""} />}
      {preview && <ChangePreview text={preview} />}
    </>}
    {error && <p role="alert">{error}</p>}
  </BasedDialog>;
}

export function JobMenu({ client, type, id }: { client: StoreClient; type: "page" | "person"; id: string }) {
  const [job, setJob] = useState<Job>();
  const items = jobsFor(type, false).map(name => ({ label: jobs[name] + "…", onSelect: () => setJob(name) }));
  return <>
    {items.length === 1 ? <BasedButton label={items[0]!.label} onClick={items[0]!.onSelect} /> :
      <BasedMenu label="Actions" variant="ghost" items={items} />}
    {job && <WorkspaceAction key={id} job={job} id={id} client={client} close={() => setJob(undefined)} />}
  </>;
}
