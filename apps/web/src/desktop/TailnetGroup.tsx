// BSD-315: „Reachable from my other devices (Tailscale)“ – der lokale Server lauscht zusätzlich nur auf den
// Tailscale-Adressen dieses Rechners. Geräte koppeln per QR-Code mit eigenem, widerrufbarem Token (nie das
// Haupt-Token), Liste der Geräte mit „Revoke“. Feedback 20. 11.: Karte „Reachable from your phone“ in LocalServerSection.
import { List, ListItem } from "@astryxdesign/core/List";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/Layout";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { relative } from "../shell/format.js";
import { AddDevice, ownerRequest } from "./AddDevice.js";
import { localServer } from "./localServer.js";
import type { SyncConfig } from "../worker/protocol.js";

export function TailnetGroup({ syncing = true }: { syncing?: boolean } = {}) {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState("");
  const running = s.status === "running";
  const [removing, setRemoving] = useState<string>();
  const [revoke, setRevoke] = useState<Device>();
  // Nur die jüngste Abfrage gilt: eine alte Antwort brächte ein eben entferntes Gerät zurück.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    if (!running) return;
    try { const next = await ls.devices(); if (mine === asked.current) { setDevices(next); setError(""); } }
    catch { if (mine === asked.current) setError("Could not load devices. Check the local server and try again."); }
  }, [ls, running]);
  useEffect(() => { void load(); }, [load]);
  const remove = async (device: Device) => {
    ++asked.current;
    setRemoving(device.id);
    setError("");
    try { await ls.removeDevice(device.id); await load(); }
    catch { setError(`Could not revoke access for ${device.name}. It may still be able to connect. Check the local server and try again.`); }
    finally { setRemoving(undefined); }
  };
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
        <AddDevice key={urls[0]} address={urls[0]!} access={() => ls.syncConfig()} onChange={() => void load()} />
      ) : null}
      {running && devices.length > 0 ? (
        <List aria-label="Paired devices" data-testid="tailnet-devices">
          {devices.map((d) => (
            <ListItem key={d.id} label={d.name} description={d.lastSeenAt ? `Last seen ${relative(new Date(d.lastSeenAt))}` : `Paired ${relative(new Date(d.createdAt))}`}
              endContent={<BasedButton label="Revoke" ariaLabel={"Revoke " + d.name} variant="ghost" disabled={removing !== undefined} onClick={() => setRevoke(d)} />} />
          ))}
        </List>
      ) : null}
      {running && error ? <Text type="supporting" role="alert">{error}</Text> : null}
      <RevokeConfirm device={running ? revoke : undefined} onClose={() => setRevoke(undefined)} onConfirm={(d) => void remove(d)} />
    </Group>
  );
}

/** Ein widerrufener Schlüssel kommt nicht zurück, das Gerät muss neu gekoppelt werden: deshalb fragt es hier einmal. */
function RevokeConfirm({ device, onClose, onConfirm }: { device: Device | undefined; onClose: () => void; onConfirm: (device: Device) => void }) {
  return <BasedConfirm open={!!device} title="Revoke device access?" actionLabel="Revoke"
    description={(device?.name ?? "This device") + " will lose server access. Files already stored on it will remain."}
    onClose={onClose} onConfirm={() => { if (device) onConfirm(device); onClose(); }} />;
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

/**
 * Geräte koppeln und verwalten an einem Server, mit dem dieses Gerät als Verwalter verbunden ist (Haupt-Token oder
 * über das Konto angemeldet). Dieselben Bedienelemente wie am lokalen Server der Mac-App.
 * Rückfrage, Kopplung und Einmal-Link gelten nur für die Verbindung, an der sie begonnen wurden: eine andere fängt leer an.
 */
export function WebDevices({ server }: { server: SyncConfig }) {
  return <ServerDevices key={server.url + "\n" + server.token} server={server} />;
}

function ServerDevices({ server }: { server: SyncConfig }) {
  const [devices, setDevices] = useState<Device[]>();
  const [current, setCurrent] = useState<string>();
  const [revoke, setRevoke] = useState<Device>();
  const [error, setError] = useState("");
  const access = useCallback(async () => server, [server]);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      setError("");
      const response = await ownerRequest(access, "/devices");
      if (!response.ok) throw new Error();
      const data = await response.json() as { devices: (Device & { scope?: string })[]; current?: string };
      if (mine !== asked.current) return;
      setDevices(data.devices.filter((d) => !d.scope && !d.id.startsWith("mcp-")));
      setCurrent(typeof data.current === "string" ? data.current : undefined);
    } catch { if (mine === asked.current) setError("Could not load devices. Check the connection and try again."); }
  }, [access]);
  // Die Liste steht gleich da: wer ein Gerät verloren hat, soll nicht erst einen Knopf suchen müssen.
  useEffect(() => { void load(); }, [load]);
  const remove = async (device: Device) => {
    ++asked.current;
    try {
      const response = await ownerRequest(access, "/devices/" + encodeURIComponent(device.id), { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error();
      await load();
    } catch { setError("Could not revoke access. Check the connection and try again."); }
  };
  return <VStack gap={2}>
    <AddDevice address={server.url} access={access} onChange={load} />
    <Row label="Devices" hint="Every signed-in or paired device has its own key. Revoke a key if a device is lost.">
      <BasedButton label="Refresh" onClick={() => void load()} />
    </Row>
    {devices?.length ? <List aria-label="Devices" data-testid="server-devices">
      {orderDevices(devices, current).map((device) => <ListItem key={device.id} label={device.name} description={deviceLine(device, device.id === current)}
        {...(device.id === current ? {} : { endContent: <BasedButton label="Revoke" ariaLabel={"Revoke " + device.name} variant="ghost" onClick={() => setRevoke(device)} /> })} />)}
    </List> : devices ? <Text type="supporting">No other devices yet.</Text> : null}
    {error ? <Text type="supporting" role="alert">{error}</Text> : null}
    <RevokeConfirm device={revoke} onClose={() => setRevoke(undefined)} onConfirm={(d) => void remove(d)} />
  </VStack>;
}
