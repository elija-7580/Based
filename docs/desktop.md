# Based Next – die Mac-App der neuen Oberfläche (BSD-164)

„Based Next“ ist die Web-App (`apps/web`, Design „Based Default“) in einer dünnen Tauri-2-Hülle (`apps/desktop`,
ADR 0011). Sie läuft **neben** der Swift-App „Based“: eigener Name, eigene Bundle-ID
(`com.friedrich-ulrich.based.next` statt `com.friedrich-ulrich.based`), eigene Daten.

| | |
|---|---|
| Download (immer die neueste) | <https://github.com/elija-7580/Based/releases/download/next-latest/Based-Next.dmg> |
| Alle Versionen | Releases `next-<version>` (Vorabversionen) |
| Gebaut von | `.github/workflows/desktop.yml`, sobald der volle Testlauf (`ci.yml`) auf `main` grün ist und sich etwas an der App geändert hat (`ci/next-check.mjs`). Per Hand: Actions → Desktop → Run workflow, mit einem voll geprüften Commit; auf einem anderen Branch nur als Artefakt, ohne Release |
| Systemvoraussetzung | macOS 13 oder neuer, Apple Silicon oder Intel (universelle App) |

## Drei Apps, drei Kanäle

| App | Für wen | Gebaut | Kennung | Update aus |
|---|---|---|---|---|
| Based Next | Entwicklung | jeder voll geprüfte Stand von `main` | `com.friedrich-ulrich.based.next` | Release `next-latest` |
| Based Notes Beta | Tester (nur Notizen) | jeder Push auf `beta` | eigene, siehe `docs/beta/README.md` | Release `beta-latest` |
| Based Notes | alle | nur von Hand, eine geprüfte Version: `release.yml` | `com.friedrich-ulrich.based.notes` | Release `stable-latest` |

Alle drei laufen nebeneinander: eigene Daten, eigener Port, eigene Kommandozeile (`packages/core/src/desktop-channel.ts`).
Wer wechselt, nimmt seine Seiten mit dem Archiv mit. Wie eine Version von Based Notes entsteht: `docs/releases/README.md`.

## Installieren

1. `Based-Next.dmg` laden und öffnen.
2. **Based Next** auf **Programme** ziehen.

## Erstes Öffnen

Die App aus der CI ist mit **Developer ID signiert und von Apple notarisiert** (geprüft am 24.12.2026 an Based Next
0.1.527: Zertifikat „Developer ID Application“, Notarisierungs-Ticket liegt in der App). Sie öffnet sich ohne Warnung.

Nur ein selbst gebautes oder ohne die Apple-Secrets entstandenes Paket ist **ad hoc signiert**. Dann lässt macOS den
ersten Start nicht einfach durch:

- **macOS 13/14:** im Finder unter Programme **Rechtsklick (oder ctrl-Klick) auf „Based Next“ → Öffnen → Öffnen**.
- **macOS 15 (Sequoia) und neuer:** einmal doppelklicken (Meldung wegklicken), dann **Systemeinstellungen →
  Datenschutz & Sicherheit → ganz unten „Dennoch öffnen“** und bestätigen.

## Entfernen und umziehen

- App in den Papierkorb: der Workspace bleibt liegen und ist nach einer Neuinstallation wieder da. Endgültig weg ist er
  erst ohne `~/Library/WebKit/com.friedrich-ulrich.based.next` und
  `~/Library/Application Support/com.friedrich-ulrich.based.next`. „Based Notes Beta“ hat eigene Ordner mit der Endung
  `based.beta` statt `based.next`: nur die der gemeinten App löschen, vorher das Archiv einmal woanders
  importieren. Backups liegen in `~/Documents/Based Backups`.
- Neuer Mac: am einfachsten über einen Based-Server („Open an existing workspace“). Ohne Server: Settings → General →
  Export workspace… → Based archive, am neuen Mac importieren.
- „Based Notes Beta“ und „Based Next“ haben getrennte Daten; der Weg dazwischen ist dasselbe Archiv.

## Updates

- Beim Start fragt die App nach ein paar Sekunden still `latest.json` im Release `next-latest` ab. Gibt es eine
  neuere Version, kommt die Frage **„Install and Restart“** – ein Klick lädt das Paket, prüft seine Signatur gegen den
  öffentlichen Schlüssel in `apps/desktop/src-tauri/tauri.conf.json`, ersetzt die App und startet sie neu.
- Von Hand: Menü **Based Next → Check for Updates…** (meldet auch „kein Update“ und Fehler).
- Der eigene Server: Danach sucht die App auch nach einem neueren Stand für ihn und bietet ihn an ([Anleitung](server-update.md)).
- Versionsnummer: `0.1.<Laufnummer des Desktop-Workflows>`; jede Version ist damit neuer als die vorige. Läufe, die
  nichts bauen, zählen mit, die Nummern haben also Lücken.
- Angeboten wird nur, was den vollen Testlauf bestanden hat. Ist er rot, wartet das Update auf den nächsten grünen Stand.
- Updates gibt es nur, wenn der Workflow mit dem Secret unten gelaufen ist. Fehlt es, entsteht trotzdem eine DMG
  (Release `next-<version>`, Warnung im Workflow-Log), aber kein Update-Paket – installierte Kopien merken davon nichts.

## Secret für die Update-Signatur (einmalig anlegen)

Der Updater installiert nur Pakete, die mit dem privaten Schlüssel zum öffentlichen Schlüssel in `tauri.conf.json`
signiert sind. Dafür braucht GitHub Actions **ein** Repository-Secret:

| Name | Inhalt | Wo |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | der komplette Inhalt der Schlüsseldatei (eine Zeile, beginnt mit `dW50cnVzdGVk…`) | github.com/elija-7580/Based → **Settings → Secrets and variables → Actions → New repository secret** |

- Der Schlüssel hat **kein Passwort**; ein Secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` ist nicht nötig.
- Der private Schlüssel liegt **nicht** im Repo. Aktuelles Paar: neu erzeugt am 10.11.2026 (das erste ging verloren) und Elija als Datei übergeben; nach dem
  Anlegen des Secrets zusätzlich sicher aufbewahren (z. B. Passwortverwaltung). Geht er verloren, kann keine
  installierte Kopie mehr automatisch aktualisiert werden – dann neues Paar erzeugen
  (`pnpm --filter @based/desktop exec tauri signer generate --ci -p "" -w <datei>`), den neuen öffentlichen Schlüssel
  in `tauri.conf.json` → `plugins.updater.pubkey` eintragen, Secret ersetzen und die DMG einmal von Hand neu installieren.
- Mit dem Sparkle-Schlüssel (`SPARKLE_PRIVATE_KEY`) der Swift-App hat das nichts zu tun.

## Developer ID: Updates ohne Admin-Passwort (einmalig anlegen)

Ad hoc signiert lässt macOS (Datenschutz → App-Verwaltung) den Updater die App in /Programme nicht ersetzen; der
Updater weicht dann auf „mit Administratorrechten“ aus – darum fragt jedes Update nach dem Mac-Passwort. Mit einem
**Developer-ID-Application**-Zertifikat signiert (und notarisiert) der Desktop-Workflow die App selbst, sobald diese
Repository-Secrets da sind; ohne sie bleibt alles ad hoc wie bisher:

| Name | Inhalt |
|---|---|
| `APPLE_CERTIFICATE` | Developer-ID-Application-Zertifikat als .p12, base64 (`base64 -i cert.p12 \| pbcopy`) |
| `APPLE_CERTIFICATE_PASSWORD` | Passwort, mit dem die .p12 exportiert wurde |
| `APPLE_SIGNING_IDENTITY` | z. B. `Developer ID Application: Elija Friedrich-Ulrich (TEAMID)` |
| `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8` | App-Store-Connect-API-Schlüssel (Issuer-ID, Key-ID, Inhalt der .p8) für die Notarisierung |

Das erste Update von einer ad-hoc-Kopie auf die signierte fragt noch einmal (die alte App darf die neue nicht
ersetzen); danach nicht mehr. Notarisiert entfällt auch das „Dennoch öffnen“ beim ersten Start.

## Speicher

Die Daten liegen dauerhaft im Datenbereich der App, getrennt von der Swift-App: SQLite-WASM auf OPFS im
Dedicated Worker – also genau derselbe Speicherweg wie im Browser, im WebKit-Datenordner von Based Next
(`~/Library/WebKit/com.friedrich-ulrich.based.next/`). Das Dateiformat ist das der Swift-App (`SqlitePersistence`:
`records`, `meta`, `changes`, gleiche Migrationen). Kann OPFS nicht geöffnet werden, läuft der Workspace im Speicher und
unten in der Seitenleiste steht dann „Not saved“ – es geht also nie still etwas verloren.

**Warum (noch) kein natives SQLite über `@tauri-apps/plugin-sql`:** die Speicher-Schnittstelle `SqlDatabase`
(`packages/sync/src/sql.ts`) ist synchron, weil der Store synchron schreibt (wie in Swift) und bei einem Fehler sofort
schreibgeschützt wird. Das SQL-Plugin ist nur asynchron über IPC erreichbar, und diese IPC gibt es im Worker, in dem der
Store läuft, gar nicht. Synchron ließe sich das nur über SharedArrayBuffer + `Atomics.wait` mit Weiterleitung über den
Hauptthread erzwingen (braucht COOP/COEP und einen eigenen Proxy) – mehr Hülle, als ADR 0011 will, und fehleranfälliger
als der erprobte OPFS-Weg. Ein eigener Treiber `@based/sync/tauri` lohnt sich erst, wenn der Store asynchron
schreiben kann oder die Datei für andere Programme (Swift-App, Backups) sichtbar sein muss.

## Mikrofon (Meeting-Notizen, BSD-453)

Die App ist mit Hardened Runtime signiert (auch ad hoc). Dafür braucht sie zwei Dinge, sonst endet die Aufnahme mit
„Microphone access is blocked“, ohne dass macOS je fragt:

- `src-tauri/Info.plist`: `NSMicrophoneUsageDescription` (Text der Rückfrage)
- `src-tauri/Entitlements.plist`: `com.apple.security.device.audio-input`, eingebunden über
  `bundle.macOS.entitlements` in `tauri.conf.json` (gilt auch für das Beta-Overlay)

`scripts/check-mac-signature.sh` bricht den Build ab, wenn das Recht in der fertigen App fehlt. Solange ad hoc
signiert wird, kann macOS nach einem Update erneut fragen (jeder Build hat eine andere Signatur); hat man einmal
abgelehnt: Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon, oder im Terminal
`tccutil reset Microphone com.friedrich-ulrich.based.next`.

**Diktieren im Chat** braucht zusätzlich die Freigabe „Spracherkennung“: `NSSpeechRecognitionUsageDescription` in
`src-tauri/Info.plist`. Fehlt der Satz, lehnt WebKit ab, ohne dass macOS fragt, auch wenn das Mikrofon erlaubt ist
(gemeldet 28.12.2026). Settings → Mac permissions zeigt den Stand beider Freigaben, lässt macOS fragen und öffnet nach
einem Nein die richtige Liste (`src-tauri/src/privacy.rs`, `apps/web/src/desktop/macAccess.ts`).

## whisper.cpp (Transkription, BSD-231)

`pnpm --filter @based/desktop sidecar` baut vor jedem Build `whisper-cli` aus dem gepinnten whisper.cpp-Stand
(`scripts/build-whisper.mjs`: Tag + Commit geprüft, statisch, Metal eingebettet, arm64 und x86_64 getrennt gebaut und
zu einer universellen Datei zusammengefügt) nach `dist-sidecar/whisper/` → Resource `whisper/whisper-cli`. Braucht
git, cmake und clang (Xcode-Werkzeuge); fertige Programme liegen in `src-tauri/target/whisper-cache`. Schlägt der Bau
fehl oder ist `BASED_SKIP_WHISPER=1` gesetzt, entsteht die App trotzdem – dann sucht der lokale Server ein
installiertes `whisper-cli`. `sign-node.mjs` signiert das Programm mit (Hardened Runtime, ohne besondere Rechte).
Die App übergibt den Pfad als `BASED_WHISPER_BUNDLED` an den lokalen Server.

## Fenster, Menüs, Kürzel

- Titelleiste im Overlay-Stil: die Ampel-Knöpfe liegen über der Seitenleiste, die Fläche darüber und der obere Rand
  ziehen das Fenster (`data-tauri-drag-region`, `apps/web/src/desktop.ts`).
- Menüs: **Based Next** (Über, Check for Updates…, Dienste, Ausblenden, Beenden), **Edit** (Undo/Redo, Cut/Copy/Paste,
  Select All), **Window** (Minimieren, Zoomen, Vollbild, Schließen) – nur Standardeinträge, in `src-tauri/src/lib.rs`.
- Alle anderen ⌘-Kürzel (⌘K, ⌘P, ⌘N, …) belegt kein Menü; sie kommen unverändert in der Web-App an.
- Glas (`data-material="glass"`) gilt wie in Safari, weil der WebView sich als Mac meldet.
- Seitenfenster (BSD-202): „Open in new window“ (Seitenmenü •••, Rechtsklick in der Seitenleiste) öffnet ein Tauri-Fenster
  `page-*` mit `?window=page#page-<id>` – eigener Verlauf, die Tabs des Hauptfensters bleiben unberührt. Menü-Befehle
  (⌘W „Close Tab“, ⇧⌘W „Close Window“) wirken auf das Fenster vorn; der rote Knopf blendet nur das Hauptfenster aus,
  Seitenfenster schließen. Rechte: `capabilities/default.json` gilt für `main` und `page-*`. Im Browser: neues Fenster.

## Lokal bauen

```sh
pnpm install
pnpm --filter @based/desktop dev      # Fenster mit Vite-Dev-Server (Hot Reload)
pnpm --filter @based/desktop build    # .app unter apps/desktop/src-tauri/target/release/bundle/macos/
```

Braucht Rust (stable). Unter Linux zusätzlich `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev
librsvg2-dev libsoup-3.0-dev`; dort prüft `pnpm --filter @based/desktop exec tauri build --no-bundle` Konfiguration
und Rust-Teil. Das App-Icon entsteht aus `apps/desktop/icon.svg` (geschrieben von `docs/design/logo/build.mjs`, = `docs/design/logo/based-icon-light.svg` im
macOS-Raster) und bis 32 px aus `apps/desktop/icon-small.svg` mit `node docs/design/logo/desktop-icons.mjs` (nutzt `tauri icon`).

## HTTP (Notion-API-Import, BSD-217)

Die Hülle lädt `tauri-plugin-http`, damit der Import direkt mit `api.notion.com` sprechen kann (ein Browser-Tab darf das
wegen CORS nicht). Erlaubt sind nur die Adressen in `src-tauri/capabilities/default.json`: die Notion-API und die Hosts,
von denen Notion Dateien ausliefert (`*.notion.so`, `*.notion.com`, `*.notionusercontent.com`, `*.notion-static.com`,
`*.amazonaws.com`). Das Token liegt verschlüsselt in der Web-Ablage (`shell/secrets.ts`, Name `notion:token`), nie in
Rust oder im localStorage. Ablauf: `apps/web/src/worker/notionApi.worker.ts` holt und übersetzt, der Hauptthread macht
das HTTP (`shell/notionTransport.ts`), geschrieben wird im Store-Worker wie beim Datei-Import.

## Lokaler Server und Kommandozeile (BSD-138)

Beides ist **Opt-in** (Settings → Sync & server → „Local server & command line“). Der App liegen ein
JavaScript-Bundle (`based-server.cjs`, klein, und `based-main.cjs`, ~11 MB) und – BSD-414 – eine eigene Node-Laufzeit bei (Resource `node/bin/node`,
Node.js v24 LTS, MIT-Lizenz in `node/LICENSE`). Zur Laufzeit lädt die App nichts herunter.

- **Node-Laufzeit mitliefern (BSD-414):** `apps/desktop/scripts/fetch-node.mjs` läuft im Sidecar-Schritt vor jedem
  Build, lädt die gepinnte Version von nodejs.org, prüft die SHA-256-Summe (im Skript) und legt `bin/node` und
  `LICENSE` nach `dist-sidecar/node/` (Cache in `apps/desktop/.cache/`). Ziel aus `TAURI_ENV_TARGET_TRIPLE`:
  BSD-452: Universal-Builds bekommen arm64- und x64-Node als EINE universelle Datei (`scripts/macho.mjs`, wie
  `lipo -create`; macOS startet die passende Slice; ≈ 248 MB entpackt, ≈ +80 MB im DMG statt +40 MB nur arm64),
  arm64-Builds die arm64-Node, x86_64-Builds die x64-Node. Prüfschritt nach dem Build:
  `node apps/desktop/scripts/check-node.mjs "…/Based Beta.app"` (Exit 1, wenn eine Architektur fehlt). Ohne Netz,
  bei falscher Summe oder mit `BASED_SKIP_NODE=1` bricht nichts ab – dann fehlt die Laufzeit und die App nimmt die
  Node des Nutzers. Version aktualisieren: `NODE_VERSION` und die drei Summen aus `SHASUMS256.txt` im Skript
  ersetzen. Signieren/Notarisieren der Binärdatei gehört zu BSD-272 (heute ad hoc wie die App).
- **Node signieren (BSD-433, vorbereitet):** `apps/desktop/scripts/sign-node.mjs` läuft im Sidecar-Schritt nach
  fetch-node, aber nur mit `BASED_SIGN_NODE=1` (CI-Vorlage `ci/github-actions-desktop-beta.yml`; lokale Builds
  unverändert). Es signiert `node/bin/node` mit Hardened Runtime und `src-tauri/node.entitlements` (allow-jit,
  allow-unsigned-executable-memory, disable-library-validation für node-pty) sowie die Mac-Prebuilds von node-pty
  (`pty.node`, `spawn-helper`) – ad hoc ohne Secrets, mit `APPLE_SIGNING_IDENTITY` + `APPLE_CERTIFICATE` (BSD-272)
  als Developer ID mit Zeitstempel über einen temporären Schlüsselbund (Tauri lädt das Zertifikat erst später).
  Prüfschritt nach dem Build: `node apps/desktop/scripts/verify-app.mjs "…/Based Beta.app"` – codesign --verify
  --deep --strict, Node mit runtime + allow-jit, beide Architekturen, und der lokale Server startet aus dem Bundle
  mit leerem PATH (BASED_LOCAL_READY). Elija: Vorlage nach `.github/workflows/desktop-beta.yml` übernehmen.
- **Node finden:** zuerst die mitgelieferte (`/bin/sh -c '… exec "$BASED_NODE" --version'`, Pfad über
  `resolveResource("node/bin/node")`); fehlt sie (Entwickler-Build ohne Netz) oder läuft sie nicht, über die
  Login-Shell wie im Terminal (`/bin/zsh -ilc 'command -v node && node --version'`, ≥ 22), damit Homebrew/nvm
  gefunden werden – das zeigen die Einstellungen dann als Hinweis an (BSD-452). Fehlt beides, sagt die App das mit
  Installationsbefehl.
- **Gespräche aus Claude Code und Codex (BSD-251):** läuft der lokale Server, zeigt der Chat sie als eigene Gruppe
  „Claude Code & Codex“ (lesen, „Continue in Based“, Terminal-Befehl kopieren), und Coding benutzt ihn ohne
  „Use for sync“. Im Chat und in Coding gibt es dafür einen Knopf, der den lokalen Server einschaltet. Der Server
  lässt Anfragen aus dem Fenster der App zu (`BASED_APP_ORIGIN`, nur Tauri/Loopback) – der Token bleibt Pflicht.
- **Local server (an/aus):** startet `node based-server.cjs desktop` mit `BASED_ACTION=local` – nur 127.0.0.1,
  Port 47821, eigene Datenbank `local-server.sqlite` im App-Datenordner. Der Token wird von der App erzeugt, liegt in
  ihrer verschlüsselten Ablage und geht über die Umgebung an den Prozess, nie über die Kommandozeile. Der Server
  schreibt `~/.config/based/local.json` (ohne Token) und `~/.config/based/local-token` (beide 0600) und räumt sie
  beim Beenden weg; er endet mit der App (stdin zu). „Use for sync“ verbindet diese App mit ihm, damit `based`
  dieselben Seiten sieht. Coding-Agenten laufen mit `--coding-root` = Home und dem PATH der Login-Shell.
- **Command line tool (Install…/Uninstall):** legt einen kleinen Starter an (Standard `~/.local/bin/based`, Ort
  wählbar; Hinweis, wenn der Ordner nicht im PATH ist), der das Bundle mit genau dieser Node startet. Überschreibt
  keine fremde Datei und entfernt nur den eigenen Starter (Kennzeichen-Zeile). `based` nimmt den lokalen Server,
  wenn kein anderer eingestellt ist, oder mit `--local`.
- **Zwei Dateien:** Jeder MCP-Client hält ein `based mcp` offen, und `based connect` lässt Agenten bei Ereignissen
  `based hook` starten. Beide laufen aus `based-server.cjs` allein (`apps/cli/src/light.ts`, rund 180 kB); erst alles
  andere lädt `based-main.cjs` daneben. Gemessen am 02.01.2027 gegen 0.1.786 (Node 24, Median): erste Antwort von
  `based mcp` 519 → 98 ms, Arbeitsspeicher je Verbindung 142 → 65 MB, ein Hook 338 → 80 ms. Den übersetzten Code des
  großen Teils merkt sich Node unter `~/.cache/based/node` (rund 1,3 MB, darf jederzeit weg): lokaler Server bereit
  553 → 351 ms, `based --version` 328 → 175 ms. Installierte Starter und die Einträge der MCP-Clients bleiben gültig.
- **Rust:** nur das offizielle Shell-Plugin. `capabilities/local-server.json` erlaubt im Hauptfenster genau vier
  feste Aufrufe (mitgelieferte Node prüfen bzw. mit ihr `exec "$BASED_NODE" "$BASED_BUNDLE" desktop`; Node in der
  Login-Shell suchen bzw. `exec node "$BASED_BUNDLE" desktop`), ohne freie Argumente; was zu tun ist, steht in
  `BASED_ACTION`. Das App-Menü „Install Command Line Tool…“ zeigt nur den Weg in die Einstellungen.

Bauen: `pnpm --filter @based/desktop sidecar` (läuft vor `tauri dev`/`tauri build` automatisch, auch unter Linux)
bündelt `apps/desktop/sidecar/entry.ts` und `main.ts` mit esbuild nach `apps/desktop/dist-sidecar/based-server.cjs`
und `based-main.cjs`. Ausprobieren ohne App: `node apps/desktop/dist-sidecar/based-server.cjs cli --help`.

## Abhängigkeiten prüfen (BSD-549)

Vor einem Release Candidate: `node ci/deps-audit.mjs` (braucht Netz). Es liest `pnpm audit` (getrennt nach „in der App“
und „nur Werkzeuge“) und die OSV-Datenbank für `apps/desktop/src-tauri/Cargo.lock` – dieselben GHSA-/RUSTSEC-Meldungen,
die Dependabot zeigt. Eingeordnete Meldungen stehen mit Grund in `ACCEPTED`; eine neue endet mit Exit 1.
Ob ein Rust-Paket im Mac-Build landet: `cargo tree -i <paket>@<version> --target aarch64-apple-darwin` (leer = nein).
Stand 18.11.2026: die moderate Dependabot-Meldung ist glib 0.18.5 (GHSA-wrw7-89jp-8q8g), nur Linux über gtk 0.18 aus
Tauri, nicht in der Mac-App; behoben erst in glib 0.20 (Bruch, kommt mit Tauri). picomatch 4.0.7 (hoch, keine behobene
Version) steckt nur in Lint-/Test-/Build-Werkzeugen.

## Write anywhere (Mac, opt-in)

Settings → Models → *Write anywhere on this Mac* registers a system-wide shortcut (⌃⌥Space, or another one from the list there). Pressed in any
app, it opens a small Based window that writes with the chat model and what the memory knows about you (About me,
writing style, matching memories) and pastes the result where the cursor was.

- **What is read:** only at the moment of the key press, only the text field with the cursor in the frontmost app
  (text, selection, app name, window title) through the macOS Accessibility API. Nothing runs in the background, no
  screenshots, never password fields (`AXSecureTextField`). At most the last 4 000 characters of the field.
- **Where it goes:** to the configured AI provider, like a chat message. Privacy-Redact applies when it is on.
- **Inserting:** clipboard + ⌘V into the app that was in front; the previous clipboard text is put back afterwards.
- **Permission:** macOS *Accessibility*. The shortcut itself works without it: the small window then says what is
  missing. *Open System Settings* opens the right page, and Settings notices within a second that access was given.
  macOS ties the entry to the app's signature. An entry from the time Based was signed ad hoc still looks switched on
  but no longer counts; *Reset access* removes only Based's own entry (`tccutil reset Accessibility <bundle id>`), then
  it is switched on once more. With the Developer ID signature it should survive updates.
- **Shortcut doesn't open anything:** macOS uses ⌃⌥Space itself when several keyboard layouts are set up (next input
  source). Choose another one in Settings.
- **Limits:** apps that do not expose their fields to Accessibility (some Electron and browser fields) are not read;
  the window still writes from the instruction alone. Based itself in front: the window
  opens too, but reads nothing.
- Code: `apps/desktop/src-tauri/src/anywhere.rs` (reading, shortcut, pasting), `apps/web/src/desktop/anywhere.ts`
  (what is sent, the service in the main window), `AnywherePanel.tsx` (the window), capability `anywhere.json`.

## Lokale Vorschau und portable Installation

Die lokale Mac-Vorschau hat die Kennung `com.friedrich-ulrich.based.preview` und startet beim ersten Öffnen einen Server auf Loopback-Port 47823. Eine ausgeschaltete Einstellung bleibt erhalten. Das Mac-Fenster wartet auf eine authentifizierte Antwort, bevor Mail den Server verwenden kann. Die native App bietet Tailscale als explizite Option an. Die portable Web-App bleibt ausschließlich auf Loopback.

Im Verzeichnis `apps/desktop` baut `node scripts/build-preview.mjs --out /absoluter/neuer/ordner` die Mac-App mit vorher vorbereiteter Node-Laufzeit und dem lokalen Rust-Cache. `node scripts/build-portable.mjs --out /absoluter/neuer/ordner` packt getrennte Linux- und macOS-Archive mit plattformspezifischen Terminalmodulen. Im entpackten Ordner startet `sh Start-Based.sh` die Web-App und den Server. Die Anleitung [LIESMICH.md](../apps/desktop/portable/LIESMICH.md) beschreibt Kopplung, angemeldeten Hintergrunddienst, Ordnerzugriff und Konfiguration.

Beide Versionen lesen bei Bedarf eine benutzereigene Datei `.based-server.env` neben `local-server.sqlite` mit Modus 600. Bei der nativen Vorschau liegt sie unter `~/Library/Application Support/com.friedrich-ulrich.based.preview/`. Sie unterstützt die Modell- und GitHub-Einstellungen aus [project-background.md](project-background.md). Die automatische Sichtung verwendet das explizite Projektmodell und bleibt bis zur Freigabe in der Oberfläche aus.

Ein isolierter Test startet den frisch gebauten Server ohne echte Zugangsdaten in einem temporären Benutzerordner. Er prüft die Verfügbarkeit von GitHub-Import und Webhook-Konfiguration, Hintergrundmodell, ausgeschalteter automatischer Sichtung, freigegebenem Ordner und Mail. Er durchläuft eine vollständige Kopplung und wiederholt die Abrufe mit dem Geräteschlüssel. Es erfolgt kein Aufruf eines externen Modells oder von GitHub. Der Test läuft beim Build für die aktuelle Plattform und kann manuell wiederholt werden.

```sh
node scripts/verify-local.mjs "/Pfad/Based Preview.app"
node scripts/verify-local.mjs "/Pfad/Based-Web-Linux"
```
