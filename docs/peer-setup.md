# Set up two to eight owner devices

The offline helper writes the direct connection settings for **one device at a time**. It makes no network calls. Each device gets full read and write access to the workspace. Use only your own trusted servers. Back up your data first and test with empty databases. See [peer sync](peer-sync.md) for the transport, recovery and folder mode.

Use a POSIX shell, Node 22+, OpenSSL and the same Based release and record protocol everywhere. Run commands from the repository root. Agree on a permanent roster, one listener and one primary for unassigned agent work. Every machine must use the same choices. The listener hosts the encrypted log and needs a reachable private IPv4 address. Restrict its TCP port (default 9443) to your other devices. Keep the normal Based API local.

## Create identities and check pins

Run the first command on each device, then choose **one** identity command. Use a new directory outside shared folders.

```bash
P="$HOME/based-peer"
bash scripts/peer-identity.sh "$P" new   # listener only
# OR
bash scripts/peer-identity.sh "$P" join  # each connector
```

Keep each `tls.key` local. Manually transfer the listener's `workspace.key` and `space` to the same directory on each connector via trusted encrypted media. Back up the key securely. Never put these files in the log. Use `chmod 700 "$P"` and `chmod 600 "$P/workspace.key" "$P/tls.key"`.

On the listener save each connector's `public.pem` as `pin-DEVICE.pem` inside `$P`, for example `pin-pc.pem`. On each connector save the listener's `public.pem` as `pin-mac.pem`. Check each pin against the SHA-256 fingerprint printed on its originating machine over an independently trusted channel. Stop if any differ. The helper checks certificate validity and uniqueness. Only you can verify the identity behind a pin.

```bash
for pin in "$P"/pin-*.pem; do
  echo "$pin"
  openssl x509 -in "$pin" -noout -fingerprint -sha256
done
```

## Choose one example

Replace the IP with the listener's LAN address. Define the following function on each device. Keep `P` set in the same shell.

```bash
configure_peer() {
  node scripts/peer-config.mjs --owner-only --home "$P" --listener mac --primary mac "$@"
}
```

For a fixed-address pair, run the matching line on each machine.

```bash
configure_peer --devices mac,pc --device mac --host 192.168.1.40 --initialize
configure_peer --devices mac,pc --device pc  --host 192.168.1.40
```

For three devices on a multicast-capable LAN, enable discovery on the listener and omit the host on discovering connectors. Allow UDP 47935 on that LAN. Discovery locates an already pinned listener. It cannot enroll a new machine.

```bash
configure_peer --devices mac,pc,nas --device mac --host 192.168.1.40 --discover --initialize
configure_peer --devices mac,pc,nas --device pc  --discover
configure_peer --devices mac,pc,nas --device nas --discover
```

For up to eight devices, include all names in every list and install a pin for each connector on the listener before the first run. You can also use fixed addresses for groups and discovery for pairs. Set the same optional `--port` everywhere.

## Start the listener first

Use a separate local `BASED_TOKEN` on each device. The example uses a dedicated demo database per device. Set `BASED_NODE` to the local name used above.

```bash
export BASED_NODE=mac
export BASED_AGENT_DEVICE_ID="$BASED_NODE"
export BASED_HOST=127.0.0.1 BASED_DB="$P/demo.sqlite"
export BASED_PEER_CONFIG="$P/peer-init.json"  # listener's first start only
# On connectors and subsequent listener starts use this instead
# export BASED_PEER_CONFIG="$P/peer.json"
pnpm --filter @based/server start
```

Once the listener has created its manifest, stop it and repeat its configuration command **without** `--initialize`. This creates `peer.json` for ordinary restarts. Switch `BASED_PEER_CONFIG` to that file. The helper refuses to overwrite either file. Start the listener again, then each connector. Check the peer sync logs and verify an edit in each direction. A disconnected primary has no automatic replacement.
