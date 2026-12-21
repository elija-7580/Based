
# Private actions

An optional companion for Based personal chat and server model runs. Keep it disabled until a server operator has reviewed the endpoints, HTTPS termination and agent isolation. With no `BASED_PRIVATE_ACTIONS_FILE`, Based registers no routes or tools for this feature. It does not migrate workspace data.

## Using it

1. Ask the agent to list its private actions or open **Chat → Private actions**. The agent sees titles, destinations, field labels and action IDs. Only use non-sensitive metadata.
2. Request an action. The existing Based write policy still applies. Check its request ID and the agent name on the **separate approval site**. Use a known bookmark on a trusted device outside agent control. The web UI offers **Open approvals** and the native shell shows the configured address. Ignore URLs supplied in messages. Never put a secret into chat, a connected browser or the device preview.
3. Unlock with the owner passkey. Each approval requires another user verification with that passkey. The page keeps a session in memory for ten minutes. Confirm the exact destination, field mapping and operation. For a vault field, leave it empty to use the configured item or enter a one-time override. Fill required manual fields. Choose **Approve once** or **Deny**. A request expires after five minutes.
4. **Allow repeats** requires an explicit policy flag and a fully vault-backed action. Permission starts after one successful execution. By default it ends after 60 minutes or 10 additional calls, whichever comes first. Each action can set `grantMinutes` (1–1440) and `repeatLimit` (1–100). Use **Refresh** and **Revoke** on the approval site. Revocation prevents further starts. It cannot undo an operation already dispatched. Locking the page ends the browser session. Restarting clears sessions, grants and pending requests. A failed repeat clears its grant. **Stop all** immediately revokes repeat grants, denies pending requests, cancels active work where possible and blocks new actions until restart.
5. Use **Refresh** in Based or ask for the status of the same ID. The model receives only the ID, action and status. Success means an HTTP 2xx or SSH exit code zero. A timeout, lost connection or restart can leave the actual outcome uncertain. Check the destination before retrying. No automatic replay. The companion executes one operation at a time.

The tools are `private_actions`, `private_request({action})` and `private_status({id})`. The bridge binds interactive requests to `chat` for the primary owner and explicitly permitted owner devices. The bridge scopes each paired device separately. Clients using the primary token share the owner scope. Server runs are scoped to the agent UUID and run ID. Projects with a restricted connection list must include `private:<action-id>`. A pending approval is separate from the originating run and may outlive it until expiry. The owner should deny obsolete requests.

## Deployment with the existing Compose stack

Use a dedicated approval hostname with working DNS and TLS. Restrict access to the operator network if possible. Keep policy, session files and keys outside the checkout, agent folders, shared volumes and normal Based backups. The optional overlay shares the Based network namespace for the loopback request channel. Caddy proxies the approval port on the internal Docker network. No new host ports are published.

From `deploy/`, use a trusted administrative terminal. The example assumes Linux, rootful Docker, unused numeric UID 10001 for the companion and UID 1000 for the Based container. Adapt ownership if user namespaces are enabled. Set `APPROVAL_DOMAIN` in the existing deployment environment to the hostname alone. Do not use the Based or vault hostname.

```sh
install -d -m 0700 /etc/based-actions
install -d -o 10001 -g 10001 -m 0700 /etc/based-actions/policy /var/lib/based-actions /var/lib/based-actions-state /run/based-actions
docker build -t based-private-init ./private-actions
docker run --rm --network none -v /etc/based-actions/policy:/policy based-private-init init /policy/config.json "https://$APPROVAL_DOMAIN"
install -o 1000 -g 1000 -m 0600 /etc/based-actions/policy/config.json.bridge /etc/based-actions/bridge.json
```

Init refuses overwrites and writes a random bridge token without displaying it. The old `ownerToken` property is ignored and may be removed. There is no password fallback. Keep `config.json` owned by UID 10001 with mode 0600. Based gets only the bridge file, with the request token, port, approval origin and optional `clients` array of paired owner device IDs. Changes to bind-mounted files may require container recreation. Rotate the request token in both files together after compromise, restart both services and revoke affected destination credentials.

Start with only the manual form example, changing the target to a test service you control. Set the generated policy's `actions` array to entries like these. The second and third examples require the vault configuration or changing the source to `{"from":"prompt"}` and disabling standing access. Replace placeholder IDs and the SSH host key before use.

```json
[
  {
    "id": "submit-form", "title": "Submit reference", "agents": ["chat"],
    "kind": "https", "origin": "https://forms.example.org", "path": "/v1/reference",
    "method": "POST", "encoding": "form",
    "fields": [{ "key": "reference", "label": "Reference number", "source": { "from": "prompt" } }]
  },
  {
    "id": "check-status", "title": "Check service", "agents": ["chat"],
    "kind": "https", "origin": "https://api.example.org", "path": "/status", "method": "GET",
    "allowStanding": true, "grantMinutes": 30, "repeatLimit": 5,
    "bearer": { "label": "Service token", "source": { "from": "vault", "item": "11111111-1111-4111-8111-111111111111", "property": "password" } }
  },
  {
    "id": "check-worker", "title": "Check worker", "agents": ["chat"],
    "kind": "ssh", "host": "worker.example.org", "port": 22, "user": "monitor",
    "hostKey": "REPLACE_WITH_VERIFIED_BASE64_HOST_PUBLIC_KEY",
    "command": "systemctl is-active worker",
    "key": { "label": "SSH private key", "source": { "from": "vault", "item": "22222222-2222-4222-8222-222222222222", "property": "sshKey" } }
  }
]
```

Use the base64 public-key blob from the server's verified SSH host public key. Configure a dedicated, restricted account and forced command on the destination. For an encrypted identity, add a `passphrase` slot with its own label and source. Keys are used for client authentication. No agent forwarding or terminal. Shell commands are trusted admin configuration and must contain no secrets.

The HTTPS adapter accepts fixed GET or POST destinations on port 443, an optional bearer token, and flat `form` or `json` POST fields. No redirects, user-selected URLs, arbitrary headers, file upload or browser DOM insertion. Use an endpoint that accepts direct submission. Do not configure a generic proxy, an echo service or an endpoint that publishes submitted fields back into agent-readable systems.

```sh
docker compose -f docker-compose.yml -f private-actions/compose.yml config --quiet
docker compose -f docker-compose.yml -f private-actions/compose.yml up -d --build based private-actions caddy
```

Use both files for subsequent updates. Recreate the companion when replacing the Based network namespace. To disable, stop the companion and recreate Based and Caddy using the base Compose file alone. Remove the separate session file and revoke vault access when decommissioning.

## Enroll the owner and recover access

Use a current browser with WebAuthn JSON support and a discoverable passkey with user verification. The approval origin must stay fixed. Initiate enrollment on the trusted server console after the service is running.

```sh
docker compose -f docker-compose.yml -f private-actions/compose.yml exec private-actions node src/start.mjs pair /policy/config.json
```

Open the protected file `/var/lib/based-actions-state/pairing-code` in a trusted local editor. On the verified approval site choose **Set up this account**, enter the one-time code and select **Create passkey**. Remove the code file immediately afterwards. The code expires after ten minutes. Delete any expired code file before requesting another. Ordinary pairing cannot replace an enrolled owner. Protect the state directory as UID 10001, mode 0700. Never copy its contents into Based, CI logs or support messages.

For lost-device recovery stop the companion first. Remove any old pairing-code file. From the deployment directory use the following commands and enroll again. This intentionally invalidates the previous credential. Recovery requires administrative access to the host.

```sh
docker compose -f docker-compose.yml -f private-actions/compose.yml stop private-actions
docker run --rm --network none -e PRIVATE_ACTIONS_STATE=/state \
  -v /etc/based-actions/policy:/policy:ro -v /var/lib/based-actions-state:/state \
  based-private-init reset-owner /policy/config.json
docker compose -f docker-compose.yml -f private-actions/compose.yml start private-actions
```

Each WebAuthn challenge lasts 60 seconds and is consumed once. The approval challenge is bound in memory to the session and a digest of the precise decision, including the request ID, repeat mode and input values. The digest is never placed in audit records. Login and setup are limited to 24 requests per minute across this single-owner instance. Restrict the approval site to a trusted network and use edge rate limits as well.

**Recent activity** shows the last 100 audit events, including authorization outcomes, grants, revocations and stops. The companion keeps timestamps, event types and relevant IDs in its private SQLite database. It purges events older than 30 days on writes. Approval and dispatch require a successful audit write. If a result cannot be logged, new actions stop. Host administrators can modify local storage. Where independent retention is required, export the audit table alone to an access-controlled external log. Avoid credentials, URLs containing secrets and personal data in action names or IDs.

## Optional Vaultwarden connection

Install an independently verified, compatible standalone Linux [Bitwarden CLI](https://bitwarden.com/help/cli/) executable at `/etc/based-actions/policy/bw` (root-owned, executable, no write access by the service). Use a dedicated vault account containing only the required items. A CLI session can decrypt every item that account can read. Avoid connecting a personal master vault. Keep app data in `/var/lib/based-actions/profile` owned by 10001 with mode 0700. Add this top-level property in the generated private config.

```json
{
  "vault": {
    "origin": "https://vault.example.org", "executable": "/policy/bw",
    "sessionFile": "/session/bw", "dataDir": "/vault/profile"
  }
}
```

Create the profile and session from a trusted console using the same binary, profile and UID. Set the CLI server before signing in. Replace the sample origin with the exact HTTPS origin in the policy. Use interactive login and MFA. Do not place the master password, session or tokens in shell arguments, environment files, logs or chat.

```sh
docker run --rm -it --entrypoint /bin/sh \
  -v /etc/based-actions/policy:/policy:ro -v /var/lib/based-actions:/vault \
  -v /run/based-actions:/session based-private-init
umask 077
mkdir -p /vault/profile
export HOME=/vault/profile BITWARDENCLI_APPDATA_DIR=/vault/profile
/policy/bw config server https://vault.example.org
/policy/bw login --quiet
/policy/bw unlock --raw > /session/bw
exit
```

After reboot recreate the private directory under `/run` and unlock again. Stop the companion before renewing or removing the session. This file is a decryption capability. Keep it on tmpfs. The companion rejects session files older than eight hours by default. Set `vault.maxSessionMinutes` from 1 to 1440 for shorter or longer shifts. This local age check does not revoke the upstream session. Use the CLI to lock or log out and securely remove the session file when done. The adapter checks unlocked status and exact origin, syncs on use and resolves configured UUIDs only. Supported properties are `username`, `password`, `notes`, `sshKey` (SSH identity only) and `field` with a unique custom field name in `field`. Reprompt-protected and deleted items are refused. Check compatibility with your server and CLI versions using a disposable test item before enabling any repeat grant.

## Native service and security limits

For a non-container installation use Node 22.13+ under a dedicated unprivileged user. Run `npm ci --omit=optional --ignore-scripts` in this directory, then `node src/start.mjs init /absolute/path/config.json https://approve.example.org`. Copy only the generated bridge to a private file owned by the Based service and set `BASED_PRIVATE_ACTIONS_FILE` to that path. Set `PRIVATE_ACTIONS_STATE` to a dedicated private directory outside the workspace, or use the default `/absolute/path/config.json.state`. Set `BASED_PUBLIC_URL` to the Based origin. Use `node src/start.mjs pair /absolute/path/config.json` to generate the pairing-code file there and start with `node src/start.mjs serve /absolute/path/config.json`. Both listeners bind loopback. Reverse proxy only 9672 through a separate TLS origin preserving Host and Origin. Never expose 9671.

The trusted boundary includes the browser used for approval, TLS terminator, host administrator, companion, CLI and destination. The Based server authenticates requesting principals. Anyone with bridge credentials could request actions under those identities, including standing grants. Isolate agent shells and computer control from all of these, including the bridge, vault profile, clipboard, screenshots and approval browser. Never allow interactive agent tools on an administrator session. Disable proxy request logging, tracing, crash dumps and recording. Values exist in process memory during use. JavaScript cannot guarantee immediate erasure. The endpoint necessarily receives its submitted values and may log them. This feature cannot protect secrets already pasted into ordinary chat.

## Tests

Run `npm test` here after installing isolated dependencies. With the Based workspace dependencies and Chromium and WebKit installed, run `node --import tsx test/private-actions-flow.mjs` from `apps/server`. It bridges the real HTTP handlers with simulated TLS termination and a test destination. Chromium uses a virtual CTAP2 authenticator. The WebKit UI delegates test assertions to the same Chromium authenticator. The regular server suite tests authorization and model schemas. The web suite includes `private-actions.spec.ts`. No live vault credentials are needed.

## Review references

- [OWASP agent security](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html) and [transaction authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html) informed the separation of the agent, approver and fixed destination, and the one-use approval checks.
- [OWASP secrets management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) informed scope, lifecycle, least privilege and logging.
- [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html) informed the choice of WebAuthn with user verification. This design has no formal assurance-level certification. The browser and deployment remain part of the trust boundary.
