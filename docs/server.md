# TS-based-server (`apps/server`)

Der TypeScript-Server aus Phase 3 (BSD-158, ADR 0011). Er spricht dasselbe Sync-v2-Protokoll wie der Swift-
`based-server` ([sync-protocol.md](sync-protocol.md)) auf demselben SQLite-Dateiformat und bietet MCP
([mcp.md](mcp.md)) und Echtzeit-Text über Hocuspocus (Yjs). Erster Schnitt: Sync, MCP-Seitenwerkzeuge, Hocuspocus.
Dazu Teilen (Freigaben, Links, Publish to web, [sharing.md](sharing.md)) und Sandboxen pro Lauf. Captures (`/capture`) gibt es nur im
eingefrorenen Swift-Server (`legacy/`, siehe „Offen“). Die Kommandozeile `based` liegt in `apps/cli`.

## Starten

```sh
pnpm --filter @based/server start -- --token "$(openssl rand -hex 24)" --db ./based.sqlite --port 8787
pnpm --filter @based/server start -- --stdio --db ./based.sqlite     # MCP für Desktop-Clients (kein Token nötig)
```

| Option | Umgebung | Standard | |
|---|---|---|---|
| `--token` | `BASED_TOKEN` | – | **Pflicht** für HTTP: ohne Token startet der Server nicht (Exit 2). Unter 16 Zeichen: Warnung |
| `--db` | `BASED_DB` | `based.sqlite` | Workspace (gleiches Format wie Swift-App und -Server) |
| `--port` | `BASED_PORT` | `8787` | |
| `--host` | `BASED_HOST` | `0.0.0.0` | |
| `--node` | `BASED_NODE` | `server` | HLC-Kennung der Server-Stempel; zwei Server am selben Workspace brauchen verschiedene |
| `--public-url` | `BASED_PUBLIC_URL` | – | eigene Adresse; ihr Origin bekommt CORS-Header |
| | `BASED_ALLOWED_ORIGINS` | – | weitere http(s)-Origins mit CORS-Headern, mit Komma getrennt. Die Based-Apps (`tauri://localhost`, `http(s)://tauri.localhost`) sind bei einem Server im Netz immer erlaubt, sonst käme die Mac- und iPhone-App nicht durch (11.12.2026); der Token bleibt Pflicht. Der lokale Server (`--local`) lässt weiter nur `BASED_APP_ORIGIN` zu |
| `--web-url` | `BASED_WEB_URL` | – | Adresse der Based-Web-App. Erst damit öffnen Gäste und Eingeladene eine geteilte Seite in Based („Open in Based“, Gast-Modus) und können kommentieren und bearbeiten; ohne sie zeigen Teilen-Links nur die Leseansicht, und das Share-Panel sagt das (`guestApp: false` in `/share/v1/me`). Ihr Origin bekommt CORS-Header. In `deploy/docker-compose.yml` durchgereicht |
| `--stdio` | | aus | MCP über stdin/stdout statt HTTP |
| `--sandbox` | `BASED_SANDBOX` | aus | `docker` oder `local`: Sandbox pro Lauf, Routen `/sandbox/*` |
| `--sandbox-dir` | `BASED_SANDBOX_DIR` | `<db>.sandbox` | Snapshot-Archive |
| | `BASED_LOG_LEVEL` | `info` | `debug` loggt jede Anfrage |
| | `BASED_WHISPER_BIN`, `BASED_WHISPER_MODEL` | – | BSD-231: `whisper-cli` (whisper.cpp ≥ 1.7) → Route `/local/transcribe` für Meeting Notes. Der lokale Server der Mac-App (`desktop`/`--local`) hat die Route auch ohne die Variable und sucht `whisper-cli` selbst (PATH der Login-Shell, `/opt/homebrew/bin`, `/usr/local/bin`); `GET` meldet dann `engineInstalled`. Modell: eigene Datei (`BASED_WHISPER_MODEL`) oder whisper-base aus dem Katalog, erst nach `POST /local/transcribe/model {"action":"download"}` geladen (Ordner `<db>.models`, Größe + SHA-256 geprüft); optional `BASED_WHISPER_THREADS` |
| | `BASED_FFMPEG_BIN`, `BASED_VOICE_GRACE_MS` | – | Abnahme Runde 2: `ffmpeg`, damit der Server Sprachnotizen vom Handy (webm, m4a) und von der Uhr (m4a) selbst dekodiert und ohne geöffnete App transkribiert (im Image gesetzt; sonst wird `ffmpeg` im PATH gesucht). Nur Dateien, deren erste Bytes ein bekanntes Tonformat zeigen, mit festem Demuxer. `GET /local/transcribe` meldet `decoder`. `BASED_VOICE_GRACE_MS` (Standard 20000): so lange hat eine offene App Vorrang |

Neben der Datenbank legt der Server `<db>.collab.sqlite` an (Y-Zustände für `/collab`).
Für Mail kommen `<db>.mail.sqlite` (Konten, Ordner, Nachrichten, geplante Mails) und
`<db>.mail.key` (Schlüssel für Passwörter und Versandaufträge, Rechte 0600) dazu. Beide Dateien sind für
[geplante Mails](mail-scheduling.md) erforderlich und bleiben außerhalb des Syncs. Siehe [mail.md](mail.md).
`<db>.connections.json` und `<db>.connections.key` entstehen, sobald jemand eine Anmeldung „auf allen Geräten“ nutzt
(Verbindungen, API-Schlüssel, Kalender-Links, Passwörter und Schlüssel für Agenten; [connections.md](connections.md), „One sign-in for every device“). Auch sie
bleiben außerhalb des Syncs und gehören zusammen in jede Sicherung (`deploy/backup.sh`, `deploy/update-server.sh`).

Ohne Token gibt es keinen Loopback-Sondermodus wie beim Swift-Server (`--insecure-public`): der TS-Server
verweigert den Start.

## Endpunkte

| Methode | Pfad | Zugriff | Body-Grenze | |
|---|---|---|---|---|
| GET | `/connections/v1` | Besitzer-Geräte | | Was am Server für alle Geräte liegt: Verbindungen, KI-Anbieter, Kalender-Links. Nie ein Geheimnis. `manage`: dieses Gerät darf ablegen |
| PUT | `/connections/v1/mcp/:id`, `/models/:kind`, `/calendars/:id` | Haupt-Token, angemeldete Geräte | | Anmeldung ablegen oder ersetzen; nur https-Adressen. Modellserver im eigenen Netz und im Tailnet auch über http (`keyNeedsHttps`, wie in der App) |
| DELETE | dieselben | Besitzer-Geräte | | Anmeldung vergessen |
| POST | `/connections/v1/mcp/:id/relay` | Besitzer-Geräte | 8 MB | eine MCP-Nachricht mit der abgelegten Anmeldung weiterreichen; 409 mit `signIn` = neu anmelden |
| GET | `/health`, `/` | öffentlich | | `{ok, name, impl: "ts", protocol: 2, time}` |
| GET | `/sync/v2/info` | Owner, Gast | | `{protocol, seq, oldestSeq, sync}`; `sync.whole`: dieser Zugang sieht den ganzen Workspace |
| POST | `/sync/v2/push` | Owner, Gast | 32 MiB | `{records, deletions}` → `{newer, seq, deleted}`; Gäste nach Rolle geprüft |
| GET, POST | `/local/transcribe` | Owner | 16 MiB | Nur mit `BASED_WHISPER_*`. GET → `{engine, ready}`; POST: WAV 16 kHz mono 16 Bit (`?language=de\|auto&prompt=…`) → JSON von `whisper-cli -oj`; ein Lauf nach dem anderen |
| POST | `/local/transcribe/model` | Owner | 1 KiB | `{action: download\|select\|cancel\|remove, id?}` für die Modelle aus dem Katalog (whisper-base, whisper-small – Standard –, whisper-large-v3-turbo); `download` und `select` machen das Modell zum gewählten. GET `/local/transcribe` zeigt `model` (das gewählte) und `models` (alle: installed, downloading, loaded, error, active). Dateien werden direkt auf die Platte geladen (Fortsetzen per Range) |
| POST | `/local/calendar/fetch` | Owner | 1 MiB | Kalender-Abo für die Startseite holen: `{url}` (https oder webcal) → Text des Kalenders (iCalendar). Nie ins eigene Netz, Weiterleitungen einzeln geprüft, höchstens 8 MiB und 20 s; 422, wenn die Adresse keinen Kalender liefert. Der Server speichert weder Adresse noch Inhalt |
| GET, POST | `/mail/v1/accounts` | Owner | 1 MiB | Mail ([mail.md](mail.md)): Konten lesen → `{accounts}`; anlegen (`MailAccountInput`) → 201 `{account}`. Vor dem Speichern werden IMAP- und SMTP-Anmeldung geprüft; 422 `{error, field}` bei Ablehnung, 409 bei doppeltem Konto. Das Passwort kommt nie zurück |
| POST | `/mail/v1/accounts/test` | Owner | 1 MiB | Nur prüfen, nichts speichern → `{ok: true}` oder 422 `{error, field}` |
| PATCH, DELETE | `/mail/v1/accounts/:id` | Owner | 1 MiB | Ändern (`MailAccountPatch`, auch `paused` und `signature` – bereinigt, höchstens 200 KB, `null` entfernt sie) → `{account}`; geänderte Zugangsdaten werden neu geprüft. Entfernen löscht das Konto und alle zwischengespeicherten Mails |
| POST | `/mail/v1/accounts/:id/sync` | Owner | 1 MiB | Jetzt abgleichen (antwortet, wenn fertig); 409 bei pausiertem Konto, 502 wenn der Mailserver nicht erreichbar ist |
| GET | `/mail/v1/folders?account` | Owner | | `{folders}` mit Rolle (`inbox`, `sent`, `drafts`, `archive`, `trash`, `junk`, `other`), Ungelesenen und Gesamtzahl |
| GET | `/mail/v1/threads?account&folder&q&unread&flagged&before&limit` | Owner | | Unterhaltungen eines Ordners (Rolle oder IMAP-Pfad, Standard `inbox`; ohne `account` alle Konten), neueste zuerst → `{threads, more}`. `limit` 1…100 (Standard 50), `before` = Zeit in ms zum Weiterblättern, `q` höchstens 500 Zeichen; `atOnce=1` antwortet bei einer Suche sofort mit dem Zwischenspeicher (`searching: true`), statt auf den Mailserver zu warten |
| GET | `/mail/v1/threads/:id` | Owner | | `{thread}` mit allen Nachrichten und Inhalt (Text, bereinigtes HTML, Angaben zu Anhängen); Inhalte holt der Server bei Bedarf vom Mailserver. Dazu `texts` (Kennzeichen der Texte): mit `?have=<texts>` fehlen `text` und `html`, wenn sie noch gelten (`same: true`) |
| GET | `/mail/v1/messages/:id` | Owner | | `{message}` |
| GET | `/mail/v1/messages/:id/attachments/:att` | Owner | | Bytes des Anhangs, immer `application/octet-stream` mit `Content-Disposition: attachment` und `nosniff` (nie als HTML ausgeliefert) |
| POST | `/mail/v1/messages/flags` | Owner | 1 MiB | `{ids, unread?, flagged?, flagColor?}` (höchstens 500 Kennungen) → `{ok: true}`. `flagColor` (`red` … `gray`) setzt die Flagge mit |
| GET, POST | `/agents/v1/browser` | Owner | 1 MiB | Browser für Agenten → `{available, enabled, canChange, sessions}`; ändern mit `{enabled}` oder `{forget: true}` ([agent-browser.md](agent-browser.md)) |
| POST | `/agents/v1/browser/act` | Owner | 1 MiB | `{agent, action}`: zusehen, übernehmen, zurückgeben → `{text, error?, jpeg?}` |
| GET, POST | `/mail/v1/agent-address` | Owner | 1 MiB | Mailadresse des Hauptagenten → `{address, choices}`; setzen mit `{address}`, `null` schaltet aus, nur Adressen verbundener Konten ([main-agent.md](main-agent.md)) |
| GET | `/mail/v1/searches` | Owner | | Gespeicherte Suchen mit der Zahl der ungelesenen Unterhaltungen (höchstens 99) → `{searches}` |
| POST | `/mail/v1/searches` | Owner | 1 MiB | Anlegen oder ersetzen: `{id?, name, q, accountId?, apply?}`, `apply` = `{to?, read?, flag?}` für neue Mail im Posteingang → `{search}`; 409 über 30 |
| POST | `/mail/v1/searches/delete` | Owner | 1 MiB | `{id}` → `{ok: true}`; Mails bleiben, wo sie sind |
| POST | `/mail/v1/messages/:id/invite` | Owner | 1 MiB | Auf eine Termineinladung antworten: `{answer}` (`accepted`, `tentative`, `declined`) schickt dem Einladenden eine Mail; `{eventId}` merkt den Termin im Based-Kalender dazu (`null` vergisst ihn) → `{invite}`; 409, wenn der Termin geändert oder abgesagt ist |
| POST | `/mail/v1/messages/:id/redirect` | Owner | 1 MiB | Eine Mail unverändert weiterreichen: `{to}` mit 1 bis 50 Adressen → `{ok: true}` |
| POST | `/mail/v1/messages/move` | Owner | 1 MiB | `{ids, to}` – `to` ist eine Rolle (`archive`, `trash`, `inbox` …) oder ein IMAP-Pfad → `{ok: true, moved?}`. `moved` nennt zu verlangten Kennungen die neuen, aber nur, soweit der Mailserver sie selbst genannt hat (COPYUID, RFC 4315); was dort fehlt, ist trotzdem verschoben. Undo und Redo der App nehmen diese Kennungen und finden die Nachrichten so auch nach einem Neustart des Servers |
| POST | `/mail/v1/send`, `/mail/v1/drafts` | Owner | 8 MiB | `MailSendInput` → `{ok: true}`. Senden über SMTP (Kopie in „Gesendet“, außer der Anbieter legt sie selbst ab); Entwurf per APPEND in „Drafts“. Betreff einzeilig, Text bis 4 MiB; mit `html` (bereinigt) als `multipart/alternative` |
| POST | `/mail/v1/threads/messages` | Owner | 1 MiB | `{ids}` → `{ids, threads}`: Kennungen von Unterhaltungen in die ihrer Nachrichten auflösen, ohne Inhalte zu laden |
| POST | `/mail/v1/threads/marks` | Owner | 1 MiB | `{ids, remind?, muted?}` – `remind` ist `{at, kind}` (`later` oder `no-reply`, höchstens ein Jahr voraus) oder `null` → `{ok: true}` |
| GET, POST | `/mail/v1/senders` | Owner | 1 MiB | VIP, blockierte Absender und „Bilder immer laden“ → `{senders}`; setzen mit `{address, name?, vip?, blocked?, images?}` → `{sender}` |
| POST | `/mail/v1/messages/:id/unsubscribe` | Owner | 1 MiB | Newsletter abbestellen (One-Click nach RFC 8058 oder Mail an die Liste) → `{unsubscribe}`; 409, wenn es nur über die Seite des Absenders geht |
| GET | `/mail/v1/wait?after&timeout` | Owner | | Long-Poll, 1…55 s (Standard 25) → `{seq, events}`; `events` sind die `mail.received` seit `after` (die letzten 200 bleiben im Speicher) |
| GET | `/local/brain` | Owner | – | BSD-541: Stand der Suche nach Bedeutung für `recall` → `{model, installed, downloading, loaded?, ready, runtime?, sections, pages, pending, bytes, error?}`. |
| POST | `/local/brain/model` | Owner | 1 KiB | `{action: download\|cancel\|remove}` für das Embedding-Modell aus dem Katalog (multilingual-e5-small, 135 MB, feste Quelle, Größe und SHA-256 geprüft, Ordner `<db>.models`). Nach dem Laden baut der Server den Index `<db>.vectors` im Hintergrund auf (abgeleitet, nie synchronisiert); `remove` löscht Modell und Index. Laufzeit: `onnxruntime-node`, wenn installiert, sonst `onnxruntime-web` (WebAssembly). `BASED_EMBED_THREADS` begrenzt die Kerne. |
| GET | `/sync/v2/pull?after&limit` | Owner, Gast | | Seiten, `limit` 1…5000 (Standard 500); Gäste gefiltert |
| GET | `/sync/v2/wait?after&timeout` | Owner, Gast | | Long-Poll, 1…55 s (Standard 25) |
| GET | `/p/<id>[/<page>]`, `/s/<secret>` | öffentlich | | Publish to web, Link-Landeseiten ([sharing.md](sharing.md)) |
| | `/share/v1/…` | Owner, Gast | 4 KiB | Freigaben, Links, Widerruf ([sharing.md](sharing.md)) |
| | `/sandbox/…` | Owner | | Läufe, Snapshots, Restore, Aufräumen (nur mit `--sandbox`) |
| POST | `/sync/push`, GET `/sync/pull` | Owner | | v1, abgeschaltet: antwortet immer 426 mit „Update Based“ |
| POST | `/mcp` | Owner | 32 MiB | MCP Streamable HTTP (zustandslos, JSON-Antworten) |
| GET/DELETE | `/mcp` | Owner | | 405 (kein SSE) |
| WS | `/collab` | Owner; Gast je Seite, Token in der Auth-Nachricht | 16 MiB/Nachricht | Hocuspocus, Dokument `text:<id>` (`page:<id>` seit BSD-407 Teil 4c abgewiesen) |

„Gast“ = Geräte-Token (`bdu_…`) oder Access-Link-Geheimnis (`bdl_…`); ein gültiger Gast-Token an einer Owner-Route
bekommt 403. Router-Kette wie Swift `ServerRouter` (ADR 0006): CORS-Preflight → Route (404, 405 mit `Allow`) →
Authentifizierung → Body lesen mit Grenze (413) → Handler. Erlaubte Origins merken sich den Preflight je Adresse bis
zu 2 h. Unterschiede zum Swift-Router: Auth kommt **vor** dem
Lesen des Bodys (Unangemeldete können keine 32 MiB hochladen); der Token wird nur aus `Authorization: Bearer`
gelesen (nie `?token=`) und in konstanter Laufzeit verglichen.

Timeouts: `headersTimeout` 30 s, `requestTimeout` 120 s (deckt den längsten Long-Poll von 55 s), `keepAlive` 5 s.

Logs: JSONL auf stderr (`t, level, category, message` + Felder). Nur Methode, Pfad ohne Query, Status, Dauer,
Anzahlen – keine Titel, Texte, Bodies oder Tokens. Fehler loggen nur den Fehlertyp.
Für Mail heißt das: nur Zähler (Ordner, neue Nachrichten, Empfänger) und die Art eines Fehlers (`auth`, `tls`,
`timeout` …) – nie Adressen, Betreffs, Inhalte oder Passwörter; die IMAP- und SMTP-Bibliotheken protokollieren nichts.

## Sync v2: Umsetzung

`SyncService` (`src/sync.ts`) = `WorkspaceStore` + `SqlitePersistence` aus `@based/sync`, wie der Swift-Server
Client-Code wiederverwendet. Eingehende Pushes werden als *remote* geloggt; `pull` liest das Change-Log.

- **Push** dekodiert streng (Zod-Schema aus `@based/core`): ein ungültiger Record → 400 für den ganzen Push (wie
  Swift `SyncPush`). Fehlendes `deletions` gilt als leer. Ungestempelte Löschungen stempelt der Server.
- **Pull** liest `limit + 1` Einträge, `more` = es gibt mehr. Ungültige Zahlen (`after=-1`, `after=x`) → 400
  (Swift nimmt dann still 0).
- **Wait** ist ereignisgesteuert: ein Store-Beobachter weckt wartende Anfragen (Swift fragt alle 400 ms ab).
  Schließt der Client die Verbindung, wird der Wartende sofort entfernt; beim Herunterfahren antworten alle.
- **seq** = `max(MAX(changes.seq), oldestSeq)`: bleibt monoton, auch wenn die GC die oberste Zeile entfernt.
- **Tombstone-GC** 5 s nach dem Start und dann stündlich: gestempelte Löschzeilen älter als 90 Tage, `meta sync.oldestSeq`
  steigt (gleicher Schlüssel und gleiches Format wie Swift, die Datei ist austauschbar).
- **v1** (`/sync/push|pull`) ist seit 28.12.2026 abgeschaltet und antwortet mit 426. Swift-Clients nutzen v1 nur nach
  einem 404 auf v2, also nie gegen diesen Server.
- Der Swift-Server legt beim Start eigene Records an (Agent-Brain-Datenbanken, Workspace-Record mit frischem
  Stempel); der TS-Server nicht. Er ändert beim Start nichts am Workspace.
- **Workspace-Record beim ersten Sync (BSD-179):** Gegen den Standard-Record des Swift-Servers („My Workspace“,
  Stempel = Startzeit, node `server`) verliert per Last-Writer-Wins der ältere Record eines Geräts – Name, Icon,
  Favoriten, Home-Seite, Teamspaces. Der TS-Server legt keinen solchen Record an (frischer Server: Change-Log leer).
  Übernimmt er eine Datei vom Swift-Server, steht der Record aber darin. Deshalb in `SyncService.push`: solange der
  Workspace-Record der unberührte, vom Server selbst gestempelte Standard ist (node = `--node`, Standardname, keine
  Favoriten/Teamspaces/Icon/Home-Seite), gewinnt der gepushte Record eines Geräts und bekommt einen frischen
  Server-Stempel (so erreicht er auch Geräte, die den Standard schon geholt haben). Kein neues Feld auf dem Draht.
  Der Swift-Server ist unverändert und hat den Fehler weiter. `test/fresh-server-workspace.test.ts`.

## Dateien (Assets, BSD-78)

`src/assets.ts`, Protokoll in `docs/sync-protocol.md` („Assets“). Blobs liegen als Dateien neben der Datenbank:
`<db>.assets/<ersten 2 Hex>/<sha256>`, angefangene Uploads in `partial/`, Vormerkungen der GC in
`unreferenced.json` (`--assets <dir>` / `BASED_ASSETS_DIR`, Grenze `--max-asset-mb` / `BASED_MAX_ASSET_MB`,
Standard 100). Was ein Gast mit Bearbeiten-Rechten insgesamt hochlädt, begrenzt `--guest-storage-mb` /
`BASED_GUEST_STORAGE_MB` (Standard 5120 je Gast oder Link, 0 = unbegrenzt; `docs/sharing.md`). Die SQLite-Datei bleibt unverändert (gleiches Format wie Swift). Der Router kennt dafür Pfadmuster
(`/sync/v2/asset/:hash`), `PUT` und `HEAD`; Auth und Body-Grenze (8 MiB je Stück) wie bei jeder Route, ins Log kommt
das Muster statt des Pfads. Aufräumen (`App.collectAssets`) läuft mit der Tombstone-GC. Backups müssen den
Assets-Ordner mitnehmen. `test/assets.test.ts`.

## MCP

`src/mcp.ts` mit `@modelcontextprotocol/sdk` (Protokollversionen laut SDK). Werkzeuge: `based_guide`, `search`,
`read_page`, `list_pages`, `create_page`, `append_markdown`, `replace_page_content`, `update_page`, `trash_page`,
`restore_page`, `list_trash`; Datenbanken (BSD-221): `list_databases`, `database_schema`, `query_database` (Suche
in allen Zellen, Sortierung nach Property, Seiten), `add_row` / `update_row` (Properties per Name, Werte als Text;
neue Select-Optionen werden angelegt, ungültige Werte werden vorher abgelehnt – keine halb angelegten Zeilen).
Noch nicht im TS-Server: Projekte, Runs, Inbox, Hauptagent, Skills als Prompts, Berechtigungsregeln. Ressourcen `based://docs/<topic>` (overview, markdown, safety) und
`based://page/<id>` (Liste: die ersten 500 Seiten). Seiten kommen als Markdown (`MarkdownExporter` aus
`@based/core`), Links auf Seiten als `based://page/<id>`; Markdown wird mit `MarkdownImporter` zu Blöcken, Links
auf `based://page/<id>` werden Erwähnungen. Änderungen sind lokale Änderungen des Servers und erreichen Geräte per
Sync v2. Werkzeugfehler (unbekannte Seite, Seite im Papierkorb) kommen als `isError`-Antwort.

## Echtzeit-Text (`/collab`)

`src/collab.ts`: `@hocuspocus/server` (v4) hinter dem eigenen HTTP-Server (`ws`, `noServer`). Ein Y.Doc je Seite,
Name `text:<id>`, Y.Map `texts` mit einem Y.Text je Textblock (`TextSession`, ADR 0016). **BSD-407 Teil 4c
(16.11.2026):** Die alten Seiten-Dokumente `page:<id>` (BlockNote, XML-Fragment `blocks`, `DocSession`) weist der
Server ab; ihr Inhalt steht in den Records, gespeicherte alte Zustände bleiben in `yjs_documents` unangetastet. Die
Absätze unten zur `DocSession` beschreiben die frühere Brücke; für `text:` gelten dieselben Regeln mit der
`TextSession`. Auth über die Hocuspocus-Auth-
Nachricht (Provider-Option `token`), unbekannte Seiten werden abgewiesen. Speichern 2 s nach der letzten Änderung
(spätestens 10 s) in `<db>.collab.sqlite`, Tabelle `yjs_documents(name, state, updated)`. Den Zustand einer endgültig
gelöschten Seite entfernt das stündliche Aufräumen, sobald ihre Löschung abgelaufen ist (90 Tage) und so lange auch
niemand darin geschrieben hat; `page:<id>` bleibt.

**Brücke Y.Doc ↔ Records (BSD-220, Teil 1):** Je geladenem Dokument läuft eine `DocSession` aus
`@based/editor/headless` (kopfloser BlockNote-Konverter, läuft in Node ohne DOM). Regeln:

- **Nur der Server füllt.** Gibt es noch keinen Y-Zustand, füllt der Server das Y.Doc aus den Records und setzt
  `based.origin = "server"` (Y.Map `based`). Ein Gerät übernimmt Records nie selbst in ein Dokument, das es mit
  `/collab` abgleicht (sonst doppelter Inhalt); ein lokal gefüllter Zustand ohne diese Markierung wird beim ersten
  Verbinden verworfen und durch den des Servers ersetzt (Client-Teil, BSD-220 Teil 2).
- **Text gewinnt über Yjs.** Y-Änderungen der Geräte schreibt der Server 120 ms nach der ersten als eine
  Store-Transaktion (frische HLC-Stempel), beim durchgehenden Tippen höchstens einmal je Sekunde und Seite – so
  erreichen sie Sync v2 und den Swift-Client. Zwei Geräte, die offline
  denselben Absatz ändern, behalten beide Änderungen (Yjs-Merge statt LWW).
- **Was bestätigt ist, steht in der nächsten Antwort** (27.12.2026): Yjs bestätigt sofort, der Record folgt erst nach
  120 ms bis 1 s. Vor jeder Antwort mit Records (Pull, zurückgegebene Blöcke eines Pushs) schreibt der Server deshalb, was
  aussteht (`Collab.flush`). Sonst hielte ein Gerät, das nach einem Funkloch gerade wieder da ist, seinen eigenen Text
  für dort gelöscht, und beim nächsten Zusammenführen stünde er doppelt da. War die Antwort schon unterwegs, als die
  Bestätigung kam, gilt der Text auf dem Gerät noch als offen (`SqlitePersistence.basesForReply`).
- **Records von außen** (Sync-Push eines Geräts ohne Yjs, Swift-Client, MCP, Agenten) übernimmt der Server per Diff
  ins Y.Doc; die Geräte bekommen sie über Yjs. Für solche Records gilt weiter LWW je Block gegen gleichzeitige
  Y-Änderungen desselben Blocks.
- **Kein Zustand geht verloren, den Geräte kennen:** Diffs aus dem Store speichert der Server sofort (vor dem
  Verteilen), Y-Änderungen der Geräte vor dem Materialisieren; beim Laden wird nach dem Nachziehen gespeichert.
- Ein Update, das nicht zum Schema passt, wird protokolliert (ohne Inhalt) und ändert keine Records.

**Eingeladene (27.12.2026):** Mitglieder, eingeladene Personen und Links hängen am selben Dokument, aber nur auf Seiten,
die sie über eine Freigabe lesen dürfen (`ShareService.canRead`, `rolePage`). „view“ und „comment“ verbinden sich nur
lesend. Geprüft wird beim Verbinden, vor jeder Nachricht, bei jeder Änderung an Freigaben, Links und Konten
(`share.onAccessChange`) und am Store (Seite verschoben oder im Papierkorb), dazu alle 15 s wegen ablaufender Links.
Darf jemand nicht mehr oder etwas anderes, endet die Verbindung (4401); das Gerät verbindet sich neu, wenn es noch darf.

- **Name und Kennung:** Der Server setzt den Namen eines Gastes (aus einer Adresse nur den Namen darin, über einen Link
  „Guest“), lässt ihn nur für sein eigenes Gerät sprechen und gibt ihm eine andere Kennung, wenn er die eines anderen nennt.
- **Teilnehmer:** Als „schreibt selbst live“ zählen beim Push nur Geräte dessen, der pusht (`SyncService.pushing`), und
  nur solche, die schreiben dürfen. Sonst könnte ein Gast Änderungen des Besitzers als veraltet gelten lassen.
- **Dateien:** Nennt ein Gast live eine fremde Datei, zählt der Verweis nicht, wie beim Push (`share-assets.ts`).
- **Tor:** Das öffentliche Tor (unten) hat weiter keinen `/collab`. Wer darüber kommt, schreibt über den normalen Sync.

**Web-Client, Y-Zustände (BSD-220 Teil 2):** Der Store-Worker legt den Y-Zustand jeder Dokument-Wurzel in
`ydocs.sqlite` neben dem Workspace ab (Tabelle `ydocs(root, state, updated)`, nie gesynct; eigene Datei wie
`history.sqlite`, damit `based.sqlite` für die Swift-App auf v3 bleibt). Der Editor holt den Zustand vor dem Öffnen
(`YDocStore.prepare`, Protokoll `ydocLoad`/`ydocSave`); fehlt er oder ist er kaputt, baut die `DocSession` ihn aus
den Records neu – die Records bleiben die Quelle.

**Web-Client an `/collab` (BSD-220 Teil 3):** Einstellung „Real-time text“ unter Sync & server › Advanced (Standard an
seit 26.12.2026; Ausschalten wird als `false` neben URL und Token gespeichert; das Token bleibt verschlüsselt und geht nur in die Hocuspocus-Auth-Nachricht).
Gilt für Seiten, die danach geöffnet werden. Regeln (`packages/editor/src/yjs/collab.ts`, `CollabBinder`):

- **Abstammung:** Ein gespeicherter Y-Stand mit `based.origin = "server"` wird sofort benutzt (auch offline) und
  verbunden. Sonst startet das Gerät mit leerem Y.Doc, wartet auf den ersten Abgleich (2,5 s; offline gar nicht)
  und fällt ohne Abgleich (offline, Seite dem Server noch unbekannt) auf Records + Sync v2 zurück.
- **Y.Doc ist die Quelle** (`DocSession` mit `collab: true`): Records werden aus dem Y.Doc abgeleitet, nie
  umgekehrt; Records, die per Sync ankommen, gehen nicht ins Y.Doc (der Server bringt sie über Yjs), stattdessen
  werden die lokalen Records wieder aus dem Y.Doc abgeleitet. Lokale Änderungen anderer Teile (Shell, Agent) werden
  erst nach diesem Ableiten per Diff übernommen.
- **Abgeleitete Records werden nicht gepusht** (`ChangeOrigin` „derived“, Spalte `changes.local = 2`): der Server
  schreibt dieselben Records aus dem Y.Doc. Ein Voll-Pull löscht sie nicht. Ist Echtzeit-Text aus (oder kein
  Server), werden noch nicht bestätigte abgeleitete Änderungen beim Start des Syncs doch gepusht
  (`promoteDerived`). Swift liest `local != 0` als lokal und pusht sie (altes LWW-Verhalten), die Datei bleibt
  austauschbar.

**Nach einer Unterbrechung zählt nur ein Weg** (`CollabBinder.settle`, 22.12.2026): Was offline getippt wird, steht im
Y.Doc und im Record. Kommt der Record zuerst an, legt der Server eigene Yjs-Items dafür an, und mit dem Y.Doc des
Geräts steht der Text doppelt da. Deshalb verbindet sich eine getrennte Seite nicht von selbst wieder. Vor jedem Push
fragt der Store-Worker die Tabs (`liveText`): Entweder bestätigt der Server zuerst das Y.Doc, oder es wird nach 3 s
verworfen, und der Text geht nur als Record. Nach einem Serverwechsel oder einer zurückgespielten Sicherung wird es immer
verworfen. Der Editor öffnet die Verbindung danach selbst neu, sobald alles gepusht ist. Der Server sichert den
Y-Zustand, bevor er Geräte-Text als Records schreibt, damit ein Absturz dazwischen nicht dasselbe auslöst.

Bekannte Grenzen: Eine neue Seite bekommt Echtzeit-Text erst beim nächsten Öffnen (der Server kennt sie vorher
nicht). Hat eine Seite lokale, noch nicht gepushte Änderungen und noch keinen Stand vom Server, öffnet sie ohne
Echtzeit-Text (BSD-252, `CollabBinder.unsynced`, Worker `pendingLocal`); nach dem Push verbindet das nächste Öffnen –
so überschreibt der Server-Stand nichts. Synced-Block-Originale hatten ein eigenes `/collab`-Dokument (`page:<id>`,
BSD-252) – entfallen mit BSD-407 Teil 4c; ihr Text läuft über die Records.

## Ordner-Sync über iCloud Drive (BSD-334, ADR 0015)

`--folder-sync <dir>` (oder `BASED_FOLDER_SYNC`) lässt den Server – gedacht für den lokalen Sidecar der Desktop-App –
zusätzlich über einen geteilten Ordner synchronisieren, z. B. `~/Library/Mobile Documents/com~apple~CloudDocs/Based`.
`--folder-device <id>` (Standard: der Knotenname) ist der Unterordner dieses Macs unter `devices/`. Alle 5 s eine Runde:
Änderungen der Clients (per Sync v2) gehen als Segment in den Ordner, Segmente der anderen Macs kommen in den Store und
damit per Pull zu den Clients; Anhänge unter `assets/<sha256>` (geprüft). Kompaktierung mit Cursor je Gerät, Zustand in
der Datenbank (überlebt den Neustart). Was in den Ordner muss, liest der Server aus dem Change-Log der Datenbank
(Cursor `pushedSeq`, BSD-431) – auch Änderungen kurz vor einem Absturz gehen nicht verloren; der Zustand wird nach
jedem Segment gesichert, und ein vorhandenes eigenes Segment wird nie überschrieben (Zähler = höchste Nummer im Ordner
+ 1). Was aus dem Ordner kam, geht nicht zurück. `GET /folder-sync` zeigt den Stand, `POST /folder-sync` startet eine
Runde.
Einschalten aus der App (Einstellungen → Sync) und Ordner-Wahl der Hülle folgen.

## Zeitpläne (BSD-243)

`src/scheduler.ts` prüft alle 30 s (`scheduleEvery`) die Zeitplan-Records aller Agenten und legt fällige Läufe als
Run-Records an (`queued`; Monatsbudget aufgebraucht → `cancelled` mit Grund) – dieselbe Regel wie die App
(`claimSchedule` + `scheduledRun` aus `@based/brain`). Wer den Termin zuerst weiterschiebt, legt den Lauf an; verpasste
Termine werden höchstens einmal nachgeholt.

Ausführen: Ist ein Anbieter eingerichtet (Abo-Anmeldung einer CLI oder API-Key, siehe unten; mit Anthropic-Key ist
das Standardmodell `claude-sonnet-5-5`), führt der Server wartende Läufe selbst aus – derselbe `AgentRunner` wie in der App (Lease am Run-Record, Besitzer `server`; ist die
App zugleich offen, übernimmt nur einer), mit den Workspace-Werkzeugen über den Server-Store. Ergebnis, Verbrauch und
Transkript (Chat) landen wie in der App am Run. MCP-Connections der Agenten laufen nur in der App. Ohne Anbieter
bleiben neue Läufe `queued`, bis die App sie ausführt. Ob der Server ausführt, meldet `GET /sync/v2/info` als `agents.runsOnServer` (für den Hinweis „läuft auf
dem Server“ / „nur bei offener App“ in der Oberfläche).

**Rückfragen in Hintergrundläufen.** Bei einer nötigen Freigabe sichert der Server das Transkript und den
Aufruf am Lauf (`needsYou`). Er gibt den Ausführungsplatz frei. Die App zeigt die Frage nach dem Sync an.
Ablehnen beendet den Lauf. Erlauben stellt ihn mit `resume` wieder in die Warteschlange des Servers.
Auch bei einer unterbrochenen Verbindung führt die App den genehmigten Serveraufruf nie selbst aus.

Beim Fortsetzen gelten die aktuellen Projektregeln und Budgets. Das serverseitige Journal (`EffectLedger`)
bindet die Freigabe an Lauf, Agent, Projekt, Chat, Aufruf, Werkzeug und Argumente. Sie gilt ab der Anfrage
24 Stunden für genau eine Ausführung. Auch nach einem Neustart kann eine bereits verwendete Freigabe keine
zweite Ausführung auslösen. Bei geänderten Eingaben fragt Based erneut. Ein unklarer Ausgang erfordert
eine Prüfung vor einem neuen Versuch. Die Tests in `apps/server/test/scheduler.test.ts` prüfen unter anderem
den Neustart und die vorübergehende Budgetreservierung durch einen anderen Lauf.

### Womit Läufe ausgeführt werden: Abo oder API-Key (11.12.2026)

`src/agent-engine.ts` (`ServerAgents`) wählt je Lauf den Anbieter. Der Server führt Läufe aus, sobald ein API-Key
gesetzt ist **oder** Coding-Sitzungen eingeschaltet sind (`--coding-root`, im Docker-Image voreingestellt).

| Anbieter (Präfix im Modell) | Einrichten |
| --- | --- |
| `claude` – Claude-Abo über Claude Code | in Based: Settings → Models → „Claude subscription“ → „Sign in on server“ (Claude Code meldet sich selbst an, Based reicht nur den Code von claude.ai weiter); von Hand: auf dem Server `claude` starten und `/login`; oder `CLAUDE_CODE_OAUTH_TOKEN` aus `claude setup-token` plus `BASED_CODING_ENV=claude=CLAUDE_CODE_OAUTH_TOKEN`. **Based Notes** (`BASED_CHANNEL=stable`, App und fertiges Image): nur von Hand mit `claude` und `/login` |
| `chatgpt` – ChatGPT-Abo über Codex | in Based: „ChatGPT“ → „Sign in on server“ (Einmal-Code für auth.openai.com); von Hand: auf dem Server `codex login --device-auth` |
| `gemini`, `opencode`, `copilot`, `cursor`, `grok`, `amp`, `goose`, `auggie`, `cline`, `droid`, `kilo`, `kimi`, `kiro`, `vibe`, `qwen`, `devin`, `hermes`, `pi-acp` – weitere CLIs über ACP (`CLI_AGENTS` in `@based/brain`) | CLI auf dem Server installieren und dort anmelden; angeboten wird sie, sobald ihr Befehl im PATH liegt. Based sieht die Anmeldung nicht. Im Image: Gemini CLI, OpenCode, Copilot (`BASED_EXTRA_CLIS`) |
| `anthropic` | `BASED_ANTHROPIC_API_KEY` |
| `openai`, `google`, `mistral`, `xai`, `deepseek`, `groq`, `openrouter` | `BASED_<NAME>_API_KEY` (OpenAI-kompatible Schnittstelle des Anbieters) |
| `ollama`, `compatible` | `BASED_OLLAMA_URL` bzw. `BASED_COMPATIBLE_URL` (+ `BASED_COMPATIBLE_API_KEY`) |

Welcher Anbieter: das Modell des Laufs (`claude/auto`, `chatgpt/high`, `openai/<modell>` …), wenn dieser Anbieter
eingerichtet ist. Bei einem Abo steht hinter dem Schrägstrich `auto` (Modell und Denkstufe der CLI), `low`/`high`
(Modell der CLI, Denkstufe), `<modell>`, `<modell>@<stufe>` oder `auto@<stufe>`; Modelle und Stufen nennt die CLI
selbst (`GET /coding/models`). Bietet die Anmeldung die Wahl nicht mehr an, läuft die Sitzung mit dem Standard der CLI
und sagt das im Verlauf. Ohne eingerichteten Anbieter gilt der Standard: `BASED_AGENT_MODEL=<anbieter>/<modell>` bzw. `BASED_AGENT_PROVIDER`, sonst der
Anthropic-Key, sonst ein anderer Key (braucht `BASED_AGENT_MODEL`), sonst die erste angemeldete CLI (Claude vor
ChatGPT). `BASED_AGENT_LOW_MODEL` gilt für Agenten über 80 % Budget.

Abo-Läufe sind eine Sitzung der unveränderten CLI des Anbieters (ACP, wie der Chat über „Claude plan“/„ChatGPT“),
mit den Workspace-Werkzeugen über das eigene `/mcp`; nach dem Lauf wird die Sitzung beendet. Based liest und speichert
keine Token. Ist niemand angemeldet, scheitert der Lauf mit dem Satz, was zu tun ist. Kosten in € gibt es bei Abo-Läufen
nicht (die CLI meldet nur Tokens), Budgets in € greifen dort also nicht.

Zustand für die Oberfläche: `GET /agents/v1/providers` (Owner) → `{ executes, providers: [{ id, name, kind: "plan" |
"key", ready, summary, fix, isDefault }] }`; nennt nie einen Schlüssel.

Führt der Server keine Läufe aus, tun es die offenen Apps. Damit ein Lauf nur auf einem Gerät beginnt, fragt die App vorher
`POST /agents/v1/runs/claim` (Owner) mit `{ run, attempt, owner }` → `{ granted }`. Die Zusage gilt fünf Minuten, steht nur im
Speicher und ist für denselben `owner` wiederholbar. Schränken Texte anderer den Lauf
ein, nennt die Antwort auch `personal` und `computes` ([Rechte](architecture/workspace-scope.md#zwei-rechte)). Ältere Server antworten 404, dann beginnt die App wie früher.

Abo-Verbrauch (12.12.2026, Vorbild Orca): `GET /agents/v1/usage` (Owner) → `{ usage: [{ id: "claude" | "chatgpt",
name, state: "ok" | "signedOut" | "expired" | "error", plan?, note?, windows: [{ label, usedPercent, resetsAt? }] }] }`.
Der Server fragt die beiden ursprünglichen Konten über Claude Code und Codex ab und hält das Ergebnis zwei Minuten.
Je nach Programm fehlen Verbrauch oder Zeitpunkt der Rücksetzung. Die Kontenliste zeigt den letzten manuellen Abruf je Konto.
Die App warnt in Agents ab 80 % und zeigt die Balken unter Agents → Runtimes (`apps/server/src/plan-usage.ts`,
`apps/web/src/team/planUsage.ts`).

Aufbau nach Orca (stablyai/orca, MIT): Agenten sind die CLIs der Anbieter mit der Anmeldung ihres Besitzers. Grenzen
der Anbieter (Stand 11.12.2026): Das Abo ist für die eigene Nutzung einer Person gedacht. Anthropic erlaubt Claude Code
und `claude -p` mit dem eigenen Abo, verbietet aber Diensten, Anfragen über Verbraucher-Abos zu leiten oder selbst
eine Claude.ai-Anmeldung anzubieten; OpenAI erlaubt die ChatGPT-Anmeldung in Codex für private Automatisierung, nicht
für gehostete oder kommerzielle Dienste. Für einen Server, den mehrere Menschen nutzen, oder ein verkauftes Produkt:
API-Keys.

### Schwärzen (28.12.2026)

Der Schalter „Redact sensitive details“ (Settings → Models → Privacy) gilt für die Geräte des Besitzers und für Läufe, die ganz am Server
laufen: Agenten und Routinen, Mail-Sortierung, Ideen, Projektplanung. Standard ist aus. Code:
`apps/server/src/run-redaction.ts`, in der App `apps/web/src/brain/redactSync.ts`; Tests: `run-redaction.test.ts`,
`redactSync.test.ts`.

- **API-Modelle:** Vor jedem Aufruf ersetzt der Server Namen, Adressen, Telefonnummern, IBANs, Kartennummern und Schlüssel
  durch Platzhalter und setzt sie in der Antwort zurück. Namen kommen aus dem Gedächtnis des Workspaces und aus der Liste in
  den Einstellungen. Ollama bekommt den Text unverändert.
- **Abo-Agenten:** Auftrag und Verlauf gehen mit Platzhaltern hinaus. Ruft die CLI ein Werkzeug von Based auf, setzt der
  Server die echten Angaben ein und schwärzt die Antwort. Einen Platzhalter, den es nicht gibt, lehnt er ab.
- **Nicht erfasst:** was die CLI selbst öffnet (Dateien, Webseiten, Befehle), Bilder und Bildschirmfotos. Die Erkennung
  arbeitet mit Regeln und Prüfsummen und findet nicht alles.
- **Abgleich:** Der Server hält die Einstellung. Ein Gerät ohne eigene Wahl übernimmt sie; haben Gerät und Server beide etwas geändert,
  gilt das Strengere. Das Protokoll nennt Ein- und Ausschalten (`run_redaction_changed`), nie Namen.

`GET /agents/v1/redaction` (Besitzer und Admins) → `{configured: false}` oder `{configured: true, enabled, kinds, names,
updatedAt}`; `POST` mit `{enabled, kinds, names}`. `GET /server/info` meldet `capabilities.runRedaction: 1`.

## Sandbox pro Lauf (BSD-161)

`src/sandbox.ts` (Port von Swift `Sandbox.swift`, `SandboxPart3/4.swift`). `DockerSandboxProvider` steuert die
`docker`-CLI über einen `CommandRunner`: ein Container je Lauf (`--init`, Labels `based.sandbox`/`based.run`,
`--cpus`, `--memory`, `--pids-limit`, `no-new-privileges`, `--cap-drop ALL`, optional `--network none`), Projekt-
ordner unter `/workspace/<projekt>`. Umgebung nur über `SandboxEnvironmentPolicy` (Allowlist; Namen, die nach
Geheimnis aussehen, nur ausdrücklich) und nur als `-e NAME` – Werte nie in argv, nie im Log; die docker-CLI selbst
bekommt nur `PATH`, `HOME`, `DOCKER_*`. Snapshot = `docker commit` + tar.gz des Ordners; Restore ersetzt den
Container und legt den alten Ordner als `<ordner>.before-restore-<zeit>` daneben. `LocalSandboxProvider` arbeitet
direkt im Ordner (Snapshots als tar.gz). `SandboxManager` hält die Sandboxen pro Lauf, beendet sie beim
Herunterfahren und findet verwaiste Container; Aufräumen alter Archive/Images/Sicherungen nur mit Bestätigung und
nur, was ein frischer Scan meldet. Owner-Routen `/sandbox/runs[/<run>]`, `…/snapshots`, `…/restore`, `…/stop`,
`/sandbox/leftovers`, `/sandbox/cleanup`. Gestartet werden Sandboxen vom Agenten-Laufzeitsystem, das im TS-Server
noch fehlt; der Treiber für Claude Code im Container ist nicht gebaut. Docker selbst ist ungeprüft (Tests mit
gemocktem Prozess); die lokale Variante läuft in den Tests mit echtem `tar`. Die Docker-Engine-API (statt CLI) ist
nicht umgesetzt.

## Öffentliches Tor fürs Teilen (Etappe 6, 12.12.2026)

Der Server bleibt im Tailnet. `BASED_SHARE_PORT` (`--share-port`) öffnet einen zweiten Port an `BASED_SHARE_HOST`
(Standard 127.0.0.1), der nur `/p/…`, `/s/…`, `/share/v1/…` und `/sync/v2/…` mit Link- oder Gast-Zugang durchlässt
(`Router.handlePublic`, `isPublicGateRoute`): keine Besitzer-Route, kein Owner-Token (403), kein Terminal, kein
Collab-WebSocket, kein MCP. Öffentlich wird er erst mit `tailscale funnel --bg --https=8443 http://127.0.0.1:8788`.
`BASED_SHARE_URL` (`--share-url`) ist die Adresse davor: Teilen-Links nutzen sie, `/share/v1/me` meldet sie als
`shareURL`, das Share-Panel sagt dann „Links open for anyone“. Getrennt von `BASED_PUBLIC_URL`, das in Docker die
Tailnet-Adresse ist. Test: `test/public-gate.test.ts`, E2E `apps/web/e2e/share-gate.spec.ts`.

### Formulare per Link (28.12.2026)

`form-routes.ts`, `form-page.ts`: „Share form“ in der Formular-Ansicht legt einen Link `/share/v1/form/<id>` an. Wer ihn hat,
antwortet ohne Based und ohne Konto; jede Antwort wird eine Zeile der Datenbank mit `createdBy: "g-form"` („Form response“).
Die Seite zeigt nur Titel, Beschreibung, Fragen und Auswahl, nie Antworten oder andere Properties, und wird bei jedem Aufruf aus
der Ansicht gelesen. Gesperrt, im Papierkorb oder ohne Fragen nimmt sie nichts an. Verwalten darf nur der Besitzer
(`GET/POST/DELETE /forms/v1/links/<Ansicht>`). „Stop sharing“ schließt die Adresse; erneutes Teilen gibt eine neue. Je Link
höchstens 60 Antworten in der Minute und 2.000 am Tag. Die Links stehen in der Tabelle `form_links` dieses Servers.

Voraussetzung ist `BASED_SHARE_URL` mit einer HTTPS-Adresse, die Fremde erreichen: die des Tors oben oder, wenn der Server
selbst schon öffentlich hinter HTTPS steht (Caddy), dessen eigene Adresse. Test: `test/forms.test.ts`, E2E `form-link.spec.ts`.
Agenten bekommen solche Zeilen mit dem Vermerk, dass der Text von außen kommt (`packages/brain/src/formText.ts`).

## Telefonregister fürs iPhone (CardDAV, 13.12.2026)

`carddav.ts`: die Personen aus Customers (CRM-Liste und eigene Personen-Datenbank, `allPeople`) mit Telefon oder
E-Mail als CardDAV-Adressbuch (RFC 6352, nur Lesen) unter `/carddav/` (`/.well-known/carddav` → 301). Anmeldung HTTP
Basic, Benutzer `based`, Passwort `HMAC(owner token, "based-carddav-v1")` (öffnet nur das Adressbuch). Läuft vor dem
Router (eigene Methoden PROPFIND/REPORT), nie am öffentlichen Tor. Einrichtung: `GET /contacts/v1/phone` (Besitzer)
liefert Server, Benutzer, Passwort und den Profil-Link `/contacts/v1/profile/<passwort>.mobileconfig` (Apple-Profil
`com.apple.carddav.account`); in der App unter Customers → „Contacts on your iPhone…“ als QR-Code. Änderungen holt iOS
über den CTag. Test: `test/carddav.test.ts`, E2E `apps/web/e2e/phone-contacts.spec.ts`.


## Kontakte-Abgleich mit dem Handy (CardDAV-Client, 14.12.2026)

`contacts-sync.ts` gleicht die Personen (`allPeople`) in beide Richtungen mit dem Adressbuch eines Kontos unter
Connections ab, das einen Kalender über CalDAV hat (iCloud → `contacts.icloud.com`, Fastmail → `carddav.fastmail.com`,
sonst dieselbe Adresse wie der Kalender). Die Kontakte-App verteilt das Adressbuch selbst auf iPhone, Mac und Watch;
am Handy ist nichts einzurichten. Regeln (Drei-Wege je Feld, das Handy gewinnt bei gleichem Feld, Löschen am Handy →
archivieren, viele Löschungen auf einmal → `held`) in `packages/brain/src/crm/contacts-sync.ts`; vCards werden nur in
den fünf Feldern geändert (`contacts-vcard.ts`). Stand je Konto in `<db>.contacts.json` (Modus 600), nicht im
Arbeitsbereich. Läuft alle 5 Minuten und 20 s nach Änderungen im Store. Routen (Besitzer): `GET /contacts/v1/sync`,
`PUT /contacts/v1/sync/:id {enabled}`, `POST /contacts/v1/sync/:id/run {allowDeletes?}`. In der App: Customers →
⋯ → „Sync contacts…“. Outlook (`microsoft-contacts.ts`, Anmeldung mit Code, `BASED_MICROSOFT_CLIENT_ID`) und jeder
CardDAV-Server (`provider: "carddav"` mit `server`) stehen in `contact-sources.ts`, Test `test/contact-providers.test.ts`. Google Contacts allein (`POST /contacts/v1/sources/google/start`)
nimmt den Google-Client, den der Server für Gmail schon hat (`BASED_GMAIL_CLIENT_ID`/`_SECRET`), wenn das Formular
keinen eigenen mitschickt; `GET /contacts/v1/sources/google/client` → `{configured}` sagt dem Formular, dass es nicht
noch einmal danach fragen muss (`test/contacts-google-client.test.ts`). Tests: `test/contacts-sync.test.ts`,
`packages/brain/test/contacts-sync.test.ts`, E2E `apps/web/e2e/phone-contacts.spec.ts`.

## Behaltene Beeper-Chats (02.01.2027)

Nur mit `BASED_BEEPER_TOKEN_FILE` und nur für Chats, bei denen der Besitzer „Keep up to date“ einschaltet
([Ablauf und Grenzen](beeper.md#chats-auf-dem-host-behalten)). `POST /beeper/v1/read` und `POST /beeper/v1/kept`
sind dem Besitzer vorbehalten, Mitglieder erhalten 403. Stand in `<db>.beeper` (AES-256-GCM), Schlüssel in
`<db>.beeper.key`, beide Modus 600 und nicht im Sync-Protokoll. `deploy/backup.sh`, `deploy/update-server.sh` und
`deploy/restore.sh` nehmen beide Dateien nicht mit: Nach einer Wiederherstellung die Chats neu auswählen.

- Daneben kann `<db>.beeper.removed` liegen (gelöscht, aber noch nicht von der Platte entfernt; der Dienst versucht es
  weiter) und `<db>.beeper.unreadable` (beschädigt oder Schlüssel fehlt; bleibt bis „Delete all copies“).
- Die Dateirechte trennen nur Benutzer voneinander. Prozesse unter der Kennung des Diensts können Bestand, Schlüssel
  und Token lesen. Wer das nicht möchte, startet Agenten und andere Programme unter einem eigenen Benutzer.
- `inventory` nennt nur Namen und Zeiten und fragt Beeper nicht. `list` gibt nach einem Start erst dann Nachrichten
  heraus, wenn Beeper Token und Person bestätigt hat. `dropAll` löscht alle Dateien samt Schlüssel.
- Ohne `BASED_BEEPER_TOKEN_FILE` löscht der Dienst alles beim Start. Scheitert das, steht es nur im Protokoll: Dateien
  dann von Hand entfernen.

Code: `apps/server/src/beeper-kept.ts`, `apps/server/src/beeper-file.ts`, Test: `apps/server/test/beeper-kept.test.ts`.

## Based-Konto: Anmelden mit E-Mail und Passwort (21.12.2026)

Statt das Haupt-Token (`BASED_TOKEN`) in jedes Gerät einzutragen, meldet sich der Besitzer mit einem Konto an. Das
Konto liegt in der Datenbank dieses Servers (`owner_account`), nirgends sonst; der Server verschickt keine Mail.
Code: `apps/server/src/account.ts`, Oberfläche: Settings → Sync & server → „Based account“ und der Startbildschirm
(„Open an existing workspace“).

- **Anlegen:** einmal, von einem Gerät mit dem Haupt-Token (Settings → Sync & server → „Create account…“). E-Mail
  ist nur der Anmeldename. Passwort mindestens 12 Zeichen, gespeichert als scrypt-Hash mit eigenem Salt.
- **Anmelden:** `POST /account/v1/login` legt ein eigenes Gerät an und gibt dessen Geräte-Token (`bdo_…`) zurück;
  das Passwort wird auf dem Gerät nie gespeichert. Angemeldete Geräte stehen in der Geräteliste (`signedIn`) und
  lassen sich dort einzeln widerrufen. Sie dürfen Geräte koppeln, MCP-Zugänge anlegen und widerrufen – wie bisher
  nur das Haupt-Token. Ein nur gekoppeltes Gerät (QR-Code) darf das weiterhin nicht.
- **Haupt-Token von außen abschalten:** „Server token from other devices → Turn off…“ (nur von einem angemeldeten
  Gerät, mit Passwort, und nur wenn Wiederherstellungs-Codes bestehen). Danach gilt das Haupt-Token nur noch für
  Anfragen vom Server selbst (Loopback ohne Proxy-Header) – so laufen die Agenten des Servers und ihr MCP-Zugang
  weiter. Mac-App, Web, iPhone und das `based`-Werkzeug müssen vorher angemeldet oder gekoppelt sein; MCP-Clients
  mit eigenem `bdm_…`-Token und gekoppelte Geräte sind nicht betroffen. Das CardDAV-Passwort (aus dem Haupt-Token
  abgeleitet) gilt weiter.
- **Wiederherstellung:** acht Einmal-Codes (nur als Hash gespeichert), beim Anlegen einmal gezeigt, neu erzeugbar
  unter „Manage → New recovery codes…“. Ein Code setzt auf dem Startbildschirm („Forgot password?“) ein neues
  Passwort; dasselbe geht in Settings → Sync & server (Adresse eintragen → „Forgot password?“). Dabei
  enden alle anderen Zugänge des Besitzers: angemeldete und gekoppelte Geräte und verbundene Apps (auch mit eigenem
  `bdm_…`-Token); sie werden danach neu angemeldet oder gekoppelt. Dasselbe tut „Sign out my other devices“ beim
  Ändern des Passworts, nur das eigene Gerät bleibt. Geräte von Admins und das Haupt-Token bleiben. Die Codes gibt es nur einmal: der Dialog schließt allein über „I saved them“
  (kein Esc, kein Klick daneben). Sind Passwort und Codes weg: an der Konsole des Servers
  `docker compose run --rm based --account-reset` (ohne Docker: `based-server --account-reset --db <Datei>`), dann
  den Server neu starten. Das entfernt Konto, Codes und angemeldete Geräte; Arbeitsbereich und gekoppelte Geräte
  bleiben, das Haupt-Token gilt wieder von überall.
- **Geräte (Abnahme 22.12.2026):** Settings → Sync & server zeigt an jedem Server, den das Gerät verwalten darf
  (Haupt-Token oder angemeldet; auch ohne HTTPS, z. B. im Tailnet), „Add a device“ mit QR-Code (siehe „Neues Gerät verbinden“) und die Liste
  „Devices“: dieses Gerät zuerst, je Gerät „Signed in“ oder „Paired“ und „last seen“, „Revoke“ mit Rückfrage (nicht
  für das eigene Gerät). Am eigenen lokalen Server der Mac-App steht beides unter „This computer“. Ein abgemeldetes
  oder widerrufenes Gerät liest „This device no longer has access to the server“ statt der Rohmeldung
  (`apps/web/src/shell/syncProblem.ts`) und bekommt „Sign in again…“ (ohne Konto: trennen und neu koppeln). Die
  lokal gespeicherten Seiten bleiben. Derselbe Satz steht mit einer Aktion über jeder Ansicht
  (`apps/web/src/shell/SyncDenied.tsx`, Baustein `BasedInlineStatus`), nicht nur in den Einstellungen: „Sign in
  again…“ führt nach Settings → Sync & server und öffnet dort den Dialog (ohne Konto: „Reconnect…“).
- **Neues Gerät verbinden (26.12.2026):** „Add device“ zeigt sofort einen QR-Code. Das neue Gerät scannt ihn (Kamera
  oder „Scan QR code“ in Based), zeigt eine Zahl, und man tippt sie am ersten Gerät an. Ohne Kamera genügen Adresse und
  ein kurzer Code (`XXXX-XXXX`). Der Code gilt zwei Minuten und einmal; ein dauerhaftes Token steht nie darin. Eine
  falsche Zahl beendet die Kopplung, ebenso ein zweites Gerät mit demselben Code (abfotografiert). Ablauf am Server:
  `/pairing/start` → `{ticket, code}`, `/pairing/claim` mit `ticket` oder `code` und optional `name`, `/pairing/status`
  → bei `claimed` drei Zahlen (`choices`), `/pairing/approve` mit `picked: true`. Ältere Apps schicken die sechs
  Ziffern ohne `picked` und dürfen sich vertippen. Eine offene Seite erneuert ihren Code mit `renews`; läuft
  inzwischen eine andere Kopplung, antwortet der Server 409. Geht die Antwort mit dem Schlüssel verloren, bekommt
  derselbe Beleg einen neuen, solange der alte unbenutzt ist. Geht schon die Antwort auf den Code verloren, darf dasselbe
  Gerät ihn noch einmal schicken: `/pairing/claim` nimmt dafür optional `attempt` (Zufallskennung des Geräts, 32 Bytes in
  Base64url, am Server nur gehasht im Speicher) und gibt bei derselben Kennung denselben Beleg und dieselbe Zahl, solange
  der Code gilt. Eine andere oder keine Kennung zählt wie bisher als zweites Gerät. `/pairing/cancel` meldet `issued: true`, wenn das Gerät
  schon verbunden ist. Nur gescannte Geräte können selbst keine weiteren hinzufügen, dafür
  melden sie sich mit dem Konto an. Ein Server im Tailnet ist nur mit Tailscale am neuen Gerät erreichbar.
- **Schutz vor Raten:** falsche Passwörter und Codes zählen in der Sperre je Adresse (siehe unten). Zusätzlich je
  Anmeldename: nach 30 Fehlversuchen in 10 Minuten (über alle Namen: 100) nimmt der Server so lange keine neue
  Anmeldung von unbekannten Adressen an (`429`). Ausgenommen sind Adressen, von denen in den letzten 30 Tagen seit dem
  Start eine gültige Anmeldung kam (nie lokale und private, dahinter könnte ein Proxy stehen); dort gilt nur die Sperre je Adresse. Angemeldete Geräte zählen auch bei heiklen
  Änderungen für sich, und ein Wiederherstellungs-Code geht auch während dieser Grenze.

| Methode | Pfad | Zugriff | Zweck |
| --- | --- | --- | --- |
| GET | `/account/v1/status` | öffentlich | `{configured}` – mehr sieht niemand ohne Anmeldung |
| GET | `/account/v1` | Owner | `{configured, login, tokenRemote, recoveryCodes, session, manage}` |
| POST | `/account/v1/setup` | Haupt-Token | `{login, password}` → 201 `{login, recoveryCodes}`; 409, wenn es ein Konto gibt |
| POST | `/account/v1/login` | öffentlich | `{login, password, name?}` → 201 `{device, token}`; 401, 429 |
| POST | `/account/v1/recover` | öffentlich | `{login, code, password, name?}` → 201 `{device, token}`; der Code gilt einmal |
| POST | `/account/v1/logout` | angemeldetes Gerät | widerruft dieses Gerät |
| POST | `/account/v1/password` | verwaltend | `{current, password, signOutOthers?}` → `{signedOut}` |
| POST | `/account/v1/recovery-codes` | verwaltend | `{current, keepUntilReceived?}` → 201 `{recoveryCodes, batch?}`; alte Codes verfallen, mit `keepUntilReceived: true` erst nach der Bestätigung |
| POST | `/account/v1/delete` | verwaltend | `{current, secondFactor?}` → `{signedOut}`; löscht Konto, Codes, zweiten Faktor, Firmen-Verbindung, Anmeldungen und verbundene Apps. Seiten, Mitglieder und gekoppelte Geräte bleiben, das Haupt-Token gilt wieder überall |
| POST | `/account/v1/token-access` | verwaltend | `{current, remote}`; Abschalten nur von einem angemeldeten Gerät |

MCP-Clients wie claude.ai melden sich seit dem 24.12.2026 mit diesem Konto an (OAuth 2.1, `mcp-oauth.ts`,
docs/mcp.md „Sign in from Claude“): öffentlich sind dafür `/.well-known/oauth-protected-resource[/mcp]`,
`/.well-known/oauth-authorization-server`, `POST /oauth/register`, `GET/POST /oauth/authorize`, `POST /oauth/token`
und `POST /oauth/revoke`. Der Zugang steht als MCP-App in der Geräteliste und ist dort einzeln widerrufbar.

Noch nicht gebaut: Passkeys als zweiter Weg, Anmeldung im `based`-Werkzeug (es nimmt
weiter ein Geräte-Token).

## Mitglieder: mehrere Konten je Server (24.12.2026)

Neben dem Konto des Besitzers gibt es Konten für weitere Personen, jedes mit eigener E-Mail und eigenem Passwort.
Code: `apps/server/src/members.ts`, Tests: `apps/server/test/members.test.ts`. Das Konto des Besitzers
(`owner_account`) bleibt, wie es ist; die neuen Konten liegen in eigenen Tabellen derselben Server-Datenbank
(`member_accounts`, `member_codes`, `member_devices`). Ein Server von vorher verhält sich unverändert, ein älterer
Server lässt die Tabellen liegen.

| Rolle | Darf | Token |
| --- | --- | --- |
| Besitzer | alles, dazu sein eigenes Konto (Passwort, Codes, Haupt-Token) | Haupt-Token oder `bdo_…` |
| `admin` | arbeitet im ganzen Arbeitsbereich wie der Besitzer (auch Mail, Agenten, MCP), verwaltet Mitglieder, koppelt eigene Geräte und Apps; nicht das Konto des Besitzers, nicht andere Admins oder die eigene Rolle, keine Coding-Sitzungen und kein Terminal, nicht die Geräte des Besitzers oder anderer Admins | `bdo_…` |
| `member` | sieht und ändert nur, was über Teilen freigegeben ist (Rollen je Seite, `docs/sharing.md`); zu Beginn nichts. Erreicht weder Agenten noch Mail noch MCP | `bdu_…` |

- **Einladen:** `POST /members/v1/invites` gibt einen Einmal-Code (`bdi_…`, 7 Tage). Der Server verschickt keine
  Mail: wer verwaltet, gibt den Code weiter. Mit `POST /members/v1/join` setzt die Person ihr Passwort und ist
  angemeldet. Ein neuer Code für dieselbe Adresse ersetzt den alten.
- **Anmelden:** dieselbe Route wie beim Besitzer, `POST /account/v1/login`. Die Antwort trägt zusätzlich `role`
  (`owner`, `admin`, `member`). Je Versuch läuft genau eine Passwortprüfung, egal wem die Adresse gehört.
- **Seiten freigeben:** ein Mitglied ist ein Nutzer des Teilens (`shareUser` in der Liste); Freigaben wie bisher über
  `POST /share/v1/grants`. Anders als ein eingeladener Gast kann es sich auf mehreren Geräten anmelden und sein
  Passwort ändern.
- **Rolle ändern, entfernen, Passwort vergessen:** Rollenwechsel und Entfernen beenden alle Anmeldungen der Person;
  Entfernen löscht auch ihre Freigaben. Ein vergessenes Passwort setzt ein Einmal-Code zurück
  (`POST /members/v1/accounts/:id/reset`, einlösen wieder mit `/members/v1/join`).
- **Was ein Konto anlegt, endet mit ihm:** Geräte und App-Zugänge (MCP), die ein Admin anlegt oder koppelt, gehören
  zu seinem Konto. Rollenwechsel und Entfernen beenden sie mit, ebenso Einmal-Codes, die er ausgestellt hat, eine
  offene Gerätekopplung und die Links, Einladungen und veröffentlichten Seiten des Teilens, die ein Admin oder Mitglied
  angelegt hat (`by` am Link; auch über eine App oder einen Agenten). Hat jemand die Rolle eines fremden Links
  angehoben, gilt danach wieder die vorherige (`raised`). Gäste, die über so eine Einladung schon beigetreten sind,
  bleiben und stehen im Teilen-Menü der Seite.
- **Admins verwaltet nur der Besitzer:** einladen, ernennen, zurückstufen, zurücksetzen und entfernen; ein Admin bekommt
  dafür 403. Sonst könnte er sich über einen selbst eingelösten Code ein zweites Admin-Konto behalten.
- **Konten mit einem Code vom Admin:** löst jemand den Code eines Admins ein (Einladung oder Zurücksetzen), könnte es der
  Admin selbst gewesen sein. Das Konto trägt deshalb dessen Adresse (`codeBy`), die Liste zeigt sie, und die Rückfrage
  beim Entfernen oder Zurückstufen des Admins nennt diese Konten und bietet an, sie mit zu entfernen; setzt der Besitzer das Passwort
  zurück, verschwindet der Hinweis. Im Protokoll steht der Aussteller am Beitritt und am Zurücksetzen (`codeFrom`).
- **Was jemand anderen gegeben hat (28.12.2026):** Beim Entfernen und beim Rollenwechsel zeigt die App Konten mit einem Code
  dieser Person und die Rechte an Seiten, die sie vergeben hat. Beides bleibt bestehen, außer man wählt es aus; dann endet
  es im selben Schritt. Hat die Person ein Recht nur erhöht, gilt wieder das vorherige (`raised` an der Freigabe). Rechte
  von vor dieser Version nennen niemanden und fehlen in der Liste. Was ein mit entferntes Konto selbst vergeben hat, wird
  nicht weiter verfolgt.
- **Nur für den Besitzer** (`ownerOnlyRoute`, Admins bekommen 403): das Adressbuch-Passwort (`/contacts/v1/phone`) und das
  Webhook-Geheimnis von GitHub (`/github/v1/connection/webhook`), weil sie für alle gelten und das Konto überlebten;
  Coding-Sitzungen, ihr Terminal und die Abo-Anmeldungen (`/coding/*`), weil man damit Befehle am Server ausführt und
  das Haupt-Token lesen könnte. Den Stand der Modelle lesen Admins weiter.
- **Einem Admin vertraut man den Server an** (Entscheidung vom 24.12.2026): Hintergrund-Agenten mit Abo laufen über eine CLI
  (Claude Code, Codex …), die Befehle am Server ausführt. Ein Admin schreibt ihre Aufträge und erlaubt ihre Rückfragen und
  kann so an alles kommen, auch an das Haupt-Token. Die Sperren oben schützen vor Versehen und einzelnen Zugängen, nicht vor
  einem Admin, der es darauf anlegt. Wer einen solchen Admin entfernt, wechselt danach `BASED_TOKEN`.
- **Agenten-Sitzungen kennen das Haupt-Token nicht:** für das eigene `/mcp` bekommen sie ein Token `bds_…`
  (`self-access.ts`). Es gilt nur für diese Sitzung mit ihrem Lauf, nur vom Server selbst aus und endet mit ihr.
- **Widerruf gilt sofort:** wird ein Gerät entfernt (auch eines des Besitzers), schließt der Server dessen offene
  `/collab`- und Terminal-Verbindungen; vorher galt eine offene Verbindung bis zum nächsten Verbindungsaufbau.
- **Schutz vor Raten:** falsche Passwörter und Codes zählen in der Sperre je Adresse des Anfragenden; zusätzlich
  sperren 30 falsche Passwörter in 10 Minuten das eine Konto, an dem geraten wurde, nicht die anderen.
- **Apps über die Anmeldeseite (OAuth, `mcp-oauth.ts`):** dort meldet sich weiter nur der Besitzer an; Mitglieder und
  Admins kommen über diese Seite nicht hinein. Ein Admin verbindet Apps über „Connect AI apps“ (Token), und der Zugang
  endet mit seinem Konto.
- `--account-reset` betrifft nur das Konto des Besitzers. `GET /server/info` meldet `capabilities.members: 1`.

| Methode | Pfad | Zugriff | Zweck |
| --- | --- | --- | --- |
| GET | `/members/v1` | verwaltend | `{owner, members[], invites[]}`; je Mitglied `id, login, name, role, signedIn, codeBy?`, bei `member` auch `shareUser, pages` |
| POST | `/members/v1/invites` | verwaltend | `{login, role, name?}` → 201 `{id, code, expiresAt}`; 409 bei vergebener Adresse; 403, wenn ein Admin einen Admin einlädt |
| DELETE | `/members/v1/invites/:id` | verwaltend | Code zurückziehen |
| POST | `/members/v1/accounts/:id/role` | verwaltend | `{role}` → `{signedOut}`; nicht für sich selbst |
| POST | `/members/v1/accounts/:id/reset` | verwaltend | → 201 `{code}` zum Zurücksetzen des Passworts |
| GET | `/members/v1/accounts/:id/given` | verwaltend | `{accounts: [{id, login, name, role}], access: [{person, login?, page, role, from?}]}`: was dieses Konto anderen gegeben hat |
| POST | `/members/v1/accounts/:id/remove` | verwaltend | wie DELETE, dazu `{endAccounts?: [Kennung], endAccess?: true}`; `…/role` nimmt beide Felder auch |
| DELETE | `/members/v1/accounts/:id` | verwaltend | entfernt Konto, Anmeldungen und Freigaben; nicht für sich selbst |
| POST | `/members/v1/join` | öffentlich | `{code, password, name?, device?}` → 201 `{token, role, login, name}`; der Code gilt einmal |
| GET | `/members/v1/me` | jede Anmeldung | `{role, login?, name?, manage}`; Gäste über einen Link: `role: "guest"` |
| POST | `/members/v1/me/password` | Mitglied, Admin | `{current, password, signOutOthers?}` → `{signedOut}` |
| POST | `/members/v1/me/delete` | Mitglied, Admin | `{current, secondFactor?}` → `{signedOut}`; nur mit Firmen-Login: `{confirm: <eigene Adresse>}`. Löscht das eigene Konto; Seiten bleiben im Arbeitsbereich, das Protokoll nennt die Adresse bis zum Ende seiner Aufbewahrung |
| POST | `/members/v1/me/logout` | Mitglied, Admin | meldet dieses Gerät ab |

Noch nicht gebaut: eigene Mail-, Kalender- und Agenten-Bereiche je Mitglied (ein Mitglied arbeitet heute nur an
freigegebenen Seiten).

## Zweiter Faktor (24.12.2026)

Nach dem Passwort fragt Based zusätzlich nach dem sechsstelligen Code einer Authenticator-App (TOTP, RFC 6238). Jede
Person schaltet ihn für sich ein: Besitzer und Admins unter Settings → Sync & server → „Based account“ → „Turn on two-step
sign-in…“, Mitglieder im Menü mit ihrer Adresse unten links. Ohne diesen Schritt ändert sich an einem Server nichts.

- **Wo der Code verlangt wird:** beim Anmelden in der App, auf der Anmeldeseite für Claude (OAuth) und überall, wo die App
  das Passwort noch einmal verlangt (Passwort ändern, neue Codes, Server-Token, Firmen-Login einrichten, Regeln für alle Agenten, ausschalten). Der Server
  sagt erst nach dem richtigen Passwort, dass ein Code fehlt (`secondFactor: true`). Jeder Code gilt einmal; falsche
  Codes zählen wie falsche Passwörter zur Sperre.
- **Telefon weg:** Beim Einschalten entstehen neue Wiederherstellungs-Codes, frühere verfallen. Einer davon ersetzt den Code aus der
  App. Sind auch die weg: Der Besitzer schaltet den zweiten Faktor eines Mitglieds in der Mitgliederliste aus (Admins
  dürfen das nicht); für den Besitzer selbst hilft `--account-reset` an der Konsole.
- **Antwort verloren:** Neue Codes ersetzen die alten erst, wenn die App den Empfang bestätigt (sie tut das von selbst) oder
  jemand einen neuen Code benutzt. Bis dahin gelten beide Listen; die Zahl in den Einstellungen zählt nur die bestätigten.
- **Was er nicht schützt:** Das Haupt-Token des Servers und gekoppelte Geräte brauchen keinen Code. Wer den zweiten
  Faktor ernst meint, schaltet „Server token from other devices“ ab, sobald alle Geräte angemeldet sind.
- **Schlüsseldatei:** Die Geheimnisse liegen mit AES-256-GCM verschlüsselt in der Datenbank, der Schlüssel daneben in
  `<db>.signin.key` (nur für den Server lesbar, entsteht erst beim ersten Bedarf). `backup.sh` und `update-server.sh`
  sichern ihn mit. Eine Sicherung ohne diese Datei stellt den zweiten Faktor und den Firmen-Login nicht wieder her.

### Zweiter Faktor für alle (28.12.2026)

Der Besitzer oder ein Admin kann ihn für alle Konten verlangen: Settings → Sync & server → „Two-step sign-in for
everyone“ → „Require…“, mit Passwort und Code. Wer das tut, muss ihn selbst schon nutzen. Standard ist aus. Code:
`apps/server/src/two-factor-policy.ts`, Tests: `apps/server/test/two-factor-policy.test.ts`.

- **Frist:** 14 Tage ab dem Einschalten, für neue Konten ab ihrem Beitritt. Bis dahin steht das Datum in der Mitgliederliste
  und bei der Person selbst („Two-step sign-in by Jan 11“).
- **Danach** enden alle Anmeldungen und App-Zugänge von Konten ohne zweiten Faktor (Prüfung beim Start und jede Minute). Beim
  nächsten Anmelden mit dem Passwort oder einem Einmal-Code antwortet der Server 403 mit `setUpTwoFactor: {ticket, secret, uri}`. Die
  App zeigt QR-Code und Schlüssel, `enroll` schaltet mit dem ersten Code ein und gibt Wiederherstellungs-Codes und einen
  Pass (`bdf_…`), der bei derselben Anmeldung einmal als `secondFactor` gilt. Ticket und Pass gelten 10 Minuten und liegen
  nur im Speicher. Ältere Apps zeigen nur den Satz, dass sie ein Update brauchen.
- **Solange er Pflicht ist,** lässt er sich am eigenen Konto nicht ausschalten (409).
- **Der Besitzer** wird nie abgemeldet oder ausgesperrt, auch nicht, wenn ein Admin die Pflicht einschaltet.
- **Firmen-Login:** Für diese Personen prüft die Firma den zweiten Schritt. Based meldet sie nicht ab; hat ein solches Konto
  zusätzlich ein Passwort bei Based, gilt dieses nach der Frist nur mit zweitem Faktor.
- **Grenze:** Wer nach der Frist als Erstes mit dem Passwort kommt, richtet den Faktor ein. Ein gestohlenes Passwort eines
  Kontos, das die Frist verstreichen ließ, reicht dafür. Wer es vermutet, setzt das Passwort des Mitglieds zurück.

| Methode | Pfad | Wer | |
| --- | --- | --- | --- |
| GET | `/two-factor/v1` | Konto | `{available, enabled, recoveryCodes?, required?, deadline?}` |
| GET | `/two-factor/v1/policy` | Besitzer, Admin | `{required, since?, by?, days, ownEnabled, missing}` |
| POST | `/two-factor/v1/policy` | Besitzer, Admin | `{required, current, secondFactor}`; 409, wenn er am eigenen Konto aus ist |
| POST | `/two-factor/v1/enroll` | öffentlich, mit Ticket | `{ticket, code}` → `{recoveryCodes, pass}`; 410 nach Ablauf |
| POST | `/two-factor/v1/start` | Konto | `{current, secondFactor?}` → `{secret, uri}`; noch nicht aktiv |
| POST | `/two-factor/v1/confirm` | Konto | `{code}` → `{recoveryCodes}`; ab hier aktiv |
| POST | `/two-factor/v1/codes`, `/two-factor/v1/off` | Konto | `{current, secondFactor}`; bei `codes` (und `confirm`) dazu `keepUntilReceived?` → `batch` |
| POST | `/two-factor/v1/codes/received` | Konto | `{batch}`: die neuen Codes sind angekommen, die alten verfallen; 409, wenn es inzwischen neuere gibt |
| POST | `/members/v1/accounts/:id/two-factor/remove` | nur Besitzer | schaltet ihn für ein Mitglied aus |

`GET /server/info` meldet `capabilities.twoFactorPolicy: 1`. Noch nicht gebaut: Passkeys.

## Firmen-Login (OIDC, 24.12.2026)

Angestellte melden sich mit ihrem Firmenkonto an, über OpenID Connect (Authorization Code mit PKCE, `nonce`, geprüfte
Signatur; Bibliothek `jose`, MIT). Einrichten kann nur der Besitzer, mit Passwort und gegebenenfalls Code: Settings → Sync & server →
„Company sign-in“. Geprüft ist das gegen einen Test-Anbieter (`apps/server/test/fake-oidc.ts`), noch nicht gegen echte
Konten bei Microsoft oder Google. Der Server braucht dafür seine öffentliche Adresse (`--public-url`).

Beim Anbieter wird Based als Web-App eingetragen, mit der Rückkehradresse `https://<server>/company/callback`:

- **Microsoft 365 / Entra ID:** [entra.microsoft.com](https://entra.microsoft.com) → Entra ID → App registrations → New
  registration → „Single tenant only“, Redirect URI vom Typ „Web“. Danach unter „Certificates & secrets“ ein Client Secret
  anlegen. In Based: Issuer `https://login.microsoftonline.com/<Tenant-ID>/v2.0`, die Application (client) ID und das
  Secret. Sammeladressen (`common`, `organizations`, `consumers`) lehnt der Server ab, sonst käme jedes Microsoft-Konto
  der Welt durch. Das Secret läuft ab und muss dann erneuert werden.
- **Google Workspace:** Google Cloud Console → OAuth-Client vom Typ „Web application“, Zustimmungsbildschirm „Internal“.
  Issuer `https://accounts.google.com`.
- **Keycloak, Okta, Authentik und andere:** Issuer ist die Adresse, unter der `/.well-known/openid-configuration` liegt.

**Wer hereinkommt:** Eingeladene mit ihrem Einmal-Code, dazu auf Wunsch jede Person mit einer bestätigten Adresse der
eingetragenen Domains („People with these addresses can join on their own“), immer nur als `member`, das nichts sieht, bis
jemand etwas freigibt. Gehört die Adresse schon zu einem Konto, wird sie nie von selbst verknüpft: Die Person meldet sich
mit Passwort an und wählt „Connect …“. Ein entferntes Mitglied kommt erst mit einer neuen Einladung wieder herein.

**Wer die Firma verlässt:** Based erfährt das nicht sofort. Konten ohne eigenes Passwort müssen sich spätestens nach der
eingestellten Zahl von Tagen (30, wählbar 1–90) neu anmelden; bis dahin gilt ihr Gerät. Schneller geht es mit „Remove…“
in der Mitgliederliste. Den zweiten Schritt verlangt hier die Firma, nicht Based.

**Wiederherstellung trennt die Verbindung (28.12.2026):** Setzt der Besitzer sein Konto mit einem Wiederherstellungs-Code
zurück, endet auch seine Verbindung zum Firmen-Login. Danach zählt nur das neue Passwort; verbinden kann er sich in den
Einstellungen neu. Die Antwort von `/account/v1/recover` trägt dann `companyDisconnected: true`.

**Ablauf in der App:** Die App öffnet ein zweites Fenster und geht danach von selbst weiter. In Mac- und iPhone-App zeigt
der Browser einen kurzen Code zum Abtippen. Kein Token steht je in einer Adresse.

| Methode | Pfad | Wer | |
| --- | --- | --- | --- |
| GET | `/company/v1/status` | öffentlich | `{configured, label?}` |
| GET, POST | `/company/v1/config`, POST `…/remove` | nur Besitzer | lesen (ohne Secret), speichern, entfernen |
| GET | `/company/v1/me` | Konto | verbunden? einziger Weg? |
| POST | `/company/v1/connect`, `/company/v1/disconnect` | Konto | `{current, secondFactor?}` |
| POST | `/company/v1/start` | öffentlich | `{invite?, return?}` → `{url, state, ticket, …}` |
| GET | `/company/callback` | Browser | Rückkehr vom Anbieter |
| POST | `/company/v1/finish` | öffentlich | `{ticket, code, name}` → Geräte-Token |

Noch nicht gebaut: SAML, automatisches Entfernen über SCIM, Rollen aus Firmengruppen.

## Protokoll (24.12.2026)

Der Server schreibt mit, wer sich anmeldet, wer eingeladen, geändert oder entfernt wird, welche Geräte und Apps dazukommen
oder gehen, was geteilt wird, welche Rückfrage eines Agenten jemand erlaubt oder ablehnt und wann der Besitzer die
Regeln für alle Agenten ändert. Code:
`apps/server/src/audit.ts`, Tests: `apps/server/test/audit.test.ts`. In der App: Settings → Sync & server → „Activity log“.

- **Eigene Tabelle** `audit_log` in der Server-Datenbank, leer ab dem Update; nichts wird nachgetragen. Sie ist kein Teil
  des Arbeitsbereichs und geht über keinen Sync. Sicherungen der Server-Datenbank enthalten sie.
- **Lesen und Exportieren** dürfen Besitzer (Haupt-Token oder angemeldetes Gerät) und Admins, sonst niemand: 403 für
  Mitglieder, Gäste, nur gekoppelte Geräte und MCP-Apps. Jeder Export steht selbst im Protokoll.
- **Nur anhängen:** keine Route ändert oder löscht einzelne Einträge, und Trigger in der Datenbank lehnen beides ab. Wer
  Zugriff auf den Server selbst hat, kann die Datei trotzdem verändern. Einzige Ausnahme ist die Aufbewahrung (unten).
- **Was nicht drinsteht:** Passwörter, Tokens, Codes, Links, Inhalte und Titel von Seiten, Inhalte von Mails, IP-Adressen.
  Seiten und Läufe stehen mit ihrer Kennung da, Agenten-Freigaben nur mit dem Namen des Werkzeugs
  (freier Text an dieser Stelle wird zu „other“, Läufe außerhalb des Arbeitsbereichs zählen nicht). Bei veröffentlichten
  Seiten fehlt die Kennung des Links, sie wäre die Adresse. Die App zeigt den
  Seitentitel, wenn das Gerät die Seite hat.
- **Falsche Anmeldungen** stehen je Adresse höchstens einmal pro Minute da. Eine unbekannte Adresse wird nicht genannt,
  weil in dem Feld auch ein vertipptes Passwort stehen kann.
- **Was fehlt:** die Links, die ein Rollenwechsel oder Entfernen beendet, stehen als Anzahl am Eintrag, nicht einzeln.
  Läuft eine Anmeldung über den Firmen-Login ab, steht das nur im Log des Servers. Seiten, die ein Gerät selbst als Datei
  ausgibt, sieht der Server nicht.
- **Änderung und Eintrag gehören zusammen (26.12.2026, `AuditLog.atomic`):** Konten, Passwörter, Codes, zweiter Faktor,
  Firmen-Login, Mitglieder, Geräte, Apps, Freigaben und Buchungslinks liegen in derselben Datenbank wie das Protokoll und
  werden in einer Transaktion mit dem Eintrag gespeichert. Lässt sich der Eintrag nicht schreiben, gilt auch die Änderung
  nicht (500), im Speicher wie in der Datei. Zwei bewusste Ausnahmen:
  - An- und Abmelden hält das Protokoll nicht auf.
  - Verbindungen, Mail-Ausgabe, Datei-Ausgabe, Wiederherstellungen und die Regeln für Agenten werden getrennt gespeichert;
    ihr Eintrag folgt nach dem Erfolg.
  Fehlt dort ein Eintrag, meldet es das Log des Servers sofort (`audit log entry not written`), und der nächste Eintrag, der
  gelingt, nennt Zahl und Beginn der Lücke (`log_entries_missed`). Beendet jemand den Server genau dazwischen, bleibt nur
  das Log des Servers.
- **Agenten:** Buchungslinks und Datei-Ausgaben über Werkzeuge (`export_page`, `export_workspace`: `content_exported`)
  tragen `agent: true`, mit der App oder Person, in deren Namen sie liefen. Lokal über stdio gibt es kein Protokoll.
- **Export abgebrochen:** `log_exported` heißt, dass jemand den Export gestartet hat. Kam die Datei nicht ganz an, folgt
  `log_export_stopped` mit dem Grund (`cancelled`, `access_ended`, `error`) und der Nummer des ersten Eintrags.
- **Verbindungen, Mail-Ausgabe und Wiederherstellungen** (seit 26.12.2026) stehen nach Erfolg da
  (`AUDITED_ROUTES`), nur mit ihrer Art und Kennung, nie mit Adresse, Schlüssel oder Inhalt.
- **Export in Stücken:** auch ein langes Protokoll liegt nie ganz im Speicher. Endet der Zugang mittendrin, bricht der
  Download ab, statt eine halbe Datei als ganze auszugeben.
- **Personenbezogene Daten:** Einträge enthalten E-Mail-Adressen und Namen, auch nachdem ein Konto entfernt wurde, und
  bleiben ohne Frist, solange der Besitzer keine setzt.
- **Aufbewahrung (26.12.2026, `audit-retention.ts`):** Standard ist „für immer“. Der Besitzer kann mit seinem Passwort 1, 2
  oder 5 Jahre wählen (Admins sehen die Wahl nur). Abgelaufenes geht sofort und danach einmal je Woche. Die Zahl der
  gelöschten Einträge und der Stichtag stehen als `log_entries_removed` im Protokoll, die Wahl als `log_retention_changed`;
  lässt sich der Eintrag nicht schreiben, wird nichts gelöscht. Lag der letzte Durchgang über 60 Tage zurück (Server lange
  aus oder Uhr gesprungen), wartet der Server eine weitere Woche. In Sicherungen von vorher bleiben die Einträge, bis diese
  selbst ablaufen; Exporte löscht der Server nicht. Tests: `apps/server/test/audit-retention.test.ts`.

| Methode | Pfad | Zugriff | Zweck |
| --- | --- | --- | --- |
| GET | `/audit/v1?category=&before=&limit=` | verwaltend | `{entries[], more}`, neueste zuerst, höchstens 200 je Anfrage; Bereiche `sign_in, members, devices, sharing, agents, log` |
| GET | `/audit/v1/export?format=csv\|json&category=` | verwaltend | Datei mit allen Einträgen, älteste zuerst; in der CSV beginnt keine Zelle mit einer Formel, auch nicht nach `;`, `,`, `\|` oder Tab im Text |
| GET | `/audit/v1/retention?count=1` | verwaltend | `{years, canChange, hasAccount, expired?}`; `years` 0 = für immer; `expired`: wie viele Einträge jede Frist jetzt löschen würde |
| POST | `/audit/v1/retention` | nur Besitzer | `{years: 0\|1\|2\|5, current, secondFactor?}` → dazu `removed` |

Seit 28.12.2026 kommen `two_factor_policy_changed`, `two_factor_sign_out` (Anmeldung nach der Frist beendet) und
`run_redaction_changed` dazu.

`GET /server/info` meldet `capabilities.audit: 1` und `auditRetention: 1`.

### Sicherheitshinweise im Aktivitätsprotokoll

Besitzer und Admins erhalten über `GET /audit/v1/notices` eine Auswertung der letzten 24 Stunden.
Der Server bildet feste UTC-Viertelstunden je Workspace und Regel. Er liest höchstens 2.000 Protokollzeilen.
Ein angeschnittenes Zeitfenster oder eine protokollierte Lücke führt zu einer unvollständigen Anzeige.
Bei Ausfall der Auswertung bleiben Anmeldung und Werkzeugentscheidungen unverändert.

- **Anmeldesperre.** Nur die vom Server bestätigte Sperre zählt. Die Anzahl nennt protokollierte Sperren.
- **Erfolg nach Fehleingaben.** Mindestens zwei protokollierte Fehlanmeldungen und danach ein Erfolg desselben
  bekannten Kontos im selben Fenster. Die Anzahl ist wegen der Drosselung eine Untergrenze.
  Geräteanmeldungen und frühere Einträge ohne bestätigte Konto-ID ersetzen diesen Nachweis nicht.
- **Werkzeuganfragen.** Ab zwei Ablehnungen desselben bekannten Werkzeugs im selben Lauf entsteht eine Gruppe.
  Menschliche Ablehnungen und bestätigte Regelsperren des Serveragenten bilden getrennte Gruppen.
  Gespeichert wird ein Fingerabdruck der Anfragekennung mit Lauf und Werkzeug, ohne Eingabe oder Ergebnis.
  Mehrfache Zustellung derselben Kennung zählt einmal. Alte Zeilen ohne Fingerabdruck lassen sich nur
  anhand ihrer Protokollnummer unterscheiden. Ohne bestätigten Zusammenhang bleiben Unteraufträge getrennt.

Die Auswertung erzeugt keine Workspace-Records. Das offene Protokoll fragt alle 45 Sekunden neu ab.
Bei aktivierten Desktop-Hinweisen und erteilter Systemberechtigung prüft ein Hintergrundfenster alle
40 Sekunden auf neue dringende Anmeldehinweise. Die erste Abfrage nach dem Verbinden bleibt still.
Ein gemeinsamer Browser-Speicher hält für höchstens 48 Stunden bis zu 2.048 opake Hinweiskennungen vor.
Ohne Web Locks und lokalen Speicher bleibt die Anzeige auf das Protokoll beschränkt. Vor dem Anzeigen
und Öffnen fragt die App die aktuelle Berechtigung erneut ab.

## Sicherungen: Stand in der App (26.12.2026)

Settings → Sync & server zeigt Besitzer und Admins in einer Zeile die letzte gute Sicherung und warnt, wenn der letzte
Lauf gescheitert ist oder die letzte gute Sicherung über zwei Tage alt ist. Code: `apps/server/src/backup-status.ts`,
Tests: `apps/server/test/backup-status.test.ts`, `ci/update-scripts.test.mjs`.

`GET /backup-status/v1` (verwaltend, sonst 403) → `{ backups: [{ source, state, lastSuccessAt?, ageMs?, checked?, lastFailureAt?, reason? }] }`,
leer, wenn der Server von keiner Sicherung weiß. `GET /server/info` meldet `capabilities.backupStatus: 1`.

- `source: "folder"`: die Sicherung in `BASED_BACKUP_DIR`. Ihr Stand steht in der Tabelle `backup_status` und übersteht
  einen Neustart. Ein Lauf ohne Änderungen zählt als gesichert. `checked` ist `false`: gelesen wird ein Stand erst beim
  Wiederherstellen.
- `source: "service"`: der Backup-Dienst aus `docker-compose.yml`. `deploy/backup.sh` schreibt nach jedem Lauf `ok`
  oder `failed` in das Volume `based-backup-status`; der Server liest es nur (`BASED_BACKUP_STATUS_DIR`). `checked` ist
  `true`, weil nur eine geprüfte Kopie des Workspace als Erfolg zählt. **Bestehende Server** müssen dafür das Volume
  (zweimal) und die Variable aus `deploy/docker-compose.yml` übernehmen; ohne sie bleibt alles wie vorher.
- `state`: `ok`, `waiting` (noch keine, seit höchstens zwei Tagen), `failed` (der letzte Lauf), `overdue` (über zwei Tage).
- `reason` ist ein festes Wort (`disk_full`, `folder_missing`, `not_allowed`, `workspace`, `text`, `files`, `setup`,
  `other`); Pfade und Fehlertexte bleiben im Log.

**Wiederherstellen nur, was in der Vorschau stand (26.12.2026).** `GET /backups/:name/preview` nennt zusätzlich `id`, die
SHA-256 des Stands. `POST /backups/:name/restore` nimmt optional `{id}`: liegt unter dem Namen ein anderer Stand oder keiner
mehr (Ordner gewechselt, Datei ersetzt oder weggeräumt), antwortet der Server mit 409 und spielt nichts ein. Geprüft werden
dieselben Bytes, die danach gelten. Ohne Inhalt gilt wie bisher nur der Name. Ein älterer Server beachtet `id` nicht; dort
prüft weiter nur die App vorher Ordner, Zeitpunkt und Vorschau. `deploy/restore.sh` ist davon nicht berührt.
Test: `apps/server/test/backup-identity.test.ts`.

## Regeln für alle Agenten (24.12.2026)

Der Besitzer legt fest, was Agenten auf seinem Server dürfen. Das gilt für alle, auch wenn jemand für sich mehr erlaubt.
Regeln schränken nur ein: es gilt immer das Strengere aus persönlicher Einstellung und Regel für alle. Ohne gesetzte
Regeln bleibt alles, wie es war. Code: `packages/brain/src/agents/companyPolicy.ts` (Urteil),
`apps/server/src/agent-policy.ts` (Speicher, Routen), `packages/brain/src/acp/company.ts` (Abo-Agenten).
Bedienung: Settings → Agents → „Rules for everyone“.

| Teil | Bedeutung |
| --- | --- |
| `askBeforeChanges` | vor jeder Änderung fragen, auch bei „Work freely“ |
| `groups` | je Bereich `ask` oder `deny`: `mail`, `calendar`, `github`, `connections`, `web`, `code`, `files`, `share`, `delete`, `automation` |
| `rules` | Zeilen wie in den persönlichen Regeln, nur `ask` und `deny` |

- **Lesen:** `GET /agents/v1/policy` (Besitzer und Admins). **Ändern:** `POST /agents/v1/policy` mit
  `{ policy, current, secondFactor? }`; `current` ist das Passwort des Besitzer-Kontos, `secondFactor` der Code, wenn
  sein zweiter Faktor an ist. Nur Haupt-Token oder ein Gerät, das mit dem
  Konto des Besitzers angemeldet ist; Admins, Mitglieder, MCP-Zugänge und gekoppelte Geräte bekommen 403. Das Passwort ist nötig,
  weil ein Agent mit Befehlszeile auf dem Server an das Haupt-Token kommen kann. Ein Server ohne Konto kann keine Regeln setzen (409).
- **Protokoll:** Jede Änderung steht als `agent_rules_changed` im Protokoll, mit Anzahlen statt Regeltext.
- **Speicher:** Die Wahrheit steht in der Tabelle `agent_policy`. Der Record `agentPolicy` trägt sie per Sync in die Apps;
  ändert ihn ein Gerät, verwirft der Server das und schickt seine Fassung zurück. Unter verbundenen Servern gilt die neuere.
- **Wo sie gelten:** Chat, Aufträge, Hintergrund-Läufe, Routinen, MCP, Mail-Sortierung, Ideen-Ablage und Abo-Agenten.
  Eine Änderung gilt sofort, auch für laufende Agenten; offene Sitzungen von Claude Code und Codex enden dabei.
- **Persönliche Regeln in Läufen:** es gelten die des Hauptagenten, dazu die des eigenen Agenten und des Projekts, für das
  ein Lauf arbeitet; auch wenn er über ein Abo läuft und seine Werkzeuge über `/mcp?run=` holt (`RunRules` in
  `apps/server/src/shared-tools.ts`).
- **Zustimmung verfällt:** Wird etwas gesperrt, während eine Frage offen ist, läuft es auch nach „Allow“ nicht.
- **Muster** sehen alle Angaben eines Aufrufs (Titel, Adresse, Befehl, jede genannte Seite). Lassen sich Seitenpfade nicht
  ermitteln, gelten einschränkende Pfad-Regeln als getroffen.
- **Befehle:** Sind Web, Dateien, Löschen oder GitHub eingeschränkt, fragt auch jeder Befehl, weil er daran vorbeikäme.
- **Deep Research** kann nicht je Schritt fragen: „Always ask“ für das Web hält es deshalb an.
- **Neuer Server:** Nur ein Gerät des Besitzers bringt vorhandene Regeln mit. Lassen sich gespeicherte Regeln nicht lesen,
  startet der Server nicht, statt sie zu vergessen.
- **MCP:** Verbotenes antwortet „Not allowed on this server“. Änderungen, die Zustimmung brauchen, landen als Anfrage im
  Eingang. Lesende Werkzeuge, die Zustimmung bräuchten, werden abgelehnt, weil dort niemand antworten kann.
- **Abo-Agenten:** Claude Code und Codex bekommen die Regeln beim Start. Andere CLIs startet der Server nicht, solange Regeln
  ihre eigene Arbeit (Web, Befehle, Dateien, Verbindungen, Löschen, GitHub, Änderungen allgemein) einschränken. Meldet ein Adapter keine Modi,
  startet die Sitzung nicht.

Grenzen: Pfad-Regeln gelten für Seiten, die ein Aufruf nennt, nicht für Treffer einer Suche. Befehls-Muster lassen sich mit
Verschachtelung umgehen; wer sicher gehen will, sperrt „Run commands and code“. Chat und Läufe in der App prüft die App selbst; ein umgebautes Programm mit vollem Besitzer- oder Admin-Zugang hält das
nicht auf. Wer eine Konsole auf dem Server hat, kann die Datenbank ändern. Codex kann in seiner Sandbox weiter lesende
Befehle ausführen, und MCP-Server aus seiner eigenen Konfiguration lassen sich nicht entfernen. Terminals, die ein Mensch
öffnet, sind nicht betroffen.

## Betrieb und Härtung (BSD-75)

- Long-Poll (`/sync/v2/wait`, `/coding/…`) ist ereignisgesteuert: jede gespeicherte Änderung weckt die Wartenden,
  kein Abfragen, kein blockierter Thread. Grenzen: höchstens 64 offene waits je Client (Gerät, Owner,
  Gast; bei einem Link je Adresse) und 4096 insgesamt, davon drei Viertel für Gäste (`maxWaitsPerClient`, `maxWaits`); darüber `429` mit `Retry-After: 5` (der
  Sync-Client wartet dann mit Backoff).
- Logs: JSONL auf stderr, nur Methode, Pfad ohne Query, Status, Dauer, Zähler – keine Titel, Texte, Tokens, Bodies.
- Falsche Tokens (`auth-guard.ts`, 21.12.2026): zehn *verschiedene* falsche Tokens in 10 Minuten sperren die Adresse
  für 15 Minuten (`429` mit `Retry-After`, WebSocket-Terminal `4429`). Das gilt gemeinsam für Router, öffentliches
  Tor, CardDAV, Terminal, Collab und Kopplung. Ein Gerät, das ein altes Token wiederholt, sperrt nichts; Tokens, die
  seit dem Start schon galten, gehen auch von einer gesperrten Adresse weiter, ebenso ausgestellte Geräte-Tokens
  (`bdo_…`, `bdu_…`, 32 zufällige Bytes): So kommen nach einem Neustart alle verbundenen Geräte wieder herein. Haupt-Token,
  Passwörter und Codes werden dort während der Sperre nicht geprüft. IPv6 zählt je `/64`. Zähler liegen nur
  im Speicher, ein Neustart hebt Sperren auf. Die Adresse kommt aus dem letzten Eintrag von `X-Forwarded-For`, aber
  nur, wenn die Verbindung vom eigenen Rechner oder aus einem privaten Netz kommt (Caddy, `tailscale serve`).
- Zugriffsprotokoll auf Stufe `info`: `access` (je Adresse, Art und Gerät einmal je Stunde), `access without token`
  (einmal je Stunde und Adresse), `access denied` und `client locked` (Warnung). Mit Adresse, Routenmuster und
  Geräte-Kennung, nie mit Token, auch nicht gekürzt. Unbekannte Pfade stehen als `(unmatched)` im Log.
  Ansehen: `docker compose logs based | grep -E '"access|client locked'`; Docker behält höchstens 50 MB.
- Protokoll über Updates hinweg (22.12.2026): dieselben Zeilen stehen zusätzlich in `<Ordner der Datenbank>/logs/based.log`
  (im Container `/data/logs`), höchstens 4 Dateien zu 5 MB. `docker compose logs` beginnt nach jedem Update von vorn,
  weil der Container neu entsteht. Anderer Ordner: `BASED_LOG_DIR`, aus: `BASED_LOG_DIR=off`. Die Mac-App schreibt keins.
  Lässt sich die Datei nicht schreiben, steht das einmal auf stderr, und die nächste Zeile darin nennt die Zahl der fehlenden.
- Volle Platte oder gesperrte Datei: Der Server liest weiter, lehnt Pushes mit `507` ab (Geräte behalten ihre Änderungen
  und schicken sie wieder), meldet `readOnly: true` unter `/health` und nimmt von selbst wieder an, sobald Schreiben geht.
  Kein Neustart nötig. Echtzeit-Text pausiert so lange auf den Seiten, an denen gerade getippt wird; getippter Text steht
  auf den Geräten. Eine beschädigte Datei bleibt schreibgeschützt.
- Start: Der Server lauscht, sobald der Workspace geladen ist. Was alle Records durchsieht und keine Rechte prüft, folgt
  danach: Modell für die Suche nach Bedeutung (2 s), Tombstone-GC und Dateien aufräumen (5 s), erste Sicherung in
  `BASED_BACKUP_DIR` (10 s; mit Ordner- oder Geräte-Sync sofort, damit der Stand vor dem Einmischen feststeht). Endet der
  Server vorher, sichert er beim Beenden. Das Docker-Image startet ein Bündel mit fertig übersetztem Code
  (`apps/server/scripts/bundle.mjs`, `dist/`, `NODE_COMPILE_CACHE`); fehlt es, nimmt `deploy/entrypoint.sh` den Quellcode
  über tsx. Selten Gebrauchtes (imapflow, nodemailer, jose, pdfjs, playwright) lädt erst bei Bedarf.
- Ende: `SIGTERM` übergibt zuerst laufende Agentenläufe und schließt dann alles; nach 8 s endet der Prozess in jedem
  Fall (`lifecycle.ts`). Ein vergessenes Promise wird protokolliert und der Server läuft weiter, eine unbehandelte
  Ausnahme beendet ihn geordnet mit Code 1, und Docker startet ihn neu. Im Log stehen Fehlerart und Codestelle, nie die Meldung.
- Docker: `deploy/Dockerfile` + `deploy/docker-compose.yml` – läuft als Nutzer `node`, Dateisystem
  schreibgeschützt bis auf `/data` und `/tmp`, `cap_drop: ALL`, `no-new-privileges`, `HEALTHCHECK` auf `/health`,
  Backup-Dienst (`deploy/backup.sh`: täglich `sqlite3 .backup` von Workspace und Echtzeit-Text, 7 Tage und immer die neuesten 7; Dateien aus
  `based.assets` werden dazukopiert und bleiben; mit age-Schlüssel verschlüsselt und dann auch Mail, Kalender,
  Kontakte, Verbindungen, eigene Python-Programme; „unhealthy“ nach 26 h ohne vollständige Sicherung). Zurückspielen mit `deploy/restore.sh <tag> [schlüssel]`: prüft die Sicherung, legt den jetzigen Stand
  nach `before-restore-…`, startet den Server und wartet, bis er antwortet; scheitert der Tausch, liegt alles wieder wie
  vorher, nach einem Stromausfall mit `restore.sh undo` (`/data/.restoring` nennt den unfertigen Tausch; so lange startet
  der Server nicht und der Backup-Dienst sichert nicht). Statt eines Tags geht auch der Ordner einer Sicherung von vor einem Update.
  `restore.sh` und `update-server.sh` sperren denselben Ordner. Die Datei `based.backup-complete` in einer Sicherung heißt: alle
  Konten sind drin, was fehlt, gab es nicht. Jedes Gerät fragt danach einmal und schickt Neueres zurück. Eine
  geplante Mail, deren Zeit mehr als 15 min vorbei ist, geht nicht noch einmal hinaus. Alt sind danach auch Konto und
  Geräte: seither abgemeldete Geräte gelten wieder, seither angemeldete müssen sich neu anmelden. Anleitung für Nutzer: basednotes.app/docs (`apps/website/src/docs`);
  dort steht auch, was am 11.12.2026 wirklich ausprobiert wurde und was nicht.

## Coding-Agenten (BSD-223)

Der lokale Server der Mac-App legt beim ersten Start `~/Based Projects` als [privaten Projektordner](#personal-subscriptions-and-switching) an.
Beim eigenständigen Server aktivierst du Coding mit `--coding-root <ordner>` (wiederholbar) oder `BASED_CODING_ROOTS=/a:/b`.
Sitzungen laufen nur in diesen Ordnern; der Agent darf über `fs/*` nur im Sitzungsordner lesen und schreiben
(Symlinks aufgelöst). Agenten: Standardliste aus `@based/brain` (`DEFAULT_AGENTS`: Claude Code, Codex, Gemini CLI,
OpenCode), gestartet mit gefilterter Umgebung (Allowlist, BSD-33; `BASED_*` und Geheimnis-Namen nie). Für einen
Agenten freigegebene Variablen: `BASED_CODING_ENV="claude=ANTHROPIC_API_KEY,gemini=GEMINI_API_KEY"`. Token auf der
Kommandozeile eines Agenten werden abgelehnt. Eigene oder geänderte Agenten: `--coding-agents agents.json`
(bzw. `BASED_CODING_AGENTS`), eine Liste wie `[{"id":"mine","name":"Mein Agent","command":"my-acp","args":["--acp"]},
{"id":"gemini","enabled":false}]` – gleiche `id` ändert einen Standard-Agenten. Im Web-Client unter „Erweitert“ → Coding
(`#coding`). Alle Routen nur mit Owner-Token:

| Route | Zweck |
|---|---|
| `GET /coding/agents` | eingeschaltete Agenten |
| `GET/POST /coding/sessions` | Neue Sitzung mit `{agent, cwd, account?, mode?, resume?, handoffFrom?, carryTranscript?, model?, thinking?}`. Eine Übergabe mit `handoffFrom` startet eine neue Sitzung mit dem bisherigen Kontext. Mit `carryTranscript: true` zeigt auch die neue Sitzung den bisherigen Verlauf an. Die Auswahl für `model` und `thinking` liefert `GET /coding/models`. Mit `work: {rowID, runID}` gehört die Sitzung zu einer Aufgabe: Hält der Server den Arbeitsbereich, führt er den Stand am Lauf nach und gibt der Sitzung die Based-Werkzeuge. Mit `run: {id, personal, computes, elsewhere?}` arbeitet sie für einen Lauf, den eine App ausführt: `false` schränkt ein, `elsewhere` heißt, dass ihn ein anderer Server verwaltet. Die Antwort nennt `run` und `contained`. Die Liste nennt mit `place` die dauerhafte Kennung des Servers. |
| `GET /coding/models?agent=<id>[&refresh=1]` | Modelle und Denkstufen, die die angemeldete CLI anbietet: `{agent, models: [{id, name, description?, efforts?: [{id, name}], effort?}], current, at}`. Der Server startet dafür eine kurze Sitzung ohne Prompt und merkt sich das Ergebnis 30 Minuten; meldet die CLI keine Auswahl, ist die Liste leer |
| `GET /coding/sessions/:id/events?since=N&wait=ms` | ChatEvents ab N, Long-Poll bis 25 s |
| `POST /coding/sessions/:id/prompt` `{prompt}` | Turn starten (202; läuft schon einer: 409) |
| `POST /coding/sessions/:id/mode` `{mode}` | ask · askEdits · free · plan |
| `POST /coding/sessions/:id/cancel`, `DELETE /coding/sessions/:id` | Turn stoppen bzw. Sitzung beenden |
| `GET /coding/inbox?since=V&wait=ms` | offene Freigaben (Long-Poll auf die Version) |
| `GET /coding/chatgpt`, `GET /coding/claude` | Abo über die CLI auf diesem Rechner: ist Codex mit ChatGPT bzw. Claude Code angemeldet? (`ready`, `summary`, `fix`; Based liest keine Token) |
| `POST /coding/chatgpt/login`, `POST /coding/claude/login` | Anmeldung des Abos aus der App, nur für den Besitzer, nur wenn noch kein Login da ist. ChatGPT: `start` gibt den Einmal-Code. Claude: `start` gibt die Anmeldeseite von claude.ai (nur `claude.ai/oauth/authorize`), `code` reicht den dort gezeigten Code an `claude auth login` weiter. `poll`, `cancel`. Die CLI speichert das Login selbst; Based sieht kein Token. |
| `POST /coding/inbox/:id` `{optionId}` | Freigabe beantworten (`null` = abbrechen) |
| `GET /coding/hosts?since=V&wait=ms` | Agenten in anderen Programmen (Herdr, T3 Code, Orca), nur für den Besitzer: je Programm `{id, enabled, problem?, programs, cannot?, agents}`, Long-Poll auf die Version |
| `POST /coding/hosts/:id` `{action}` | `enable` (`value`), `start` (`program`, `folder`, `text`, `title`, `worktree`, `work?`), `read`, `send`, `open`, `stop` (je `agent`). Freigaben beantwortet man im Programm |
| `GET /coding/history`, `GET /coding/history/:tool/:id` | CLI-Verlauf des Server-Rechners (`~/.claude/projects`, `~/.codex/sessions`, nur lesend; Transkript als ChatEvents) |
| `GET /coding/doctor`, `POST /coding/doctor/:agent/test` | Setup-Doctor: CLIs (Pfad, Version), Login, Befehl zum Beheben; Test = Agent starten + ACP-Handshake |

Modus und Regeln entscheiden zuerst (Bash/Edit/Read …, wie im Chat); nur „ask“ landet in der Inbox.

## CLI `based` (`apps/cli`)

Ein Node-Einstieg (`bin/based.js`, lädt die TS-Quellen über tsx). Spricht den Server über MCP (Streamable HTTP,
`POST /mcp`, Bearer-Token). Befehle wie die Swift-CLI: `ask [--wait]`, `runs`, `run`, `page get|new|list`,
`search`, `inbox`, `tools`, `sandbox shell`, `login`, `config`. Der Token nie als Argument (`BASED_TOKEN`,
`--token-file`, `based login` liest stdin bzw. verdeckt am Terminal, `~/.config/based/config.json` mit 0600);
http nur für localhost. Werkzeug-Argumente passen sich dem Schema an (TS: `id`/`parent`, Swift: `page_id`/
`parent_id`). Was der Server nicht anbietet (TS: Hauptagent, Läufe, Inbox), meldet der Befehl mit Exit 1.

```sh
pnpm --filter @based/cli start -- search "Roadmap"      # oder: apps/cli/bin/based.js …
```

## Tests

```sh
pnpm --filter @based/server test                                   # Vitest: Protokoll, SyncClient, MCP, collab, Start
SWIFT_BIN=…/swift/usr/bin ci/server/swift-client-compat.sh [--skip-build] [--reference]
```

- `test/share.test.ts`: Rollen/Vererbung, gefilterter Pull/Push, Löschung beim Herausbewegen, Hashes, Widerruf,
  Einladung, Publish (ohne Token lesbar, privater Bereich nicht, HTML-Block-Sandbox, Bilder).
- `test/sandbox.test.ts`: Docker-Kommandozeilen (gemockter Prozess), Allowlist, lokale Snapshots, Aufräumen, Routen.
- `apps/cli/test/cli.test.ts`: `based` gegen einen In-Process-Server.
- `test/sync-http.test.ts`: Endpunkte und Router (401/404/405/413/400, CORS), newer/deleted, Long-Poll, GC, v1.
- `test/client-compat.test.ts`: `SyncClient` aus `packages/sync` gegen den Server über HTTP (Swift-Korpus
  byte-gleich, Offline, Tombstones, GC mit Full-Pull, Live über Long-Poll, falscher Token).
- `ci/server/swift-client-compat.sh`: startet den TS-Server (Port 18120) und lässt den **unveränderten** Swift-
  Client (`ServerSync`) über HTTP dagegen laufen: `legacy/Swift/BasedBrain/Tests/BasedBrainTests/ExternalServerCompatTests.swift`
  (übersprungen ohne `BASED_COMPAT_SERVER_URL`/`_TOKEN`). `--reference`
  wiederholt die Swift-Suite gegen den Swift-Server als Kontrolle. Braucht Swift 6.x unter Linux.

## Offen

- **Teilen**: Universal Links (`/.well-known/apple-app-site-association`) fehlen noch; `/share/v1/resolve`,
  „Open in Based“ (`--web-url`) und der Gast-Start im Web-Client (BSD-235) sind da. Ohne `--web-url` lesen Gäste nur
  im Browser. Eine Seite, die *in* den geteilten Bereich verschoben wird, kommt bei Gästen
  ohne ihren (unveränderten) Inhalt an, bis der sich ändert oder der Gast `/share/v1/snapshot` lädt (wie Swift).
- **Deploy** (`deploy/`) startet seit BSD-168 diesen Server (`deploy/Dockerfile`, `deploy/docker-compose.yml`); der
  Swift-Server liegt eingefroren in `legacy/deploy/`. Umschalten = Swift-Container stoppen, TS-Container auf derselben
  Datei starten (gleiches Format); **nie beide Server gleichzeitig auf dieselbe Datei**. Was der TS-Server nicht kann
  (Captures per `/capture`, Web-App `/app`), fehlt dann.
- **MCP**: Agenten-, Projekt-, Capture- und Host-Werkzeuge, `ask_main_agent`, `resolve_inbox`, Prompts (Skills),
  `/mcp/session/<id>` mit Sitzungs-Tokens. Da sind: Seiten (inkl. `find_replace`, `move_page`, `duplicate_page`,
  `backlinks`, `set_favorite`, BSD-221 Teil 2), Datenbanken (Teil 1) und lesend `list_runs`, `get_run`, `inbox`
  (Teil 3a; damit gehen `based runs`, `based run`, `based inbox`).
- Schreibfehler der Datenbank (Store schreibgeschützt) ergeben 500; ein Health-Feld dafür fehlt noch.

## GitHub-Issues

Die Verbindung ist optional. Unter `GET /github/v1/status` sieht der Besitzer die aktivierten Wege, die letzte Zustellung und den Abgleich, offene Rückmeldungen und Fehler. Einrichtung und Zugangsdaten liegen auf dem Server.

1. In Based ein Projekt wählen und die Kennung aus `list_projects` übernehmen. In der Serverkonfiguration `BASED_GITHUB_PROJECTS='{"org/repo":"Projekt-ID"}'` setzen. Bestehende Zuordnungen erlauben nur den Eingang. Zum Schließen nach Bestätigung für genau dieses Repository stattdessen `BASED_GITHUB_PROJECTS='{"org/repo":{"projectID":"Projekt-ID","closeOnDone":true}}'` verwenden.
2. Einen Fine-grained Personal Access Token nur für dieses Repository mit Issues *Read-only* oder für das Schließen *Read and write* als `BASED_GITHUB_TOKEN` hinterlegen. Der Hintergrunddienst gleicht alle 15 Minuten ab. Pro Durchgang höchstens fünf Seiten zu 100 Einträgen, danach Fortsetzung im nächsten Durchgang. Bei `truncated` ist der Abgleich unvollständig. Mit Owner-Anmeldung stößt `POST /github/v1/sync` mit `{"repo":"org/repo"}` ihn sofort an.
3. Wenn ein öffentlicher HTTPS-Zugang für Webhooks existiert, nur `POST /github/v1/webhook` an das Freigabetor auf 127.0.0.1:8788 weiterleiten. In GitHub unter Settings → Webhooks → Add webhook diese URL, application/json und nur Issues auswählen. Dasselbe zufällige Geheimnis dort und als `BASED_GITHUB_WEBHOOK_SECRET` hinterlegen. Eine reine Tailnet-Adresse ist für GitHub unerreichbar. Dann genügt der Token zum Abgleich.
4. Alle genutzten Werte gehören in die geschützte Serverkonfiguration. Bei einer bestehenden Installation im Dienst `based.environment` der eigenen docker-compose.yml die drei Zeilen für `BASED_GITHUB_*` aus der Vorlage übernehmen. Das Update ersetzt die eigene Compose-Datei nicht. Dienst mit aktualisierten Einstellungen neu erstellen. Status und Projektzuordnung prüfen.

Unter `GET /github/v1/status` stehen `enabled`, `source`, `login`, `webhookEnabled`, `pullEnabled`, optional `fix` und `reconcileMs`. In `repositories[]` sind `repo`, `projectID`, `count`, `truncated`, `closeOnDone`, `tasks`, `write`, optionale `error`, `closeError`, `detailError`, `lastIssue`, `lastPullAt` und `lastDeliveryAt` (Zeiten in ms). `pending` enthält nur die Auftrags-IDs laufender Bestätigungen. Bei `needsReview` fehlt die Bestätigung nach einem Fehler oder Abbruch. Vor erneutem Bestätigen auf GitHub nachsehen. `task.complete` als Besitzer erledigt nur die Aufgabe vor Ort.

**Pull Requests gemeinsam prüfen (#799).** Im Web den Projektchat öffnen, „Show project activity“ und „Check pull requests together“ wählen. Repository und zwei bis 16 offene PR-Nummern in der gewünschten Reihenfolge eintragen. „Load commits“ liest die GitHub-Stände. Erst „Check combination“ prüft den gemeinsamen Stand. Für die Abfrage braucht der GitHub-Token Leserechte auf Pull Requests, Checks und Commit-Status. Der Besitzer braucht ein aktives Projekt mit zugeordnetem Repository und einem als Coding-Ordner erlaubten lokalen Git-Stamm. Basis und Spitzen müssen dort bereits als Commits verfügbar sein. Based lädt keine fremden Branches und veröffentlicht keine Änderungen.

Ohne gesonderte Freigabe prüft Based nur Konflikte. Ein fehlender Test gilt als ungeprüft. Für eine Projektprüfung kann der Serverbetreiber beim Eintrag in `BASED_GITHUB_PROJECTS` zusätzlich `"review":{"folder":"/srv/code/app","executable":"/opt/based-checks/app"}` neben `projectID` setzen. Das gilt nur für die Verbindung aus der Serverkonfiguration. Der kanonische Ordner muss exakt übereinstimmen. Das fest installierte Programm außerhalb des Projekts bekommt keine Argumente. Es läuft in der temporären Kopie mit minimaler Umgebung, maximal 120 Sekunden. Exit 0 bedeutet erfolgreich geprüft, 1 fehlgeschlagen, alle anderen Ausgänge ungeprüft. Das Programm muss selbst eine abgeschottete Testumgebung für fremden Code bereitstellen. Die temporäre Git-Kopie schützt die Arbeitsdateien und ist keine Prozess-Sandbox.

**Einrichtung in der App (Abnahme Runde 2, 22. 12. 2026).** Settings → Connections → „GitHub issues and pull requests“ → Connect ersetzt die Umgebungsvariablen:

1. Fine-grained Personal Access Token eintragen (nur die gewünschten Repositories; Rechte: Metadata *Read*, Issues *Read and write* – *Read-only* genügt ohne Kommentieren, Labeln und Schließen –, Pull requests *Read*, Checks *Read*, Commit statuses *Read*). Der Server prüft das Token sofort bei GitHub und zeigt das Konto.
2. Je Repository ein Projekt wählen („New project“ legt eines mit dem Namen des Repositories an). „Allow changes“ erlaubt Kommentieren, Labeln und Schließen aus Based; jede einzelne Änderung braucht trotzdem eine Bestätigung.
3. Optional den Webhook eintragen: Die App zeigt Adresse (`BASED_SHARE_URL` + `/github/v1/webhook`) und ein vom Server erzeugtes Geheimnis zum Kopieren. Events: Issues, Issue comments, Pull requests, Check runs, Check suites und Statuses (Workflow runs werden ebenfalls angenommen). Ohne Webhook gleicht der Server alle 15 Minuten ab.

Das Token liegt nur am Server: verschlüsselt (AES-256-GCM, wie die Mail-Passwörter) in `<db>.github.json`, der Schlüssel in `<db>.github.key` (Rechte 0600). Es steht in keinem synchronisierten Record, in keiner Antwort und in keinem Protokoll; `GET /github/v1/connection` meldet nur, ob eines hinterlegt ist. „Disconnect“ löscht Token, Geheimnis und Zuordnung am Server; vorhandene Aufgaben bleiben, bei GitHub ändert sich nichts. Die Umgebungsvariablen gelten weiter als Rückfall, solange in der App nichts gespeichert ist (`source: "environment"`); ein per Variable gesetztes Geheimnis zeigt die App nicht an. `BASED_GITHUB_API_URL` setzt die Adresse der REST-API (GitHub Enterprise Server oder ein Testserver; Standard `https://api.github.com`).

Routen dazu, alle nur für den Besitzer: `GET /github/v1/connection` (`source`, `token: boolean`, `webhook`, `login`, `error`, `repositories[]` mit `repo`, `projectID`, `write`, `tasks`), `PUT /github/v1/connection` mit `{token?, repositories?}`, `DELETE /github/v1/connection`, `GET /github/v1/connection/webhook` (`url`, `path`, `secret`, `events`), `GET /github/v1/repositories` (Repositories, die das Token sieht).

**Pull Requests, CI, Labels und Kommentare an der Aufgabe.** Zu jedem offenen Issue liest der Server Labels, Kommentare und die Pull Requests, die es im Titel oder Text nennen („Fixes #n“ oder jede andere Nennung von `#n` bzw. des Issue-Links), mit Zustand (open, draft, merged, closed) und zusammengefasstem Check-Status des letzten Commits (passing, failing, running; aus Check Runs und Commit Statuses). An der Zeile im Tracker stehen sie in den Feldern „Labels“ (Mehrfachauswahl) und „Pull request“ (Text mit Link, z. B. `#12 open · checks failing`); beide Felder entstehen erst mit dem ersten Wert. In der Aufgabe zeigt der Abschnitt „GitHub“ Issue, Labels und Pull Requests mit Link; Kommentare stehen in der Aktivität als „<login> on GitHub“. Die Timeline-API wird nicht gelesen: Ein nur in der GitHub-Seitenleiste verknüpfter Pull Request ohne Nennung im Text erscheint nicht. Ohne Token gibt es keinen Check-Status. Ein bei GitHub gelöschter Kommentar verschwindet nur über den Webhook.

Alles von GitHub ist fremder Text: Er wird angezeigt, aber nie als Anweisung an einen Agenten gegeben. Gespiegelte Kommentare lösen auch mit „@Agent“ keinen Lauf aus; das Werkzeug `github_issue` stellt seiner Antwort den Hinweis voran, dass der Inhalt nicht vertrauenswürdig ist.

**Von Based nach GitHub nur mit Bestätigung.** Läufe auf dem Server haben für zugeordnete Repositories die Werkzeuge `github_issue` (lesen), `github_comment`, `github_set_labels` und `github_close_issue`. Die drei schreibenden fragen in jedem Modus, auch in „Free“ und trotz „Always allow“ (`mustAsk` wie beim Mailversand); ohne „Allow changes“ lehnt der Server ab. Gefragt wird mit der vollen Adresse des Issues samt Server. Der Mensch hat dieselben Aktionen in der Aufgabe unter „GitHub actions“ (Comment…, Set labels…, Close issue…), jeweils mit Dialog: `POST /github/v1/comment` mit `{taskID, body, requestID}` (8 bis 64 Zeichen, Pflicht; dieselbe `requestID` schreibt nur einmal), `POST /github/v1/labels` mit `{taskID, labels}` (ersetzt die Labels) und wie bisher `POST /github/v1/complete`. Diese Werkzeuge gibt es nur für Läufe mit API-Anbieter auf dem Server, nicht für Abo-CLIs und nicht für Läufe in der App.

**Issues als Aufgaben im Bereich Tasks (BSD-678, 22. 12. 2026).** Jedes offene Issue steht zusätzlich als Zeile im Aufgaben-Tracker: Titel `#<Nummer> <Titel>`, Projekt-Option des zugeordneten Projekts (mit dem Projekt verbunden, damit die Projektseite und ihre „Roadmap“ es zeigen), der Link zum Issue als erste Zeile in der Aufgabe. Von GitHub nach Based folgen Titel (solange er in Based nicht von Hand geändert wurde), Schließen (Status „Completed“) und Wiederöffnen (zurück auf „Not started“, „Canceled“ bleibt). Eine in Based gelöschte Aufgabe kommt nicht wieder; geschlossene Issues werden nicht nachträglich angelegt. Von Based nach GitHub schreibt nur das bestätigte Schließen (unten); ein Status in Based schließt kein Issue. Abschalten je Repository: `{"org/repo":{"projectID":"Projekt-ID","tasks":false}}`; im Status steht `tasks`. Labels, Kommentare, Pull Requests und CI-Status stehen seit Abnahme Runde 2 an der Zeile (unten). Nicht enthalten: Zuständige und Meilensteine. Ein neues Issue meldet sich nicht von selbst (28. 12. 2026): keine Frage auf Home, keine Benachrichtigung, kein Vorschlag. Einen Plan startet man mit „Plan a response“ an der Aufgabe oder im Board „GitHub issues“; erst dann gehen Titel und Link an das Planungsmodell.

Die Aufgabe enthält aus dem Issue Titel, Nummer, Repository, Status und Zeitpunkt. Inhalt und Kommentare bleiben bei GitHub. Die Zuweisung startet eine Prüfung. Das Besitzergerät lädt mit `GET /github/v1/issues/:id` die aktuelle Fassung und sendet nach ausdrücklicher Bestätigung `POST /github/v1/complete` mit `{taskID,revision}` aus dieser Antwort. Bei einer Änderung vor dem Schreiben die neue Version prüfen. `pending` meldet die ausstehende Bestätigung durch GitHub. Ein unsicherer Schreibversuch wird nicht blind wiederholt. Den Stand bei GitHub ansehen und abgleichen. Zwischen dem letzten Lesen und dem Schreiben ist bei GitHub eine gleichzeitige Änderung möglich.

## Ideen aus dem Eingang ausarbeiten

Als Besitzer eine private Zielseite wählen und deren ID aus `list_pages` übernehmen. Die Einstellung gilt für neue Textnotizen und Audioaufnahmen mit vorhandenem, fertigem Transkript. Vor dem Einschalten prüfen, wer die Zielseite lesen kann. Die Ausarbeitung wird als Unterseite angelegt. Das Original bleibt erhalten.

Ein angemeldetes Besitzergerät sendet `POST /agents/v1/capture-ideas` mit `{"enabled":true,"parentID":"Seiten-ID","model":"chatgpt/auto","dailyLimit":10}`. Alternativ ist `claude/auto` möglich. Der Server nutzt das ausgewählte Abo und keinen bezahlten API-Ersatz. Pro Aufruf gibt es eine Modellsitzung mit 90 Sekunden Antwortzeit. Bei Textnotizen gehen höchstens 6.000 Zeichen an das Modell. Das Tageslimit gilt für 1 bis 100 gestartete Sitzungen pro UTC-Tag einschließlich bestätigter Wiederholungen. Bei Erreichen des Limits geht es ab Mitternacht weiter.

`GET /agents/v1/capture-ideas` zeigt die Einstellung und ob eine Engine konfiguriert ist. Ob das Abo noch angemeldet ist, steht bei `GET /agents/v1/providers`. Abschalten mit `{"enabled":false}`. Für eine zuvor erfasste Idee oder einen fehlgeschlagenen Versuch nach Prüfung des Originals einmal `{"retry":"Hinweis-ID"}` an denselben Endpunkt senden. Die ID liefert `get_capture` als `receiptID`. Ein Neustart setzt Wartende fort. Eine unterbrochene Modellantwort verlangt eine neue Bestätigung. Der Server speichert Regel und Wiederholungsfreigabe in `server_capture_ideas` und `server_capture_retry`. Er legt beide und den Zeitindex im vorhandenen Wirkungsjournal automatisch an.

Sprachnotizen der Watch kommen über das iPhone. Der Server kann M4A über `ffmpeg` und ein mehrsprachiges Whisper-Modell selbst transkribieren. Die Ausarbeitung wartet auf den fertigen Text. Sie sendet dem gewählten Abo nur das Transkript. Bei gewählter Sprachzielseite (`voiceParentID`) sind das bis zu 80.000 Zeichen. Ohne eigene Sprachzielseite wartet der Server bei über 6.000 Zeichen auf ein bewusstes `retry` für die vollständige Auswertung. Über 80.000 Zeichen bleibt die Aufnahme mit einem Hinweis zur Aufteilung erhalten. Eine gekürzte Fassung wird nicht als vollständig abgelegt.

Die Ausarbeitung soll auch bei Sprachwechseln Entscheidungen, Aufgaben, Termine, Ideen und offene Fragen trennen und Korrekturen beachten. Sie verlinkt das Original und führt keine Aktionen aus. Bilder und andere Dokumente bleiben bei der separat freigegebenen Zusammenfassung und Dateiablage.

## Erinnerungen je Agent

Läufe auf dem Server und im Worker erhalten maximal zwölf aktive Fakten aus den neuen eigenen Erinnerungen
mit höchstens 2.400 Zeichen innerhalb des bisherigen Kontextlimits. Angeheftete Einträge kommen zuerst,
dann die zuletzt geänderten. Gelöschte, überholte und noch zu prüfende Einträge fehlen im nächsten Lauf.
Explizite Suchanfragen im gemeinsamen Workspace bleiben möglich. Der Agentenfilter ist keine Zugriffssperre
für den Workspace.

Bei Abo-Sitzungen am Server schaltet eine ausdrückliche Regel `allow based.remember` die freiwillige Ablage
eines einzelnen Fakts am Ende einer erfolgreichen Antwort ein. Die Regel in den Agenteneinstellungen des
Hauptagenten eintragen, wenn dieses Verhalten erwünscht ist. Eine pauschale Erlaubnis reicht dafür nicht.
Der Server verarbeitet eine einzelne, für den laufenden Auftrag markierte Schlusszeile mit höchstens
320 Zeichen über das vorhandene Werkzeug. Es läuft keine zweite Modellanfrage. Ein Modell kann den Vorschlag
weglassen. Sensible Angaben brauchen wie bisher die Prüfung in Memories. API-Modelle verwenden ihr normales
Werkzeug `remember`. Die Herkunft kommt aus dem laufenden Auftrag.

Im Reiter Memory nach Agent filtern und bei Bedarf „Forget“ wählen. Der Besitzer kann auch
`DELETE /agents/v1/:agentID/memories/:id` aufrufen. Der Eintrag wandert bei passender Zuordnung in den
Papierkorb. Frühere Laufprotokolle bleiben erhalten.

### Personal subscriptions and switching

Use only your own login in the provider's official program on a private single-owner host. [OpenAI's terms](https://openai.com/policies/terms-of-use/) prohibit sharing credentials, making an account available to others and circumventing usage restrictions. [Anthropic's consumer terms](https://www.anthropic.com/legal/consumer-terms) also restrict account sharing. Its [Claude Code guidance](https://code.claude.com/docs/en/legal-and-compliance) reserves consumer OAuth for supported first-party use. For programmatic integrations use the supported API or a commercial arrangement. Check that the provider permits your particular adapter and workflow before connecting it. An account picker does not grant permission to resell access or evade a limit.

On Mac, the local server creates `~/Based Projects` for the current user with mode 700. Coding and Herdr suggest this folder automatically. You can enter a project subfolder. If the name is taken by a file, a link or a directory without private ownership and permissions, Based tries `~/Based Projects (Local)`. It leaves existing files and permissions intact. If neither folder works, the local server starts with Coding disabled.

Existing explicit settings take precedence. To change the Mac default, you can optionally set `BASED_CODING_ROOT="/Users/example/Projects"` in the private `.based-server.env` next to the local database (owned by the server user, mode 600) and restart. For the standalone server use `--coding-root /path/to/projects`. Keep projects separate from `~/.based-agent-accounts` so Based can save account settings, programs, scheduled continuations and the Herdr switch. Additional accounts require macOS sandbox-exec or Linux bubblewrap.

Use Agents → Runtimes for sign-in and plan reports. Account names are private to the server. Select an account next to the model. A new prompt in the current session keeps its process. An explicit handoff starts a new session even when the program and account stay the same. The next prompt includes the previous transcript. Review what the destination may see. There is no automatic rotation. A provider may omit usage or a reset time.

A Coding failure with an explicit future reset offers one scheduled continuation on that account. If the start fails, choose **Try again** or **Stop**. The server stores this specific transcript in a private resume.json inside .based-agent-accounts until cancellation or dispatch. A restart recreates the session with permission checks. The job is claimed before dispatch. If the machine fails during dispatch, check the result manually. An unknown time never schedules a guessed retry.
