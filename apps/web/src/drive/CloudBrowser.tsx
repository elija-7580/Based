// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { driveIndex, driveParent, drivePath, driveTrashed, formatBytes, type DriveFile } from "@based/core";
import { BasedButton, BasedChip, BasedConfirm, BasedEmpty, BasedField, BasedLinkRow, BasedPicker, BasedShowMore } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { showMessage } from "../shell/prompts.js";
import { copyText } from "../shell/copyText.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { sharedAccounts } from "../connections/shared.js";
import { SHARE_LABEL, ShareCheck, useShare } from "../connections/ShareCheck.js";
import { cloudAccount, connectKDrive, disconnectKDrive, googleFolderName, kDriveStatus, listCloudFiles, readCloudFile, setKDriveAgents, setKDriveChat, shareKDrive, uploadCloudFile, type KDriveStatus } from "./cloud.js";
import { driveSources, pathSegments, type CloudEntry, type CloudList, type DriveSource } from "./cloudTypes.js";
import { ComputerAccessPanel } from "./ComputerAccessPanel.js";
import { folderServer, folderHost, computerRoots, listComputer, readComputer, saveComputer, type ComputerServer } from "./computer.js";
import { syncConfig } from "../shell/storage.js";
import { isGuest } from "../shell/guest.js";
import { isTauri } from "../desktop.js";
import { localServer } from "../desktop/localServer.js";
import { CloudFoldersGroup } from "../desktop/CloudFoldersGroup.js";
import { fromSwift } from "../shell/format.js";
import { DriveSidebar, StoragePicker } from "./DriveSidebar.js";
import { GoogleAccessPanel } from "./GoogleAccessPanel.js";
import type { DriveRoute } from "./route.js";

interface Props {
  client: StoreClient; state: ShellState; route: DriveRoute; source: DriveSource;
  onNavigate: (route: Route) => void; onLibrary?: () => void;
  google?: { connected: boolean; onOpen: () => void };
}
/** Wer das Drive in Based gerade nutzen darf, als Satz. */
const kDriveUse = ({ allowChat, server, agents }: KDriveStatus): string => {
  const agent = "Agents can read files. They ask you before they create or change one, and cannot delete any.";
  const chat = "General chat can list and read files on this drive.";
  const parts = [...(server ? ["On all your devices."] : []), ...(allowChat ? [chat] : []), ...(agents ? [agent] : [])];
  return (allowChat || agents ? parts : [...parts, "Only you can browse this drive in Based."]).join(" ");
};
const problem = (err: unknown) => err instanceof Error ? err.message : "The storage service is unavailable.";

export function CloudBrowser(props: Props) {
  if (props.source !== "computer") return <StorageBrowser {...props} />;
  return <ComputerBrowser {...props} />;
}

function ComputerBrowser(props: Props) {
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const mac = localServer();
  const local = useSyncExternalStore(mac.subscribe, mac.getState);
  const explicit = props.route.thisMac === true;
  const desktop = isTauri() && !isGuest() && props.state.ready && props.state.status.state !== "readonly";
  if (explicit && !desktop) return <BasedEmpty title="This Mac is unavailable" description="Open this folder in the Mac app as the workspace owner."
    action={{ label: "Computer folders", onClick: () => props.onNavigate({ name: "drive", source: "computer" }) }} />;
  const remote = !explicit && !!sync?.url;
  const host = remote ? folderHost(sync.url) : desktop ? "This Mac" : local.url ? folderHost(local.url) : "No device connected";
  return <StorageBrowser {...props} key={explicit ? "mac" : remote ? "sync" : "active"} device={{ desktop, remote, host, sync: !!sync?.url, count: local.cloudFolders.length }}
    binding={remote ? sync : local.cloudFolders} status={remote ? undefined : local.status} />;
}

type Device = { desktop: boolean; remote: boolean; host: string; sync: boolean; count: number };

function StorageBrowser(props: Props & { device?: Device; binding?: unknown; status?: string | undefined }) {
  const { source, state, route, onNavigate, onLibrary, google, device } = props;
  const [manage, setManage] = useState(false);
  const local = device?.desktop && !device.remote;
  const goDevice = (thisMac: boolean) => onNavigate({ name: "drive", source: "computer", ...(thisMac ? { thisMac } : {}) });
  const [trail, setTrail] = useState<CloudEntry[]>([]);
  const folder = route.cloudFolder;
  useEffect(() => { setTrail([]); setLost(undefined); }, [props.binding, props.status]);
  const known = trail.findIndex((entry) => entry.id === folder);
  // Direkt geöffnet (Lesezeichen, Neuladen, Einstellungen): der Weg wird nachgeschlagen, bis dahin gibt es kein Ziel (E9-026).
  const [lost, setLost] = useState<string>();
  const current = !folder ? [] : known < 0 ? [{ id: folder, name: "Folder", folder: true }] : trail.slice(0, known + 1);
  const unnamed = !!folder && known < 0 && lost !== folder;
  useEffect(() => {
    if (!folder || known >= 0) return;
    let alive = true;
    void trailOf(props.client, source, folder, route.thisMac).then((found) => { if (alive) setTrail(found); }, () => { if (alive) setLost(folder); });
    return () => { alive = false; };
  }, [props.client, source, folder, known, route.thisMac, props.binding, props.status]);
  const go = (id?: string) => onNavigate({ name: "drive", source, ...(route.thisMac ? { thisMac: true } : {}), ...(id ? { cloudFolder: id } : {}) });
  return <div className="content drive" data-testid="drive-screen">
    <DriveSidebar snap={state.drive} route={route} onNavigate={onNavigate} onLibrary={onLibrary} google={google} />
    <div className="column drive-column">
      <AreaActions><StoragePicker route={route} onNavigate={onNavigate} google={google} /></AreaActions>
      {current.length > 0 && <nav className="drive-path" aria-label="Folder path">
        <BasedButton label={driveSources[source]} variant="ghost" onClick={() => go()} />
        {current.map((f, i) => <span key={f.id} className="drive-crumb">
          <Icon name="forward" size={16} />
          {i === current.length - 1 ? <span className="drive-here" aria-current="page">{f.name}</span> :
            <BasedButton label={f.name} variant="ghost" onClick={() => go(f.id)} />}
        </span>)}
      </nav>}
      {device && <>
        <div className="drive-bar">
          <span className="t-desc">{device.remote ? "Sync server · " : "Computer folders · "}{device.host}</span>
          {device.desktop && device.remote && <BasedButton label="Browse this Mac" onClick={() => goDevice(true)} />}
          {local && route.thisMac && device.sync && <BasedButton label="Browse sync server" onClick={() => goDevice(false)} />}
          {local && <BasedButton label={manage ? "Close folder settings" : "Choose folders"} onClick={() => setManage(!manage)} />}
        </div>
        {device.desktop && device.remote && <p className="t-desc">Folders shared on this Mac appear under “Browse this Mac”.</p>}
        {local && manage && <CloudFoldersGroup client={props.client} />}
      </>}
      <CloudFolder key={folder ?? ""} {...props} into={current.at(-1)?.name ?? driveSources[source]} unnamed={unnamed}
        at={[driveSources[source], ...current.map((f) => f.name)].join(" / ")}
        open={(item) => { setTrail([...current, item]); go(item.id); }} />
    </div>
  </div>;
}

/** Der Weg zu einem Ordner, von oben nach unten. Bei Google steht nur der Ordner selbst fest (er kann an mehreren Stellen liegen). */
async function trailOf(client: StoreClient, source: DriveSource, folder: string, thisMac?: boolean): Promise<CloudEntry[]> {
  if (source === "google") return [{ id: folder, name: await googleFolderName(client, folder), folder: true }];
  const parts = pathSegments(folder);
  const root = source === "computer" ? (await computerRoots(await folderServer(thisMac))).find((r) => r.id === parts[0]) : undefined;
  if (source === "computer" && !root) throw new Error("The file or folder is no longer available.");
  return parts.map((name, i) => ({ id: parts.slice(0, i + 1).join("/"), name: i === 0 && root ? root.name : name, folder: true }));
}

function CloudFolder({ client, state, source, route, onNavigate, google, open, into, at, unnamed, device, binding, status }: Props & { device?: Device; binding?: unknown; status?: string | undefined; open: (item: CloudEntry) => void; into: string; /** Der Weg für die Rückfrage. */ at: string; unnamed: boolean }) {
  const folder = route.cloudFolder;
  const [directory, setDirectory] = useState<CloudList>();
  const [version, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [query, setQuery] = useState("");
  const [selected, setPicked] = useState<CloudEntry>();
  /** Zählt jede Wahl: was für eine frühere Datei fertig wird, springt nicht mehr hin (E9-025). */
  const choice = useRef(0);
  const select = (entry?: CloudEntry) => { choice.current++; setPicked(entry); };
  const [account, setAccount] = useState<KDriveStatus>();
  const shared = sharedAccounts();
  const server = useSyncExternalStore(shared.subscribe, shared.getState);
  const [leaving, setLeaving] = useState(false);
  const [confirm, setConfirm] = useState<{ name: string; from?: string; run: () => Promise<void> }>();
  const [copy, setCopy] = useState("");
  // Wem der gezeigte Ordner gehört. Ein Upload oder eine Kopie geht nur dorthin, auch wenn inzwischen umgemeldet wurde.
  const [origin, setOrigin] = useState<{ account?: string; server?: ComputerServer }>({});
  const picker = useRef<HTMLInputElement>(null);
  const writable = state.ready && state.status.state !== "readonly";
  const computer = source === "computer";
  const retry = () => { select(undefined); refresh((n) => n + 1); };
  const ix = computer && state.drive && driveIndex(state.drive);
  const files = ix && state.drive ? state.drive.files.filter((f) => !driveTrashed(ix, f)) : [];
  useEffect(() => {
    let alive = true;
    setError(undefined);
    setLoading(true);
    setDirectory(undefined);
    if (source === "computer") {
      setPicked(undefined);
      setConfirm(undefined);
      setCopy("");
    }
    const abort = new AbortController();
    const load = async () => {
      if (source === "google" && !google) return;
      // Kopfzeile, Liste und Ziel gehören zu demselben Konto: gebunden wird schon an den ersten Stand (E9-003).
      let first: string | undefined;
      if (source === "kdrive") {
        const status = await kDriveStatus();
        if (alive) setAccount(status);
        if (!status) return;
        first = status.key;
      }
      const server = source === "computer" ? await folderServer(route.thisMac) : undefined;
      if (source === "computer" && !server) throw new Error("No device connected. Start the Mac server or connect in Sync & server.");
      const before = source === "computer" ? undefined : first ?? await cloudAccount(client, source);
      const page = source === "computer" ? await listComputer(folder, server, abort.signal) : await listCloudFiles(client, source, folder);
      const account = source === "computer" ? undefined : await cloudAccount(client, source);
      // Umgemeldet, während die Liste kam: dann ist offen, wessen Ordner das ist.
      if (before && before !== account) throw new Error("The connected account changed. Refresh to see its files.");
      if (alive) { setOrigin({ ...(account ? { account } : {}), ...(server ? { server } : {}) }); setDirectory(page); }
    };
    void load().catch((e: unknown) => { if (alive) setError(problem(e)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; abort.abort(); };
  }, [client, source, folder, version, google?.connected, route.thisMac, binding, status]);

  const act = async (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setNote(undefined); setError(undefined);
    try { await f(); } catch (e) {
      if (here.current) setError(problem(e));
      else void showMessage(problem(e), { title: driveSources[source] });
    }
    finally { setBusy(false); }
  };
  // Eine Kopie kann eine Minute dauern: Wer inzwischen woanders ist, bleibt dort und findet sie in My Drive.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const importCopy = async (entry: CloudEntry) => {
    const mine = choice.current;
    const file = source === "computer" ? await readComputer(entry, origin.server) : await readCloudFile(client, source, entry, { account: origin.account ?? "" });
    const asset = await client.assetPut(file.name, await file.arrayBuffer(), file.type || undefined);
    const item = await client.drive<{ id: string }>({ op: "addFile", asset: { ...asset } });
    if (here.current && mine === choice.current) onNavigate({ name: "drive", file: item.id });
    else if (here.current) setNote(`Imported “${entry.name}” to My Drive.`);
  };
  const savePage = async (entry: CloudEntry) => {
    if (!entry.url) return;
    const mine = choice.current;
    const url = entry.url.replaceAll("(", "%28").replaceAll(")", "%29");
    const res = await client.chatTool("create_page", { title: entry.name, markdown: "[Open in " + driveSources[source] + "](" + url + ")" });
    const id = /\(id: ([^)]+)\)/.exec(res.text)?.[1];
    if (res.isError || !id) throw new Error("Could not save this link as a page.");
    if (here.current && mine === choice.current) onNavigate({ name: "page", id });
    else if (here.current) setNote(`Saved the link to “${entry.name}” as a page.`);
  };

  if (!loading && source === "kdrive" && !account) return <KDriveSetup onDone={() => {
    if (folder) onNavigate({ name: "drive", source });
    else retry();
  }} />;
  if (!loading && source === "google" && !google) return <BasedEmpty title="Google Drive is disabled"
    description="Enable AI connections in Settings to use your Google Drive connection." icon={<Icon name="drive" />}
    action={{ label: "Settings", onClick: () => onNavigate({ name: "settings", page: "agents" }) }} />;
  const entries = directory?.entries.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const picked = files.find((f) => f.id === copy);
  // Gleiche Namen gibt es in mehreren Ordnern: der Weg steht dabei, im selben Ordner auch Größe und Tag (E9-006).
  const folderKey = (f: DriveFile) => (ix ? driveParent(ix.byID, f) : undefined);
  const folderOf = (f: DriveFile) => ["My Drive", ...(ix ? drivePath(ix, driveParent(ix.byID, f)).map((x) => x.name) : [])].join(" / ");
  const whereabouts = (f: DriveFile) => {
    const twin = files.some((x) => x.id !== f.id && x.name === f.name && folderKey(x) === folderKey(f));
    return folderOf(f) + (twin ? ` · ${[typeof f.asset.size === "number" ? formatBytes(f.asset.size) : "", "added " + fromSwift(f.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" })].filter(Boolean).join(", ")}` : "");
  };
  return <>
    <div className="drive-bar">
      {directory && !computer && writable && <BasedButton label="Upload" icon={<Icon name="plus" size={16} />} disabled={busy || unnamed} onClick={() => picker.current?.click()} />}
      <input type="file" hidden ref={picker} onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file && source !== "computer") setConfirm({ name: file.name, run: async () => {
          await uploadCloudFile(client, source, file, folder, { account: origin.account ?? "" });
          setNote("Uploaded " + file.name); retry();
        } });
      }} />
      <BasedButton label="Refresh" variant="ghost" disabled={busy || loading} onClick={retry} />
      {source === "google" && <BasedButton label="Connections" variant="ghost" onClick={() => onNavigate({ name: "connections" })} />}
      {source === "google" && writable && directory && <GoogleAccessPanel client={client} folderID={folder} folderName={into} />}
      {source === "kdrive" && account && <>
        <BasedChip label="Chat read access" pressed={account.allowChat} disabled={busy || (account.server && !server.manage)}
          onChange={(on) => void act(async () => { await setKDriveChat(on); setAccount({ ...account, allowChat: on }); })} />
        {account.server && <BasedChip label="Let agents use it" pressed={account.agents} disabled={busy || !server.manage}
          onChange={(on) => void act(async () => { await setKDriveAgents(on); setAccount({ ...account, agents: on }); })} />}
        {!account.server && server.available && server.manage && server.kdrive === null && <BasedButton label={SHARE_LABEL} variant="ghost" disabled={busy}
          onClick={() => void act(async () => { await shareKDrive(); retry(); })} />}
        <BasedButton label="Disconnect" variant="ghost" disabled={busy} onClick={() => {
          if (account.server) setLeaving(true);
          else void act(async () => { await disconnectKDrive(false); retry(); });
        }} />
      </>}
      {computer && !(route.thisMac && device?.sync) && !folder && writable && !!directory?.entries.length && <ComputerAccessPanel client={client} />}
      {computer && <BasedButton label="Sync & server" variant="ghost" onClick={() => onNavigate({ name: "settings", page: "sync-advanced" })} />}
      {!!directory?.entries.length && <div className="drive-search">
        <BasedField label="Filter loaded files" type="search" labelHidden value={query} onChange={setQuery} placeholder="Filter loaded files" />
      </div>}
    </div>
    {source === "kdrive" && account && <p className="t-desc">kDrive {account.driveID} · {kDriveUse(account)}</p>}
    {computer && !(route.thisMac && device?.sync) && folder && directory && writable && files.length > 0 && <div className="drive-bar">
      <BasedPicker label="From My Drive" value={copy} options={[{ id: "", label: "Choose file" }, ...files.map((f) => ({ id: f.id, label: f.name, description: whereabouts(f) }))]} onChange={setCopy} />
      <BasedButton label="Save a copy here" disabled={!picked || busy || unnamed} onClick={() => {
        if (picked) setConfirm({ name: picked.name, from: whereabouts(picked), run: async () => {
          await saveComputer(folder, picked.name, picked.asset.id, origin.server); setNote("Saved " + picked.name); retry();
        } });
      }} />
    </div>}
    {(loading || busy) && <p role="status" className="t-desc">{loading ? "Loading storage…" : "Working…"}</p>}
    {error && <p role="alert" className="t-desc">{error}</p>}
    {note && <p role="status" className="t-desc">{note}</p>}
    {directory && !entries.length && <p className="t-desc">{query ? "No matches in the loaded files." :
      computer && !folder ? device?.desktop && !device.remote ? (device.count ? "Shared folders are unavailable. Check Finder downloads and file permissions, then refresh." : "No folders shared yet. Choose folders on this Mac.") : "No folders shared on this server. Choose folders on the Mac running it." : "This folder is empty."}</p>}
    {selected && <section className="cloud-file" aria-label="Selected file">
      <strong>{selected.name}</strong>
      <div className="drive-bar">
        {writable && <BasedButton label="Import a copy" disabled={busy} onClick={() => void act(() => importCopy(selected))} />}
        {selected.url && <>
          <BasedButton label="Copy link" disabled={busy} onClick={() => void act(async () => {
            if (!await copyText(selected.url!)) throw new Error("Could not copy the link.");
            setNote("Link copied. Paste it into a page.");
          })} />
          {writable && <BasedButton label="Save link as page" disabled={busy} onClick={() => void act(() => savePage(selected))} />}
          <a className="t-desc" target="_blank" rel="noreferrer" href={selected.url}>Open original</a>
        </>}
        <BasedButton label="Close" variant="ghost" onClick={() => select(undefined)} />
      </div>
      <p className="t-desc">{selected.url ? "A link keeps the original access settings. " : ""}Import stores a separate copy in My Drive.</p>
    </section>}
    <div className="cloud-entries" aria-label="Files and folders">
      <BasedShowMore items={entries} limit={30} noun="entries">
        {(shown) => shown.map((entry) => <BasedLinkRow key={entry.id} label={entry.name} testID="cloud-entry"
          icon={<Icon name={entry.folder ? "folder" : "page"} size={16} />}
          meta={entry.folder ? "Folder" : entry.size === undefined ? "File" : formatBytes(entry.size)}
          onClick={() => entry.folder ? open(entry) : select(entry)} />)}
      </BasedShowMore>
    </div>
    {directory?.more && source !== "computer" && <BasedButton label="Load more" disabled={busy} onClick={() => void act(async () => {
      const page = await listCloudFiles(client, source, folder, directory.more, { account: origin.account ?? "" });
      setDirectory({ entries: [...directory.entries, ...page.entries], more: page.more });
    })} />}
    {directory?.truncated && <p className="t-desc">Only the first 1,000 entries are available. Open a smaller folder to see more.</p>}
    <BasedConfirm open={!!confirm} onClose={() => setConfirm(undefined)} title="Save an external copy?"
      description={confirm ? "Copy “" + confirm.name + "”" + (confirm.from ? " (" + confirm.from + ")" : "") + " to “" + at + "”? Anyone with access to that folder may see the file." : ""}
      actionLabel="Save copy" danger={false} busy={busy} onConfirm={() => confirm && act(confirm.run)} />
    <BasedConfirm open={leaving} onClose={() => setLeaving(false)} title="Disconnect kDrive?"
      description={`This removes the sign-in for kDrive ${account?.driveID ?? ""} (${account?.email ?? ""}) on all your devices and for your agents. Your files stay in kDrive.`}
      actionLabel="Disconnect" busy={busy} onConfirm={() => act(async () => { 
        const other = await disconnectKDrive(true, account?.key);
        retry();
        if (other) setNote("Disconnected. This device has its own kDrive sign-in, which is used again.");
      })} />
  </>;
}

function KDriveSetup({ onDone }: { onDone: () => void }) {
  const [driveID, setID] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const shared = sharedAccounts();
  const share = useShare(useSyncExternalStore(shared.subscribe, shared.getState).kdrive !== undefined);
  const save = async () => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      await connectKDrive({ driveID: driveID.trim(), email: email.trim(), password, allowChat: false }, share.on);
      setPassword(""); onDone();
    } catch (err) { setError(problem(err)); }
    finally { setBusy(false); }
  };
  return <form className="fields kdrive-setup" onSubmit={(e) => { e.preventDefault(); void save(); }}>
    <p className="t-desc">Connect a WebDAV-enabled kDrive. {share.offered ? "Access for chat and agents starts off." : "Your application password is stored encrypted on this device. Chat access starts off."}</p>
    <BasedField label="kDrive ID" value={driveID} onChange={setID} required hint="The number after /drive/ in your kDrive URL." />
    <BasedField label="Infomaniak email" type="email" value={email} onChange={setEmail} required />
    <BasedField label="Application password" type="password" value={password} onChange={setPassword} required autoComplete="off" />
    <ShareCheck share={share} disabled={busy} then="Your agents can use it once you let them." />
    {error && <p role="alert" className="t-desc">{error}</p>}
    <div className="drive-bar"><BasedButton label="Connect kDrive" variant="primary" type="submit" busy={busy} disabled={!email || !password || !driveID} /></div>
  </form>;
}
