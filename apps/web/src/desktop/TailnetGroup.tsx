// BSD-315: „Reachable from my other devices (Tailscale)“ – der lokale Server lauscht zusätzlich nur auf den
// Tailscale-Adressen dieses Rechners. Geräte koppeln per QR-Code mit eigenem, widerrufbarem Token (nie das
// Haupt-Token), Liste der Geräte mit „Revoke“. Feedback 20. 11.: Karte „Reachable from your phone“ in LocalServerSection.
import { List, ListItem } from "@astryxdesign/core/List";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/Layout";
import { BasedButton, BasedField } from "@based/ui/astryx";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Group, Row, Value } from "../screens/settings/parts.js";
import { relative } from "../shell/format.js";
import { localServer, pairingLink } from "./localServer.js";

function qrDataURL(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
}

export function TailnetGroup() {
  const ls = localServer();
  const s = useSyncExternalStore(ls.subscribe, ls.getState);
  const [devices, setDevices] = useState<{ id: string; name: string; createdAt: number; lastSeenAt?: number }[]>([]);
  const running = s.status === "running";
  const load = useCallback(() => { if (running) ls.devices().then(setDevices, () => setDevices([])); }, [ls, running]);
  useEffect(load, [load]);
  const urls = s.tailnetUrls;
  return (
    <Group>
      <Switch
        label="Reachable from your phone"
        description="Through Tailscale only – never over Wi-Fi or the open internet. Each phone gets its own key, which you can revoke here."
        value={s.tailnet} onChange={(on) => { void ls.setTailnet(on); }} labelPosition="start" labelSpacing="spread" width="100%" data-testid="tailnet-switch"
      />
      {s.tailnet && running ? (
        urls && urls.length > 0 ? (
          <Row label="Address for your phone" hint="Your computer in Tailscale"><Value testID="tailnet-address">{urls.join(" · ")}</Value></Row>
        ) : (
          <Text type="supporting" color="secondary" role="status" data-testid="tailnet-missing">Tailscale isn't running on this computer. Install Tailscale, sign in, then turn this off and on again.</Text>
        )
      ) : null}
      {s.tailnet && running && urls && urls.length > 0 ? (
        <PairDevice address={urls[0]!} access={() => ls.syncConfig()} onChange={load} />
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

export function PairDevice({ address, access, onChange }: {
  address: string;
  access: () => Promise<{ url: string; token: string } | undefined>;
  onChange?: () => void;
}) {
  const [name, setName] = useState("iPhone");
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!ticket) return;
    const timeout = setTimeout(() => { setTicket(""); setCode(""); setNote("Link expired. Pair again."); }, 120000);
    return () => clearTimeout(timeout);
  }, [ticket]);
  const run = async (action: "start" | "approve" | "cancel") => {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const server = await access();
      if (!server) throw new Error("Connect to your server first.");
      const r = await fetch(server.url.replace(/\/+$/, "") + "/pairing/" + action, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: "Bearer " + server.token, "Content-Type": "application/json" },
        body: JSON.stringify(action === "start" ? { name: name.trim() || "Device" } : { ticket, code }),
      });
      if (!r.ok) throw new Error(r.status === 404 ? "Update your server to use device pairing." : r.status === 403 ? "Pair from the owner device." : "Check the code or create a new link.");
      if (action === "start") {
        const result = await r.json();
        if (typeof result.ticket !== "string" || !result.ticket.startsWith("bdp_")) throw new Error("Invalid pairing response.");
        setTicket(result.ticket);
      } else {
        setTicket("");
        setCode("");
        if (action === "approve") setNote("Approved. Keep the new device open until it connects.");
      }
    } catch (e) { setNote(e instanceof Error ? e.message : "Could not pair device."); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    if (!onChange || !note.startsWith("Approved")) return;
    const timeout = setTimeout(onChange, 2500);
    return () => clearTimeout(timeout);
  }, [note, onChange]);
  const link = pairingLink(address, ticket);
  return <VStack gap={2}>
    <BasedField label="Device name" value={name} onChange={setName} disabled={busy || !!ticket} />
    {!ticket ? <Row label="Pair a device" hint="Create a single-use link valid for two minutes.">
      <BasedButton label="Pair…" busy={busy} onClick={() => void run("start")} />
    </Row> : <VStack gap={2} data-testid="tailnet-pairing">
      <img className="tailnet-qr" src={qrDataURL(link)} alt="Pairing code for your phone" width={180} height={180} />
      <Text type="supporting">Paste this link on the new device. Enter the six digits shown there to grant access to this workspace.</Text>
      <BasedButton label="Copy pairing link" onClick={async () => { try { await navigator.clipboard.writeText(link); } catch { setNote("Could not copy the link. Scan the code instead."); } }} />
      <BasedField label="Code from new device" autoComplete="off" disabled={busy} value={code} onChange={setCode} />
      <BasedButton label="Approve device" variant="primary" disabled={!/^\d{6}$/.test(code)} busy={busy} onClick={() => void run("approve")} />
      <BasedButton label="Cancel pairing" variant="ghost" disabled={busy} onClick={() => void run("cancel")} />
    </VStack>}
    {note ? <Text type="supporting" role="status">{note}</Text> : null}
  </VStack>;
}
