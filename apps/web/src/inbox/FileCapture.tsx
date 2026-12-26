// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { driveIndex, driveTrashed } from "@based/core";
import type { NotificationData } from "@based/brain";
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import type { CloudSource } from "../drive/cloudTypes.js";
import { listComputer, saveComputer, type ComputerServer } from "../drive/computer.js";
import { serverAccess } from "../mail/store.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";

interface Folder { id: string; name: string }
interface Props {
  client: StoreClient;
  file: NonNullable<NotificationData["captureFile"]>;
  suggestion: NotificationData["captureSuggestion"];
}

/** Wem die gezeigten Ordner gehören. Die Kopie geht genau dorthin, auch wenn inzwischen ein anderes Konto verbunden ist. */
interface Origin { account?: string; server?: ComputerServer }
interface Listing { folders: Folder[]; origin: Origin }

const isCloud = (source: string): source is CloudSource => source === "google" || source === "kdrive";
const sameOrigin = (a: Origin, b: Origin) => a.account === b.account && a.server?.url === b.server?.url && a.server?.token === b.server?.token;

async function listFolders(client: StoreClient, source: string, folder: string): Promise<Listing> {
  if (source === "based") {
    const snap = await client.driveSnapshot();
    const ix = driveIndex(snap);
    return { folders: snap.folders.filter((f) => !driveTrashed(ix, f) && (f.folderID ?? "") === folder), origin: {} };
  }
  if (isCloud(source)) {
    const cloud = await import("../drive/cloud.js");
    const before = await cloud.cloudAccount(client, source);
    const found = await cloud.listCloudFolders(client, source, folder || undefined);
    const account = await cloud.cloudAccount(client, source);
    if (!account || (before && before !== account)) throw new Error("The connected account changed.");
    return { folders: found, origin: { account } };
  }
  const server = await serverAccess();
  const result = await listComputer(folder, server);
  return { folders: result.entries.filter((e) => e.folder).map(({ id, name }) => ({ id, name })), origin: server ? { server } : {} };
}

export function FileCapture(props: Props) {
  const [open, show] = useState(false);
  const [saved, setSaved] = useState("");
  return <>
    <BasedButton label={saved ? "Save another copy" : "File a copy"} onClick={() => show(true)} />
    {saved ? <span className="t-desc" role="status">Saved to {saved}</span> : null}
    {open ? <FileDialog {...props} close={(path) => { if (path) setSaved(path); show(false); }} /> : null}
  </>;
}

function FileDialog({ client, file, suggestion, close }: Props & { close: (path?: string) => void }) {
  const target = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [initialTarget] = useState(target);
  const [source, setSource] = useState("based");
  const [path, setPath] = useState<Folder[]>([]);
  const folder = path.at(-1)?.id ?? "";
  const [listing, setListing] = useState<Listing>();
  const children = listing?.folders;
  /** Konto, in dem der Weg begann: ein Unterordner gilt nur dort. Oben („Up one level“) beginnt er neu. */
  const start = useRef<Origin | undefined>(undefined);
  const [name, setName] = useState(suggestion?.filename || file.name);
  const filename = name.trim();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const options = [{ id: "based", label: "Based Drive" }, { id: "google", label: "Google Drive" }, { id: "kdrive", label: "Infomaniak kDrive" },
    { id: "computer", label: "Computer folders" }];
  const destination = options.find((o) => o.id === source);
  const display = [destination?.label, ...path.map((f) => f.name)].join(" / ");
  const invalid = !filename || filename.startsWith(".") || /[/\\\p{Cc}]/u.test(filename) || new TextEncoder().encode(filename).length > 255;
  const computer = source === "computer";
  const changed = computer && target !== initialTarget;
  const canSave = !invalid && children && destination && !changed && (!computer || folder);
  const matches = children?.filter((f) => f.name.toLowerCase() === suggestion?.folder?.toLowerCase());
  const suggested = matches?.length === 1 && (!computer || folder) ? matches[0] : undefined;
  useEffect(() => {
    let live = true;
    setListing(undefined);
    setError("");
    listFolders(client, source, folder).then((result) => {
      if (!live) return;
      if (folder && start.current && !sameOrigin(start.current, result.origin)) throw new Error("The connected account changed. Go up to its first folder.");
      if (!folder) start.current = result.origin;
      setListing({ ...result, folders: result.folders.sort((a, b) => a.name.localeCompare(b.name)) });
    }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Cannot read this folder."); });
    return () => { live = false; };
  }, [client, target, source, folder, attempt]);
  function navigate(next: Folder[]) {
    setListing(undefined);
    setError("");
    setPath(next);
  }
  async function save() {
    if (saving.current || !canSave || !listing) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      if (source === "based") {
        await client.drive({ op: "addFile", asset: { ...file, name: filename }, ...(folder ? { folderID: folder } : {}) });
      } else if (isCloud(source)) {
        const result = await client.assetGet(file.id);
        if (!result.ok) throw new Error(result.message);
        const cloud = await import("../drive/cloud.js");
        await cloud.uploadCloudFile(client, source, new File([result.bytes], filename, { type: file.mime ?? "application/octet-stream" }), folder || undefined, { account: listing.origin.account ?? "" });
      } else if (computer && syncConfig.get() === initialTarget) {
        await saveComputer(folder, filename, file.id, listing.origin.server);
      } else throw new Error("Reconnect this device.");
      close(display + " / " + filename);
    } catch (e) {
      setError((e instanceof Error ? e.message : "Copy not confirmed.") + " Check the destination before trying again.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <BasedDialog open title="File a copy" subtitle={file.name} busy={busy} onClose={() => { if (!saving.current) close(); }}
    actions={<><BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={() => close()} />
      <BasedButton label={source === "based" ? "Save copy" : "Upload copy"} variant="primary" busy={busy} disabled={!canSave} onClick={save} /></>}>
    <div className="capture-fields">
      {!busy ? <>
        <BasedPicker label="Destination" options={options} value={source} onChange={(id) => { if (source !== id) { setSource(id); navigate([]); } }} />
        {suggested ? <BasedButton label={"Open suggested folder · " + suggested.name} onClick={() => navigate([...path, suggested])} /> : suggestion?.folder ? <p className="t-desc">Suggested folder · {suggestion.folder}</p> : null}
        <div className="capture-tools">
          {path.length ? <BasedButton label="Up one level" variant="ghost" onClick={() => navigate(path.slice(0, -1))} /> : null}
          {children?.length ? <BasedPicker label={computer && !folder ? "Approved folders" : "Open folder"} value="" options={[{ id: "", label: computer && !folder ? "Select a folder" : "Choose a subfolder" }, ...children.map((f) => ({ id: f.id, label: f.name }))]} onChange={(id) => {
            const next = children.find((f) => f.id === id);
            if (next) navigate([...path, next]);
          }} /> : !children && !error ? <span role="status" className="t-desc">Loading folders…</span> : null}
        </div>
        <BasedField label="File name" value={name} onChange={setName} required {...(invalid ? { error: "Enter a valid file name without slashes." } : {})} />
      </> : null}
      {changed ? <span role="alert" className="t-desc">The server changed. Reopen this dialog to continue.</span> : computer && !folder && children?.length === 0 ? <span className="t-desc">Choose an iCloud Drive, Google Drive or other folder on your Mac in Settings → Sync &amp; server.</span> : null}
      <strong>{display} / {filename}</strong>
      <span className="t-desc">The original stays on its Based page.</span>
      {error ? <div role="alert" className="capture-tools"><span className="t-desc">{error}</span><BasedButton label="Reload folder" variant="ghost" onClick={() => retry(attempt + 1)} /></div> : null}
    </div>
  </BasedDialog>;
}
