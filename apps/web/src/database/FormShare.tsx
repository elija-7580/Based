// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// „Share form“: öffentlicher Link zu einem Formular. Der Link liegt nur am Server (apps/server/src/form-routes.ts), hier
// steht, was er gerade sagt. Kein Fenster: der Bereich klappt unter der Kopfzeile des Formulars auf.
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm, BasedField } from "@based/ui/astryx";
import { copyText } from "../shell/copyText.js";
import { isGuest } from "../shell/guest.js";
import { joinTarget } from "../shell/join.js";
import { routeToHash } from "../shell/router.js";
import { syncConfig } from "../shell/storage.js";
import type { SyncConfig } from "../worker/protocol.js";

interface Status {
  configured: boolean;
  state: "open" | "gone" | "locked" | "empty";
  link?: { url: string; responses: number };
}

async function owner(server: SyncConfig, viewID: string, method: "GET" | "POST" | "DELETE"): Promise<Status> {
  const config = joinTarget(server);
  const response = await fetch(`${config.url}/forms/v1/links/${encodeURIComponent(viewID)}`, {
    method, signal: AbortSignal.timeout(30_000), redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", credentials: "omit",
    headers: { Authorization: "Bearer " + config.token },
  }).catch(() => { throw new Error("Server unavailable. Check the connection and try again."); });
  if (response.status === 401 || response.status === 403) throw new Error("Connect as the workspace owner to share forms.");
  if (response.status === 404) throw new Error("Update your Based server to share forms.");
  // 409: der Server nimmt gerade nichts an und sagt in `state`, warum.
  if (!response.ok && response.status !== 409) throw new Error("The server could not change this link. Try again.");
  return response.json() as Promise<Status>;
}

const WHY: Record<Exclude<Status["state"], "open">, string> = {
  gone: "This form has not reached your server yet. It can be shared as soon as it has synced.",
  locked: "This database is locked, so the form accepts no responses.",
  empty: "Add at least one question first.",
};

export function FormShare({ viewID }: { viewID: string }) {
  const saved = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const server = isGuest() ? undefined : saved;
  // Eine Adresse oder laufende Anfrage gilt nie für ein anderes Formular oder einen anderen Workspace.
  return (
    <section className="db-form-share" aria-label="Share form" data-testid="form-share">
      {server ? <Panel key={`${server.url} ${viewID}`} server={server} viewID={viewID} />
        : <div className="db-form-share-row"><span className="t-desc">Sharing needs a Based server.</span><BasedButton label="Open settings" onClick={() => { location.hash = routeToHash({ name: "settings", page: "sync" }); }} /></div>}
    </section>
  );
}

function Panel({ server, viewID }: { server: SyncConfig; viewID: string }) {
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  // Eben angelegt: das Formular ist noch unterwegs zum Server. Danach nachsehen, mit wachsendem Abstand und nicht ewig.
  const [tries, setTries] = useState(0);
  const waiting = status?.state === "gone" && tries < 6;
  useEffect(() => {
    let active = true;
    const load = () => void owner(server, viewID, "GET")
      .then((s) => { if (active) { setStatus(s); setError(""); setTries((n) => n + 1); } })
      .catch((e: Error) => { if (active) setError(e.message); });
    if (tries === 0) { load(); return () => { active = false; }; }
    const timer = waiting ? setTimeout(load, 1000 * 2 ** (tries - 1)) : undefined;
    return () => { active = false; clearTimeout(timer); };
  }, [server, viewID, tries, waiting]);

  const change = async (method: "POST" | "DELETE") => {
    if (busy) return;
    setBusy(true); setError(""); setNote("");
    try {
      const next = await owner(server, viewID, method);
      setStatus(next);
      if (method === "DELETE") setNote("The link no longer works.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not change the link."); }
    finally { setBusy(false); }
  };
  const link = status?.link;
  const copy = async () => { if (link) setNote(await copyText(link.url) ? "Link copied." : "Select the link and copy it."); };

  return <>
    {link && status ? <>
      <BasedField label="Public link" value={link.url} readOnly />
      <div className="db-form-share-row">
        <BasedButton label="Copy link" variant="primary" onClick={() => void copy()} />
        <BasedButton label="Open" onClick={() => window.open(link.url, "_blank", "noopener,noreferrer")} />
        <BasedButton label="Stop sharing" variant="ghost" disabled={busy} onClick={() => setAsking(true)} />
      </div>
      <span className="t-desc">{link.responses ? `${link.responses.toLocaleString("en-US")} ${link.responses === 1 ? "response" : "responses"} through this link. ` : ""}{status.state === "open"
        ? "Anyone with the link can answer without an account. They never see the responses."
        : `The link is closed for now. ${status.state === "gone" ? "The form is not on your server." : WHY[status.state]}`}</span>
    </> : status && !status.configured ? <span className="t-desc">Your server has no public address yet. Set BASED_SHARE_URL on it to the HTTPS address people can reach.</span>
      : status && status.state !== "open" ? <span className="t-desc" role="status">{WHY[status.state]}</span>
        : status ? <>
          {/* Auch Titel und Auswahlwerte können interne Namen tragen. */}
          <span className="t-desc">Anyone with the link can answer without an account. They see the title, questions and options, never the responses.</span>
          <div className="db-form-share-row"><BasedButton label="Create link" variant="primary" disabled={busy} onClick={() => void change("POST")} /></div>
        </> : error ? null : <span className="t-desc" role="status">Checking your server…</span>}
    {error ? <span className="t-desc" role="alert">{error}</span> : null}
    {note ? <span className="t-desc" role="status">{note}</span> : null}
    <BasedConfirm open={asking} onClose={() => setAsking(false)} title="Stop sharing this form?"
      description="The link stops working for everyone. Responses you already have stay. Sharing again creates a new link." actionLabel="Stop sharing" onConfirm={() => change("DELETE")} />
  </>;
}
