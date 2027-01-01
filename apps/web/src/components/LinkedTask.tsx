// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { DueState } from "@based/brain/home";
import { mailTaskSet } from "@based/brain/mail";
import { TASK_PRIORITIES } from "@based/core";
import { parseDay } from "../home/milestoneDay.js";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedFormDialog, BasedInlineForm, BasedField, BasedPicker, BasedLinkRow } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { pushOpenLinks } from "../shell/openLinks.js";
import { readDeadline } from "../shell/readDeadline.js";
import { linkOf } from "../shell/objects.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { StoreClient } from "../worker/client.js";

type TaskLink = { id: string; title: string };
interface MailTasks {
  linked: TaskLink[];
  linkExisting(): void;
  task(title: string, taskSet: string, fields?: import("../mail/store.js").MailTaskFields): Promise<string>;
  taskTitle?: string | undefined;
}

function ExistingTask({ client, task, open }: { client: StoreClient; task: TaskLink; open(): void }) {
  const [state, setState] = useState<DueState | null>();
  useEffect(() => {
    let live = true;
    void readDeadline(client.agents<DueState | null>({ op: "taskState", rowID: task.id }))
      .then(s => { if (live) setState(s); }, () => { if (live) setState(null); });
    return () => { live = false; };
  }, [client, task]);
  return <BasedLinkRow label={state?.title ?? task.title} onClick={open}
    icon={state ? <StatusCircle state={state.done ? "done" : "open"} /> : null}
    meta={state ? (state.done ? "Done" : "Open") : (state === null ? "Status unavailable" : "Checking…")} />;
}

export const LinkedTask = guarded("LinkedTask", LinkedTaskDialog);
/** Mail links belong to the account and conversation. Never infer identity from a shared subject. */
function LinkedTaskDialog({ client, id, close, mail, inline }: {
  client: StoreClient; id: string; close: () => void; inline?: boolean; mail?: MailTasks | undefined;
}) {
  const [title, setTitle] = useState(mail?.taskTitle ?? "");
  const [date, setDate] = useState("");
  const [priority, setPriority] = useState("");
  const due = parseDay(date);
  const invalidDate = !!date.trim() && !due;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [created, setCreated] = useState("");
  const [reviewed, setReviewed] = useState<string>();
  const taskSet = mail ? mailTaskSet(id, mail.linked.map(t => t.id)) : "";
  const review = mail && !created && !busy && mail.linked.length > 0 && reviewed !== taskSet;
  const open = (rowID: string) => { close(); pushOpenLinks([linkOf({ type: "task", id: rowID })]); };
  async function submit() {
    if (invalidDate || !title.trim() || saving.current || created || review) return;
    saving.current = true;
    setError("");
    setBusy(true);
    try {
      const row = mail
        ? await mail.task(title.trim(), taskSet, { ...(due ? { due } : {}), ...(priority ? { priority } : {}) })
        : await client.command<string>({ op: "linkedTask", from: id, title });
      setCreated(row);
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) {
      saving.current = false;
      setError(e instanceof Error ? e.message : "Couldn’t save. Try again.");
      if (mail) window.dispatchEvent(new Event("based:relations-changed"));
    } finally { setBusy(false); }
  }
  const Frame = inline ? BasedInlineForm : BasedFormDialog;
  if (review) return <Frame onClose={close} title="Already linked to this conversation" actions={<>
    <BasedButton label="Cancel" variant="ghost" onClick={close} />
    <BasedButton label="Create another task" onClick={() => { setError(""); setReviewed(taskSet); }} />
  </>}>
    {mail.linked.map(task => <ExistingTask key={task.id} client={client} task={task} open={() => open(task.id)} />)}
  </Frame>;
  return <Frame onClose={close} busy={busy} title={created ? "Task linked" : "Create linked task"}
    onSubmit={() => void submit()} actions={<>
      <BasedButton label={created ? "Done" : "Cancel"} variant="ghost" onClick={close} disabled={busy} />
      {mail && !created && !date && !priority && title === (mail.taskTitle ?? "") &&
        <BasedButton label="Link instead…" variant="ghost" onClick={mail.linkExisting} disabled={busy} />}
      {created ? <BasedButton label="Open task" onClick={() => open(created)} /> :
        <BasedButton label="Create" keys="Enter" variant="primary" busy={busy} disabled={invalidDate || !title.trim()} onClick={() => void submit()} />}
    </>}>
    {created ? <p role="status">{title}</p> : <>
      <BasedField label="Task title" onEnter={() => void submit()} autoFocus value={title} onChange={setTitle} disabled={busy} error={error} />
      {mail && <>
        <BasedField label="Due date" placeholder="YYYY-MM-DD" value={date} onChange={setDate} disabled={busy}
          onEnter={() => void submit()} error={invalidDate ? "Enter a valid date (YYYY-MM-DD)." : ""} />
        <BasedPicker label="Priority" options={[{ id: "", label: "None" }, ...TASK_PRIORITIES.map(({ name }) => ({ id: name, label: name }))]}
          value={priority} onChange={setPriority} disabled={busy} />
      </>}
    </>}
  </Frame>;
}
