# Deploying based-server

`based-server` (TypeScript, `apps/server`, ADR 0011) keeps your workspace online on a small VPS: sync for every
device, real-time text, MCP for AI clients, sharing links and scheduled agent runs. Full reference (options,
endpoints, limits): [`docs/server.md`](../docs/server.md). The step-by-step guide with restore, updates and what is tested is on
<https://basednotes.app/docs/> (source: `apps/website/src/docs`).

> Since BSD-168 this folder deploys the TypeScript server only. The old Swift server lives in `legacy/deploy/` and is
> no longer maintained. Both read and write the **same SQLite file** – to switch, stop the old container and start this
> one on the same volume. Never run both on one file at the same time.

> **Ready-made image:** with every release of Based Notes comes a package `based-server-<version>.tar.gz` that starts a tested
> image instead of building one ([`release/README.md`](release/README.md) is its guide, [`docs/releases/`](../docs/releases/README.md)
> how it is made). Until the first release is out, build it yourself as described here.

## Docker (recommended)

```bash
git clone https://github.com/elija-7580/Based && cd Based/deploy
cp .env.example .env      # set BASED_DOMAIN and BASED_TOKEN (openssl rand -hex 32)
docker compose up -d --build
curl https://based.example.com/health      # {"ok":true,"impl":"ts",…}
```

- `based` runs as user `node`, read-only file system except `/data` and `/tmp`, no extra capabilities, health check on
  `/health`.
- `backup` writes a daily `sqlite3 .backup` of the workspace and the real-time text state into the `based-backup` volume
  (7 days, and always the newest 7, `backup.sh`) and copies files and images next to them. With `BASED_BACKUP_AGE_RECIPIENT` (an
  [age](https://age-encryption.org) public key) each day becomes one encrypted `based-<day>.tar.age` (workspace,
  real-time text, mail, calendar, contacts and their key files, saved Python programs) and every file one `based.assets.age/<name>.age`. The server
  only holds the public key, so neither the server nor the backup volume can read them. Plain text exists only in RAM
  (`tmpfs /work`) while a backup is written. 
  Unencrypted backups leave out mail, calendar, contacts, connections, the sign-in key and saved Python programs, because
  passwords would sit next to their keys. `docker compose ps` shows `backup` as unhealthy when no complete backup was
  written for more than 26 hours; `update-server.sh status` shows the age of the last one.
- After every run `backup` leaves its result (a time and one fixed word) in the small `based-backup-status` volume, which
  the server only reads. Settings → Sync & server then shows the last good backup and warns when one failed or is older than
  two days. Servers set up before December 26, 2026: copy `BASED_BACKUP_STATUS_DIR` and the three `based-backup-status`
  lines from `docker-compose.yml`, then run `docker compose up -d`.
- `./restore.sh` lists the backups, `./restore.sh <day> [age key file]` restores one: it unpacks and checks the backup
  while the server still runs, moves the current state to `before-restore-…` in the data volume and starts the server
  again. The backup service pauses meanwhile, and no update can run next to it. Files are checked against their
  SHA-256 name; a damaged file in the backup is skipped and counted, the rest is restored. An encrypted backup also puts mail, calendar and other
  accounts aside that did not exist on that day; an unencrypted one leaves today's accounts in place. If a day has both
  kinds, the key decides: with a key file the encrypted one, without it the other.
  If moving the files fails, everything goes back and the server starts as before; after a power cut `./restore.sh undo`
  does the same, and until then the server refuses to start. If the server does not answer
  with the restored data, the script says so and ends with an error. Each device then asks once; “Merge and sync” sends back everything newer than the backup. Account and devices
  are as old as the backup too: check Settings → Sync & server for devices you had removed since.
  Not in any backup: the sign-ins of the agent CLIs (`/data/home`) and the agents' work folders (`/data/agents`). On a new
  server sign in once more (see "Agents").
- If you change `BASED_BACKUP_AGE_RECIPIENT`, all files are encrypted again for the new key. The copies for the old key stay in
  `based.assets.age-<date>` until no backup uses it any more; keep the old private key that long (at least 7 days).
  Older unencrypted backups are not deleted for you: remove `based.assets/` and `*.sqlite` from the `based-backup`
  volume once you have restored one encrypted backup as a test.
- `caddy` obtains the TLS certificate automatically and forwards WebSockets (`/collab`). Point the DNS A record at the
  VPS first.

Without `BASED_TOKEN` the server refuses to start.

## Bare metal

```bash
corepack enable && pnpm install --frozen-lockfile --filter @based/server...
BASED_TOKEN=$(openssl rand -hex 32) BASED_DB=/var/lib/based/based.sqlite \
  pnpm --filter @based/server start -- --port 8787 --public-url https://based.example.com
```

## Updating

One command on your Mac updates the server and the Mac app to the latest `main`, with a backup before and checks
after:

```bash
scripts/update.sh            # server and Mac app; also: server | mac | status | rollback-server | rollback-mac
scripts/update.sh shortcut   # adds "Based aktualisieren" to ~/Applications: double-click to update
```

Set the server once in `~/.config/based/update.env`:

```bash
BASED_UPDATE_HOST=my-server          # ssh target, root or a user with passwordless sudo
BASED_UPDATE_DIR=/opt/based-server   # folder with docker-compose.yml, .env and src/ (the build context)
BASED_UPDATE_WEB_URL=https://…       # optional: the web app, fetched after the update
```

The Mac app can update the server too, without a copy of the repository: Settings → Sync & server → **Update server…**.
It uses the same file and the same steps ([setup and limits](../docs/server-update.md)).

What happens:

- **Build** in a separate copy of the repository (`~/Library/Caches/based-update/src`), never in your working folder:
  the Mac app (Tauri, version one above the installed one) and the web app.
- **Server** (`deploy/update-server.sh`, runs there as root): checks free disk space (5 GB, emptying the Docker build
  cache if needed), backs up the workspace, real-time text, mail, calendar, their key files, `.env` and the Compose file
  with `sqlite3 .backup` into `/root/based-pre-update-<time>` (checked with `PRAGMA quick_check`, last 3 kept), puts
  the new source next to the old one and builds. If the build fails, the old server keeps running. After the restart it
  checks `/health`, the MCP endpoint, Claude Code in the container and that every backed-up file still exists. If a check
  fails it switches back to the previous image and source by itself. If an update is cut off halfway (connection lost, reboot),
  the next `update` or `rollback` first puts the previous version back. The update also brings the new `backup.sh` and
  `restore.sh` next to your Compose file and restarts the backup service when its script changed. If you edited one of them
  yourself, yours stays and the update tells you. Data is never restored automatically: the backup
  folder is printed. If a new version changed the database and the old one cannot open it, `./restore.sh <that folder>`
  brings back the state from before the update. That folder holds no files or images; they stay in the data volume and
  in the daily backup. The files in `$BASED_UPDATE_DIR/web` are replaced afterwards (old copy in `web.old`).
  If that fails at any step or is cut off, exactly what was in the folder before goes back too (also when it was empty or
  held other files), together with the previous image and source.
  If that is not possible (for example because the disk is full), the previous server still starts, the update
  counts as interrupted, the copy is kept, and the next `update` or `rollback` tries again. A copy that does not match the
  list of contents taken before the swap (`web.list`) is never used: the update changes nothing in `web` and says so in the
  log. Then check `web` by hand, and remove `web.keep`, `web.older` and `web.list` before the next `update`.
  The folder itself stays, so a web server container that mounts it serves the new version without a restart.
- **Mac**: checks the new app (`apps/desktop/scripts/verify-app.mjs`), quits Based Next, clones its data folders
  (APFS copy, instant, last 3 in `~/Library/Application Support/based-update/backups`), keeps the old app for
  `rollback-mac`, installs and starts the new one. If it does not start, the old one is put back.
  The app is signed with your "Developer ID Application" or "Apple Development" certificate if the keychain has one
  (or `BASED_UPDATE_SIGN_IDENTITY`). Without one it is signed ad hoc, and macOS asks for the keychain after every update.

`scripts/update.sh status` shows what runs where; `update.log` and `deployed.json` in the server folder record each update.

## Connect the apps

Based Next → Settings → **Sync & server**: URL `https://based.example.com`, token from `.env`, **Connect**.
On a Mac without a server, Settings → Sync & server → *Local server & command line* starts one inside the app.

## Connect AI clients (MCP)

See `claude-desktop.json`. Remote: `https://based.example.com/mcp` with the bearer token. Local on the Mac: turn on
Settings → Sync & server → *Local server* in Based Next, then use `http://127.0.0.1:47821/mcp` with the token from
`~/.config/based/local.json` (only while the app runs). A server started with `--stdio --db <file>` works for a
workspace file on disk.

## Agents: run them on the server with your plan or an API key

Routines and background agents run on the server once it has a model. Without one they wait until an app is open.
Settings → Connections in the app shows what the server found (`GET /agents/v1/providers`).

**With your Claude plan.** The image contains Claude Code. Sign in once; the login is kept in the data volume:

```bash
docker compose exec based claude        # type /login, open the link, paste the code, then /exit
```

Or create a long-lived token on your own computer with `claude setup-token` and put it into `.env` as
`CLAUDE_CODE_OAUTH_TOKEN=…`, then `docker compose up -d`.

**With your ChatGPT plan.** The image contains Codex:

```bash
docker compose exec based codex login --device-auth
```

**With other plans.** The image also contains Gemini CLI, OpenCode and GitHub Copilot CLI; sign in the same way
(`docker compose exec based gemini`, `… opencode auth login`, `… copilot`). The server offers every agent CLI it
finds: Cursor, Grok, Amp, Goose, Auggie, Cline, Droid, Kilo, Kimi, Kiro, Mistral Vibe, Qwen Code, Devin, Hermes
and Pi work once their command is installed (add npm packages with `--build-arg BASED_EXTRA_CLIS="…"`). Give an
agent the model `<cli>/auto`, for example `gemini/auto`. Based cannot see whether these are signed in.

**With API keys.** Set any of these in `.env`: `BASED_ANTHROPIC_API_KEY`, `BASED_OPENAI_API_KEY`,
`BASED_GOOGLE_API_KEY`, `BASED_MISTRAL_API_KEY`, `BASED_XAI_API_KEY`, `BASED_DEEPSEEK_API_KEY`, `BASED_GROQ_API_KEY`,
`BASED_OPENROUTER_API_KEY`, or `BASED_OLLAMA_URL` / `BASED_COMPATIBLE_URL` for your own model server.

**Which one runs.** An agent's own model wins (`claude/auto`, `chatgpt/auto`, `openai/<model>` …). Otherwise
`BASED_AGENT_MODEL=<provider>/<model>` decides, then the Anthropic key, then whichever plan is signed in.

**Limits you should know.** A plan is meant for one person's own use. Based starts the provider's own, unmodified
CLI with your login and never reads or stores the token. Runs count against your plan's limits, and a server that
works all day can hit them. Anthropic and OpenAI do not allow routing other people's requests through a personal
plan: for a shared server or anything you sell, use API keys. Plan runs happen inside the server container, in
`/data/agents`; requests that would need your approval are declined there.

Without Docker: install the CLIs (`npm i -g @anthropic-ai/claude-code @openai/codex`), sign in as the user that
runs the server, and start it with `--coding-root <folder>`.

### A browser for agents

Agents can open websites, read and click, and hand over to you for sign-ins. Add `COMPOSE_PROFILES=browser` to `.env`, run
`docker compose up -d --build`, then turn on “Browser for agents” under Settings → Agents. It takes about 1 GB of memory while pages
are open. Details and limits: [Agent browser](../docs/agent-browser.md).

## Sandbox for coding agents

`--sandbox docker` (or `BASED_SANDBOX=docker`) gives every run its own container; build the image with
`docker build -f deploy/sandbox.Dockerfile -t based-sandbox:latest deploy`. Coding agents (Claude Code, Codex) need
`--coding-root <folder>`. Details and the security notes: [`docs/server.md`](../docs/server.md#sandbox-pro-lauf-bsd-161).

## Rollout of device pairing and MCP access

Set `BASED_BUILD` to the deployed Git revision. The authenticated endpoint
`GET /server/info` reports that label, the sync protocol and available features.
An absent label is reported as unknown. Public health responses stay unchanged.

- Upgrade the server first. Existing owner and device tokens keep their old rights.
  Recreate external app access in AI apps, verify it, then revoke the old token.
  A new app can still call MCP tools that make changes. Its token cannot open
  sync, mail HTTP, calendar HTTP or device administration routes.
- Finish existing MCP mail and calendar approvals before rollout. The server
  creates a local SQLite table named `server_effects`. Pending requests without a
  matching entry need a new request. An entry expires after 24 hours. If a
  request is interrupted after dispatch, check the provider before retrying.
  Do not retry pending actions automatically after restoring a snapshot.
- Device pairing replaces the QR bearer with a two-minute invitation. Starting
  another pairing invalidates the first. Enter the code from the new device
  only if you intend to give it owner-device access.
- For encrypted backups set `BASED_BACKUP_AGE_RECIPIENT` and
  `BASED_REQUIRE_ENCRYPTED_BACKUP=1`. Without a recipient strict mode exits
  with an error. Monitor the backup service. Check the decrypted archive,
  account keys and encrypted assets in an isolated restore before relying on
  it. Keep the private age key off the server.

## Sprachideen auf dem eigenen Server

Das Server-Image enthält das CPU-Programm [whisper.cpp v1.8.7](https://github.com/ggml-org/whisper.cpp/tree/48f628a84833905ee4a0658ee6d4a5c915ce1997) samt MIT-Lizenz. Es verarbeitet die WAV-Aufnahme lokal. Die Modelldatei kommt erst nach deiner Zustimmung auf den Server. Im Verzeichnis `deploy` auf dem Server einmal ausführen, um Whisper base (mehrsprachig, MIT, rund 148 MB) aus dem Katalog zu laden. Das Programm prüft Größe und SHA-256.

```sh
docker compose exec -T based node -e 'fetch("http://127.0.0.1:8787/local/transcribe/model",{method:"POST",headers:{Authorization:"Bearer "+process.env.BASED_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({action:"download",id:"whisper-base"})}).then(async r=>{if(!r.ok)throw Error(await r.text());console.log("Download angefordert")})'
docker compose exec -T based node -e 'fetch("http://127.0.0.1:8787/local/transcribe",{headers:{Authorization:"Bearer "+process.env.BASED_TOKEN}}).then(r=>r.json()).then(console.log)'
```

Wiederhole den zweiten Befehl bis `ready: true`. Bei einem Downloadfehler prüfe die Meldung im Feld `model`. Die Server-App braucht Zugriff auf die Modellquelle bei Hugging Face. Für spätere Aufnahmen ist dafür kein Netzzugriff nötig.

Auf dem Mac öffnet ⌘⌥⇧I das Ideenfenster. Unter „Ablage“ wählst du je eine vorhandene, synchronisierte Seite für Text und Sprache. „Regel aktivieren“ erlaubt die automatische Ausarbeitung neuer Eingänge. Der Text einschließlich Transkript geht an das angemeldete Abo. Ohne Sprachziel startet keine automatische Transkription. Bei einer Änderung der Ziele bleiben ältere, noch nicht abgelegte Eingänge zur Prüfung erhalten. Das Standardlimit beträgt zehn Ausarbeitungen je UTC-Tag. Die Sprachaufnahme endet nach fünf Minuten automatisch.

## Personal setup check

After an update, run `scripts/update.sh status` on the configured Mac. On the server you can also run
`docker compose exec -T based node /app/apps/server/scripts/check-personal.mjs` from the Compose directory.
The check reads the local owner endpoints. It prints counts and flags only. A null value means that a check
did not complete. Exit code 1 means the server or owner configuration was unavailable. Code 2 means partial results.
Exit code 0 means the checks ran, even if no account or model is configured.

For an optional voice check, use a server image that supports `--voice-only`. Older checkers ignore
arguments and run the general checks. In the Compose directory, run the following command.

```sh
docker compose exec -T based node /app/apps/server/scripts/check-personal.mjs --voice-only
```

This mode reads only `GET /local/transcribe` on the container's loopback interface. It sends no audio
and downloads no models. `wavReady` requires the Whisper program and the selected model.
`recordingReady` also requires the decoder for iPhone and Watch recordings. Exit code 0 means
the server reports both capabilities. Code 2 means a component is missing or transcription is disabled
(`configured: false`). Code 1 means the status could not be read or validated. This checks configuration.
Use a test recording to verify recognition and transfer from a paired device.

With a server configured, `scripts/update.sh status` forwards the general results only. An older image
without the checker returns 2. A stopped or unhealthy container or a failed health check
returns 1. The status output shows the health result without printing the response body.
Without `BASED_UPDATE_HOST` the command checks only the Mac.

- Compare the deployed commit with the intended revision. Check the previous version and backup before updating.
- For Google, pass the optional `BASED_GMAIL_CLIENT_ID` and `BASED_GMAIL_CLIENT_SECRET` through the protected
  server environment or use the account form. Keep these out of source control. See [Google setup](../docs/mail-google.md).
- For Outlook contacts, set the optional `BASED_MICROSOFT_CLIENT_ID` (a public client ID, no secret). See
  [contact sync](../docs/contact-sync.md).
- For automatic memory ranking, set `BASED_AGENT_MEMORY_VECTORS=1` only if desired. Existing installations
  with their own Compose file must pass this variable to the service. Restart the service and check both
  `rankAgentFacts` and `vectors.ready`. The device's per-session setting is independent.
- The device counts exclude MCP clients. Seeing a recent token is only a connectivity signal. Complete physical
  acceptance by pairing the phone with the Mac, checking the displayed code on both devices, syncing a test page
  both ways and checking that a revoked test device loses access. Keep the owner token on the server.
- With the app closed, verify a test message produces one draft and no outgoing message. Check the contact sync
  setting before enabling it. A configured calendar alone does not confirm availability at an external provider.

### Automationsprüfung ohne persönliche Konten

Im installierten Checkout startet `scripts/automation-day.sh --simulate` den isolierten
Docker-Test mit vorgerückter Uhr. Ohne Docker im Verzeichnis `apps/server` läuft derselbe
Test mit `node --import tsx test/automation-day.ts --simulate`. Der Test verwendet einen
temporären Arbeitsbereich, einen lokalen Server und simulierte Anbieter. Er prüft je
24 Auslösungen per Seite, Datenbankzeile, Schnellerfassung, Kalender, Mail, GitHub und
Uhrzeit. Das erwartete Ergebnis ist `simulation-complete` mit 168 eindeutigen Läufen
und null versendeten Nachrichten.

Für den fünfminütigen Echtzeittest `--pilot` einsetzen. Ohne Option dauert der Test
24 Stunden. Nur ein abschließendes `complete` ohne Pilotmodus und mit 168 Läufen
bestätigt den Dauertest. Die Simulation misst weder Betriebsdauer noch Verfügbarkeit.
