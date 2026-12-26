# Encrypted peer sync for two to eight owner devices

This opt-in mode replicates workspace records, stamped deletions and referenced attachments between **two to eight trusted Based servers belonging to the same owner**. Each device runs its own server and retains its local database. Keep normal app connections on loopback. The peer port exposes only an encrypted change log. No central Based account, discovery service or external relay is required.

Use a test workspace first. All peers get the entire workspace, including agent history and any secrets someone has pasted into a page. Treat all devices as owners with write access. Based's HTTP token, process environment, device settings, connector credential stores, mail caches, local replay files and private keys are outside this log. Local databases remain readable by their owner. Existing client/server connections, backups, sharing and external model calls have their own trust boundaries.

Use the [peer setup helper](peer-setup.md) to write the configuration. The steps below also work by hand. For automatic lookup of an already paired listener on a private IPv4 network, see [LAN discovery](peer-discovery.md).

## Direct setup for two devices

Install the repository dependencies and use Node 22+ and OpenSSL. Back up your data. Use a fresh empty second database and the same Based version and record protocol on both devices. Each database must have a single Based server process. The commands below run from the repository root.

1. On the Mac run `bash scripts/peer-identity.sh "$HOME/based-peer" new`. On the PC run `bash scripts/peer-identity.sh "$HOME/based-peer" join`. Each prints its certificate fingerprint. The script refuses to replace an existing identity.
2. Exchange the two `public.pem` files. Save the other device's public file as `$HOME/based-peer/other.pem` on each device. Compare `openssl x509 -in "$HOME/based-peer/other.pem" -noout -fingerprint -sha256` with the other device's displayed fingerprint over a trusted channel. Each `tls.key` stays on its own device.
3. Transfer the Mac's `space` and `workspace.key` privately to the same directory on the PC, using a trusted encrypted channel or physical media. Run `chmod 600 "$HOME/based-peer/workspace.key"` on the PC. Keep a secure backup of that key. Never put it in the shared log.
4. Create the configuration below on both devices. Set `DEVICE=mac` on the listener and `DEVICE=pc` on the connecting device. Set `PEER_HOST` to the listener's actual LAN or private VPN IP on both. Restrict the peer port to the other device. The normal Based API stays local.

```bash
export DEVICE=mac
export PEER_HOST=192.168.1.40
export BASED_PEER_CONFIG="$HOME/based-peer/peer.json"
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs"
const dir = process.env.HOME + "/based-peer/"
const device = process.env.DEVICE
if (!["mac", "pc"].includes(device)) throw Error("Choose mac or pc")
const listener = device === "mac"
const config = {
  ownerOnly: true, device, peer: listener ? "pc" : "mac", primary: "mac",
  space: readFileSync(dir + "space", "utf8").trim(), keyFile: dir + "workspace.key",
  host: process.env.PEER_HOST, port: 9443, cert: dir + "public.pem",
  privateKey: dir + "tls.key", peerCert: dir + "other.pem",
  ...(listener ? {mode: "listen", dir: dir + "log", initialize: true} : {mode: "connect"})
}
writeFileSync(process.env.BASED_PEER_CONFIG, JSON.stringify(config, null, 2), {mode: 0o600, flag: "wx"})
JS
```

5. Start the Mac first, then the PC. Preserve your normal local server token in `BASED_TOKEN` on each device. For an isolated demo, each device can set its own with `export BASED_TOKEN="$(openssl rand -hex 32)"`. The database path below is a dedicated demo.

```bash
export BASED_NODE="$DEVICE"
export BASED_AGENT_DEVICE_ID="$DEVICE"
export BASED_HOST=127.0.0.1
export BASED_DB="$HOME/based-peer/demo.sqlite"
pnpm --filter @based/server start
```

6. Confirm the `peer sync` counters in server logs. Test a page, an edit in the other direction and an attachment using a normal app connected to each local server. Set `initialize` to false on the Mac after initial setup. Stopping the server and unsetting `BASED_PEER_CONFIG` disables replication. Each device keeps the local state already received.

## Groups of three to eight

Use a single listener and a separate client certificate per connecting device. The listener may be a private server. All participating devices retain full copies and each writes its own stream. The listener only accepts writes to a stream from the pinned certificate registered for that device. All devices can contribute encrypted attachments. The listener and the primary can be different devices.

Repeat the identity setup on each additional device using `join`. Securely transfer the same workspace key and space ID to each. Keep the individual private TLS keys local. Use the following changes to the two-device configuration.

- Replace `peer` with the full `devices` array, including the local name. Choose one `primary` from that list. Both fields are mandatory on every group member. Names are unique, one to 48 lowercase letters, digits, underscores or hyphens. The name `asset` is reserved.
- In `listen` mode replace the single `peerCert` with `peerCerts`. Map every remote device exactly once to its verified public certificate file. The listener's own name is excluded from this map.
- In `connect` mode keep the single `peerCert`, pointing to the verified public certificate of the listener. Each connector has its own `device`, `cert` and `privateKey`. The optional `discover` flag allows a connector to omit `host` when the listener enables discovery too.

For example, these listener fields configure three devices. The rest of the listener configuration stays as above.

```json
{
  "device": "mac",
  "devices": ["mac", "pc", "nas"],
  "primary": "nas",
  "peerCerts": {
    "pc": "/Users/me/based-peer/pin-pc.pem",
    "nas": "/Users/me/based-peer/pin-nas.pem"
  }
}
```

The sorted roster and primary are bound to every encrypted object. Array order is immaterial. Existing two-device configurations and logs retain their format. Changing membership, including growing an existing pair, requires a fresh log and space ID with a fresh key. First finish outstanding sync, stop all servers and back up the canonical workspace. Seed the new log from that copy. Only after confirming the new log should you join additional empty databases. No automatic conversion or key distribution occurs.

## Encrypted shared folder

For asynchronous exchange via a file-sync provider, use `"mode": "folder"` on all devices. Remove `host`, `port`, `cert`, `privateKey`, `peerCert`, `peerCerts` and `discover`. Keep the roster and primary unchanged. Set `dir` to a dedicated, empty, locally mirrored directory on all peers. This directory must support hard links and atomic rename. Only the first device initializes it. Wait for the encrypted `manifest` to arrive before starting the second. Use the same private transfer of `space` and `workspace.key` as above. Only the encrypted log belongs in the mirrored directory. Never use the ordinary `--folder-sync` on this workspace at the same time.

## Operation and limits

- The primary alone handles unpinned server work. Jobs pinned to a device wait for it. All configs must agree on the primary. Two-device configurations default to the lexicographically smaller device name. There is no automatic promotion if a peer goes offline. An explicit device name must match the configured server node and agent device.
- The regular Based change log, merge policy and protected agent-run handling remain in use. The optional `peer.v1.*` cursor lives in local SQLite metadata. No change to workspace records or HTTP sync versions. Peers verify the encrypted manifest before every round and retry offline connections every five seconds by default (`intervalMs` from 1000 to 3600000). Key, roster, protocol and primary mismatches prevent exchange. Unreadable or unauthenticated segments wait for recovery.
- The existing Based vault uses AES-256-GCM with a dedicated random workspace key. Authenticated data includes the workspace, protocol, device roster, primary and logical object path. Direct transfer additionally uses TLS 1.3 with both leaf certificates pinned. An offline folder host sees device labels, sequence numbers, asset hashes, sizes and timing. It can withhold objects. Keep backups. Symmetric owner keys provide no attribution between owners.
- Each log entry or attachment is limited to 32 MiB. Records are emitted in batches targeting 4 MiB. Oversized data needs separate handling. The encrypted log is append-only apart from device cursors, so plan for disk growth. Direct sync needs a reachable IP. There is no automatic NAT traversal.
- While peer sync runs, the server keeps deletions the peer log still needs. After a long time with peer sync switched off this can still happen; the server then logs an error. If local tombstone collection has passed a peer checkpoint, a log is missing, or a database has rolled back, stop all servers. Reconcile local changes using backups and seed a fresh log with a new space and fresh key. Do not delete individual encrypted segments. Before certificate expiry (365 days), replace the affected leaf pins after independent verification. To revoke an owner, stop exchange and create a new log with a new workspace key. Already received data cannot be revoked.

## Architecture choice

[Any's architecture](https://docs.any.org/understanding/architecture.html) separates encrypted changes from transport. Its [any-sync](https://github.com/anyproto/any-sync) protocol models signed object trees with distinct account, access-control and change identities. Replacing Based's change log with those trees would require a separate canonical store and a migration for existing records and tombstones. This implementation reuses Based's SQLite change log, FolderSync and attachment validation, with an encrypted storage adapter and one optional mTLS endpoint. No Any code or external production network is used.

Run `pnpm --filter @based/server exec vitest run test/peer-sync.test.ts test/peer-group.test.ts test/folder-sync.test.ts` and `pnpm --filter @based/sync exec vitest run test/folder.test.ts test/folder-durable.test.ts`.
