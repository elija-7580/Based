// BSD-315: „Reachable from my other devices (Tailscale)“ – der lokale Server lauscht zusätzlich nur auf den
// Tailscale-Adressen dieses Rechners. Geräte koppeln per QR-Code mit eigenem, widerrufbarem Token (nie das
// Haupt-Token), Liste der Geräte mit „Revoke“. Feedback 20. 11.: Karte „Reachable from your phone“ in LocalServerSection.
import { copyText } from "../shell/copyText.js";
import { List, ListItem } from "@astryxdesign/core/List";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/Layout";
import { BasedButton, BasedConfirm, BasedField } from "@based/ui/astryx";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { relative } from "../shell/format.js";
import { localServer, pairingLink } from "./localServer.js";
import { webPairingLink } from "../shell/pairing.js";
import type { SyncConfig } from "../worker/protocol.js";

function qrDataURL(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true }));
}

export function TailnetGroup({ syncing = true }: { syncing?: boolean } = {}) {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [devices, setDevices] = useState<{ id: string; name: string; createdAt: number; lastSeenAt?: number }[]>([]);
  const running = s.status === "running";
  const load = useCallback(() => { if (running) ls.devices().then(setDevices, () => setDevices([])); }, [ls, running]);
  useEffect(load, [load]);
  const urls = s.tailnetUrls;
  const [retrying, setRetrying] = useState(false);
  return (
    <Group>
      <Switch
        label="Reachable from your phone"
        description="Through Tailscale only – never over Wi-Fi or the open internet. Each phone gets its own key, which you can revoke here."
        value={s.tailnet} onChange={(on) => { void ls.setTailnet(on); }} labelPosition="start" labelSpacing="spread" width="100%" data-testid="tailnet-switch"
      />
      {!syncing && s.tailnet && running ? <Row label="Separate workspace" hint="The phone will connect to this computer’s local server. Select it for sync above to share the workspace shown on this Mac." /> : null}
      {s.tailnet && running ? (
        urls && urls.length > 0 ? (
          <Row label="Address for your phone" hint="Your computer in Tailscale"><Value testID="tailnet-address">{urls.join(" · ")}</Value></Row>
        ) : (
          <div data-testid="tailnet-missing">
            <Row label="Tailscale isn't running" hint="Sign in to Tailscale on this computer. Retry restarts your local server.">
              <BasedButton label="Retry" busy={retrying} onClick={async () => {
                setRetrying(true);
                try { await ls.setTailnet(true); } finally { setRetrying(false); }
              }} />
            </Row>
          </div>
        )
      ) : null}
      {s.tailnet && running && urls && urls.length > 0 ? (
        <PairDevice key={urls[0]} address={urls[0]!} access={() => ls.syncConfig()} onChange={load} />
      ) : null}
      {running && devices.length > 0 ? (
        <List aria-label="Paired devices" data-testid="tailnet-devices">
          {devices.map((d) => (
            <ListItem key={d.id} label={d.name} description={d.lastSeenAt ? `Last seen ${relative(new Date(d.lastSeenAt))}` : `Paired ${relative(new Date(d.createdAt))}`}
              endContent={<BasedButton label="Revoke" variant="ghost" onClick={() => void ls.removeDevice(d.id).then(load)} />} />
          ))}
        </List>
      ) : null}
    </Group>
  );
}

type Access = () => Promise<SyncConfig | undefined>;
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return "this address"; } };

async function ownerRequest(access: Access, path: string, init: RequestInit = {}) {
  const server = await access();
  if (!server) throw new Error("Connect to your server first.");
  return fetch(server.url.replace(/\/+$/, "") + path, {
    ...init, redirect: "error", signal: AbortSignal.timeout(10000), credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { Authorization: "Bearer " + server.token, ...(init.body ? { "Content-Type": "application/json" } : {}) },
  }).catch(() => { throw new Error("Could not reach the server. Check the connection and try again."); });
}

interface Device { id: string; name: string; createdAt: number; lastSeenAt?: number; signedIn?: boolean }

/** Zeile unter dem Namen: wie das Gerät hereinkam (Konto oder Kopplung) und wann es zuletzt da war. */
export function deviceLine(device: Device, current: boolean, ago: (at: number) => string = (at) => relative(new Date(at))): string {
  const how = device.signedIn ? "Signed in" : "Paired";
  if (current) return `This device · ${how.toLowerCase()}`;
  return device.lastSeenAt ? `${how} · last seen ${ago(device.lastSeenAt)}` : `${how} ${ago(device.createdAt)} · not seen yet`;
}

/** Reihenfolge der Liste: dieses Gerät zuerst, dann die zuletzt gesehenen (nie gesehene nach Anlagedatum). */
export function orderDevices<T extends Device>(devices: readonly T[], current: string | undefined): T[] {
  const at = (d: Device) => d.lastSeenAt ?? d.createdAt;
  return [...devices].sort((a, b) => Number(b.id === current) - Number(a.id === current) || at(b) - at(a));
}

/** Zeigt die Adresse nur auf diesen Rechner? Dann erreicht ein anderes Gerät sie mit dem Link nicht. */
export function loopbackAddress(url: string): boolean {
  try { return /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(new URL(url).hostname); } catch { return false; }
}

/**
 * Geräte koppeln und verwalten an einem Server, mit dem dieses Gerät als Verwalter verbunden ist (Haupt-Token oder
 * über das Konto angemeldet). Dieselben Bedienelemente wie am lokalen Server der Mac-App.
 */
export function WebDevices({ server }: { server: SyncConfig }) {
  const [devices, setDevices] = useState<Device[]>();
  const [current, setCurrent] = useState<string>();
  const [revoke, setRevoke] = useState<Device>();
  const [error, setError] = useState("");
  const access = useCallback(async () => server, [server]);
  const load = useCallback(async () => {
    try {
      setError("");
      const response = await ownerRequest(access, "/devices");
      if (!response.ok) throw new Error();
      const data = await response.json() as { devices: (Device & { scope?: string })[]; current?: string };
      setDevices(data.devices.filter((d) => !d.scope && !d.id.startsWith("mcp-")));
      setCurrent(typeof data.current === "string" ? data.current : undefined);
    } catch { setError("Could not load devices. Check the connection and try again."); }
  }, [access]);
  // Die Liste steht gleich da: wer ein Gerät verloren hat, soll nicht erst einen Knopf suchen müssen.
  useEffect(() => { void load(); }, [load]);
  const remove = async (device: Device) => {
    try {
      const response = await ownerRequest(access, "/devices/" + encodeURIComponent(device.id), { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error();
      await load();
    } catch { setError("Could not revoke access. Check the connection and try again."); }
  };
  return <VStack gap={2}>
    <PairDevice address={server.url} access={access} onChange={load} />
    <Row label="Devices" hint="Every signed-in or paired device has its own key. Revoke a key if a device is lost.">
      <BasedButton label="Refresh" onClick={() => void load()} />
    </Row>
    {devices?.length ? <List aria-label="Devices" data-testid="server-devices">
      {orderDevices(devices, current).map((device) => <ListItem key={device.id} label={device.name} description={deviceLine(device, device.id === current)}
        {...(device.id === current ? {} : { endContent: <BasedButton label="Revoke" ariaLabel={"Revoke " + device.name} variant="ghost" onClick={() => setRevoke(device)} /> })} />)}
    </List> : devices ? <Text type="supporting">No other devices yet.</Text> : null}
    {error ? <Text type="supporting" role="alert">{error}</Text> : null}
    <BasedConfirm open={!!revoke} title="Revoke device access?" actionLabel="Revoke"
      description={(revoke?.name ?? "This device") + " will lose server access. Files already stored on it will remain."}
      onClose={() => setRevoke(undefined)} onConfirm={() => { if (revoke) void remove(revoke); setRevoke(undefined); }} />
  </VStack>;
}

export function PairDevice({ address, access, onChange }: { address: string; access: Access; onChange?: () => void }) {
  const [name, setName] = useState("iPhone");
  const [ticket, setTicket] = useState("");
  const [approved, setApproved] = useState("");
  const [code, setCode] = useState("");
  const [claimed, setClaimed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [web, setWeb] = useState(true);
  const [remaining, setRemaining] = useState(120);
  const invitation = useRef<HTMLDivElement>(null);
  const digits = useRef<HTMLInputElement>(null);
  const actions = useRef({ access, onChange });
  actions.current = { access, onChange };
  const browserLink = webPairingLink(location.href, address, ticket);
  const link = web && browserLink ? browserLink : pairingLink(address, ticket);
  const qr = useMemo(() => {
    if (!ticket) return;
    try { return qrDataURL(link); } catch { return; }
  }, [ticket, link]);

  useEffect(() => {
    if (!ticket) return;
    const panel = invitation.current;
    if (!panel) return;
    if (claimed) {
      if (panel.contains(document.activeElement) || document.activeElement === document.body) digits.current?.focus();
    } else {
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: "start" });
    }
  }, [ticket, claimed]);

  useEffect(() => {
    if (!ticket && !approved) return;
    let issued = false;
    const deadline = Date.now() + 120000;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (message: string) => {
      done = true;
      setTicket("");
      setApproved("");
      setCode("");
      setNote(message);
    };
    const tick = setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (!left) finish(approved ? "Check the paired device list. If setup failed, revoke its key and pair again." : "Link expired. Create another link.");
    }, 1000);
    const progress = async () => {
      if (done) return;
      try {
        const r = await ownerRequest(actions.current.access, "/pairing/status", { method: "POST", body: JSON.stringify({ ticket: ticket || approved }) });
        if (done) return;
        if (r.status === 404) {
          // Older servers still support a claim and approval.
          if (approved) {
            actions.current.onChange?.();
            finish("Approved. Check that the new device is connected.");
          }
          return;
        }
        if (r.status === 410) return finish("Link no longer active. Check paired devices before creating another link.");
        const data = r.ok ? await r.json() : undefined;
        if (done) return;
        if (data?.state === "claimed") setClaimed(true);
        if (data?.state === "connected" || data?.state === "issued") {
          if (!issued || data.state === "connected") actions.current.onChange?.();
          issued = true;
          if (data.state === "connected") return finish("Device connected. Sync is available.");
          setNote("Key issued. Waiting for the new device to connect.");
        }
      } catch { /* A short interruption must not cancel the other device's claim. */ }
      if (!done) timer = setTimeout(() => void progress(), 2000);
    };
    timer = setTimeout(() => void progress(), 1500);
    return () => { done = true; clearTimeout(timer); clearInterval(tick); };
  }, [ticket, approved]);

  const run = async (action: "start" | "approve" | "cancel") => {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const r = await ownerRequest(access, "/pairing/" + action, {
        method: "POST", body: JSON.stringify(action === "start" ? { name: name.trim() || "Device" } : { ticket, code }),
      });
      if (!r.ok) throw new Error(r.status === 404 ? "Update your server to use pairing." : r.status === 403 ? "Pair from the owner device." : "Check the code or create a new link.");
      if (action === "start") {
        const result = await r.json().catch(() => undefined);
        if (typeof result?.ticket !== "string" || !/^bdp_[\w-]+$/.test(result.ticket)) throw new Error("Invalid pairing response.");
        setClaimed(false);
        setRemaining(120);
        setApproved("");
        setTicket(result.ticket);
      } else {
        setTicket("");
        setCode("");
        if (action === "approve") {
          setApproved(ticket);
          setNote("Approved. Waiting for the new device to connect.");
        }
      }
    } catch (e) { setNote(e instanceof Error ? e.message : "Could not pair device."); }
    finally { setBusy(false); }
  };
  return <VStack gap={2}>
    <BasedField label="Name of the new device" value={name} onChange={setName} disabled={busy || !!ticket} />
    {!ticket ? <Row label="Pair a device" hint="Create a single-use link valid for two minutes.">
      <span data-testid="pair-device-start"><BasedButton label="Pair…" busy={busy} onClick={() => void run("start")} /></span>
    </Row> : <div ref={invitation} role="group" aria-label="Pair a device" tabIndex={-1} data-testid="tailnet-pairing"><VStack gap={2}>
      <Row label={claimed ? "Waiting for your approval" : "Scan on your new device"} hint={claimed ? "Enter the code shown on your new device. Cancel if you did not request this." : "Only share this invitation with a device you control."}>
        <Value>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</Value>
      </Row>
      {!claimed ? <>
        {qr ? <img className="tailnet-qr" src={qr} alt="Pairing code for your phone" width={224} height={224} /> : null}
        <Text type="supporting">{web && browserLink ? "Scan to open Based in your browser. For an installed web app, paste the link inside that app." : "Scan with the Based app or paste the link in Sync & server on the new device."}</Text>
        {loopbackAddress(address) ? <Text type="supporting" data-testid="pair-loopback">This link points to {hostOf(address)}, which only works on this computer. To pair a phone, connect this device through the server’s network address first.</Text> : null}
        <BasedButton label="Copy pairing link" onClick={async () => {
          setNote(await copyText(link) ? "Pairing link copied." : "Could not copy the link. Scan the code instead.");
        }} />
        {browserLink ? <BasedButton label={web ? "Use native app code" : "Use browser code"} variant="ghost" onClick={() => setWeb(!web)} /> : null}
      </> : null}
      <BasedField inputRef={digits} label="Code from new device" inputMode="numeric" autoComplete="off" disabled={busy} value={code}
        onEnter={() => { if (!busy && /^\d{6}$/.test(code)) void run("approve"); }}
        onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} />
      <BasedButton label="Approve device" variant="primary" disabled={!/^\d{6}$/.test(code)} busy={busy} onClick={() => void run("approve")} />
      <BasedButton label="Cancel pairing" variant="ghost" disabled={busy} onClick={() => void run("cancel")} />
    </VStack></div>}
    {note ? <Text type="supporting" role="status">{note}</Text> : null}
  </VStack>;
}
