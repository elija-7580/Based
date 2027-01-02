// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Offene Kommentare aus Notion (#900): Auswahl und Stand im Import-Dialog. Der Ablauf liegt in worker/notionCommentsClient.ts.
import { notionCommentsReport, type NotionCommentScope } from "@based/core";
import { BasedButton, BasedCheck } from "@based/ui/astryx";
import { useState, useSyncExternalStore } from "react";
import { describeNotionError, notionBaseURL, notionTestRate, notionToken, notionTransport } from "../shell/notionTransport.js";
import type { StoreClient } from "../worker/client.js";
import { notionComments } from "../worker/notionCommentsClient.js";

export function CommentsOption({ scope, onChange }: { scope: NotionCommentScope | undefined; onChange: (s: NotionCommentScope | undefined) => void }) {
  return <>
    <BasedCheck label="Open comments" description="Read after the pages, one request per page. The integration needs the “Read comments” capability."
      checked={scope !== undefined} onChange={(on) => onChange(on ? "pages" : undefined)} />
    {scope ? <BasedCheck label="Also comments on text passages" description="One more request per text block. Much slower for large workspaces."
      checked={scope === "blocks"} onChange={(on) => onChange(on ? "blocks" : "pages")} /> : null}
  </>;
}

/** Stand der Kommentare, solange es einen gibt. `token`: gerade eingegeben, sonst gilt der gespeicherte. */
export function CommentsStatusNote({ client, token }: { client: StoreClient; token?: string | undefined }) {
  const status = useSyncExternalStore(notionComments.subscribe, notionComments.getStatus);
  const [needsToken, setNeedsToken] = useState(false);
  if (status.k === "idle") return null;
  const s = status.state, done = s ? s.total - s.todo.length : 0;
  const resume = async () => {
    const t = token?.trim() || ((await notionToken.get()) ?? "");
    setNeedsToken(!t);
    if (!t) return;
    await notionComments.start({ client, token: t, transport: await notionTransport(), baseURL: notionBaseURL(), requestsPerSecond: notionTestRate() });
  };
  if (status.k === "running") return <div className="hybrid-note" data-testid="notion-comments" data-state="running">
    <p className="t-desc" role="status"><strong>Reading comments.</strong> {s ? `${done.toLocaleString("en-US")} of ${s.total.toLocaleString("en-US")} pages checked.` : ""} {status.unsaved ? "You can close this, but keep Based open until it’s done: There’s no room on this device to remember what’s left." : "You can close this and keep working."}</p>
    <BasedButton label="Pause" variant="ghost" onClick={() => notionComments.pause()} />
  </div>;
  return <div className="dialog-report" role={status.k === "error" ? "alert" : "status"} data-testid="notion-comments" data-state={status.k}>
    <div className="t-meta">{status.k === "done" ? "Comments" : status.k === "blocked" ? "Comments need permission" : "Comments aren’t finished"}</div>
    {status.k === "error" ? <p className="dialog-error">{describeNotionError(status.error, { customBase: notionBaseURL() !== undefined })}</p> : null}
    {s ? <ul className="t-desc">{notionCommentsReport(s).map((line) => <li key={line}>{line}</li>)}</ul> : null}
    {status.unsaved && status.k !== "done" ? <p className="t-desc">There’s no room on this device to remember what’s left. Continue before you close Based.</p> : null}
    {needsToken ? <p className="dialog-error" role="alert">No integration token is saved on this device. Enter it under “Import from Notion”, then continue the comments there.</p> : null}
    <div className="dialog-actions">
      <BasedButton label={status.k === "done" ? "Hide" : "Skip comments"} variant="ghost" onClick={() => notionComments.dismiss()} />
      {status.k !== "done" && s ? <BasedButton label="Continue comments" variant="secondary" onClick={() => void resume()} /> : null}
    </div>
  </div>;
}
