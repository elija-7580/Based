# Based einrichten und Daten mitnehmen

Stand der Vorschau vom 16. Dezember 2026. Die Namen der Schaltflächen entsprechen der englischen Oberfläche.

## Ein Arbeitsbereich auf mehreren Geräten

1. Auf dem Mac die bisherige Arbeit sichern und alle Fenster der alten Vorschau schließen. Die neue **Based Preview.app** öffnen. Die Vorschau verwendet den bisherigen Preview-Speicher. Based Next, Beta und die portable Variante haben eigene Speicher.
2. **Settings → Sync & server → This computer** öffnen. Wenn der Mac den Arbeitsbereich bereitstellen soll, **Local server** einschalten. Sobald der Server bereit ist, **Use for sync** wählen. Bei einem bereits verbundenen Arbeitsbereich den bisherigen Server beibehalten. Vor einem Wechsel die Synchronisierung und eine Sicherung prüfen.
3. Für den Zugriff über das eigene Tailscale-Netz **Reachable from your phone** einschalten. **Add device** wählen und den QR-Code am zweiten Gerät scannen. Ohne Kamera in Based **Open an existing workspace** öffnen und Adresse und kurzen Code eintippen. Serveradresse prüfen und **Connect** wählen. Am ersten Gerät die Zahl antippen, die das neue zeigt. Der Code gilt zwei Minuten und einmal. Bei Verlust kann man das Gerät über **Paired devices → Revoke** sperren. Bereits gespeicherte lokale Kopien bleiben erhalten. An einem eigenen Server (Docker, Tailnet, auch ohne HTTPS) stehen **Add device** mit QR-Code und die Liste **Devices** direkt unter **Settings → Sync & server**, sobald das Gerät mit dem Haupt-Token verbunden oder über das Konto angemeldet ist. Ein gesperrtes Gerät zeigt **Sign in again…**.
4. Eine leere Ansicht auf dem neuen Gerät bedeutet oft, dass es einen eigenen lokalen Speicher geöffnet hat. Erst Server und Kopplung prüfen. Browserdaten und Originale bis zum abgeschlossenen Abgleich beibehalten.
5. Die Web-App lässt sich in Safari über **Teilen → Zum Home-Bildschirm** installieren. Der private Webzugang öffnet die Oberfläche. Für Daten, Hintergrundarbeit und Mail braucht die App zusätzlich einen erreichbaren Based-Server. Bei einem getrennten Web-Host muss der Server dessen genaue HTTPS-Herkunft in `BASED_ALLOWED_ORIGINS` erlauben. Eine Loopback-Adresse verweist immer auf das gerade benutzte Gerät.

Für eine dauerhafte Installation auf einem Server die Anleitungen [Server](server.md), [lokaler Betrieb](desktop.md) und [Web-App](../apps/web/INSTALL.md) verwenden. Nur einen verantwortlichen Server pro Arbeitsbereich betreiben. Beim nativen Mac-Server muss Based laufen und der Rechner wach sein. Die Hintergrundarbeit der Geräte kann unterbrochen werden, der Server führt freigegebene Aufträge weiter aus.

## Was sich bedienen und automatisieren lässt

| Bereich | Direkte Bedienung | Agent und Freigaben |
| --- | --- | --- |
| Projekte | Projekteinstellungen öffnen, Regeln und Budget wählen, Ausführung am Server einschalten | Neue Aufträge können serverseitig geplant werden. Für Rückfragen, Delegation und Freigaben dient der Eingang. Modell und Zugangsdaten müssen am Server eingerichtet sein. |
| Eingang | Text, Foto, Screenshot, Sprachaufnahme oder Datei erfassen. Über **File a copy** Ordner und Namen prüfen | Unter **Settings → Agents → Inbox captures** die Sichtung aktivieren. Dabei erhält das gewählte Modell Texte, Namen und vorhandene Texterkennung oder Transkripte. |
| Dateien | In **Drive** Google Drive oder kDrive verbinden. Einen lokalen iCloud-Drive-, kDrive- oder anderen synchronisierten Ordner am Mac in **Sync & server → Connected folders** auswählen. | Pro freigegebener Kategorie kann der Besitzer auf dem Server genau einen freigegebenen Ordner für neue Kopien auswählen. Ein Google-Drive-Ordner auf dem Mac funktioniert dafür ebenfalls. Direkte API-Uploads aus der Inbox werden einzeln bestätigt. Die Quelldatei bleibt auf der Seite. |
| Mail | Konten über IMAP und SMTP verbinden. Eigene Signaturen für neue Nachrichten, Antworten und Weiterleitungen setzen. Anhänge und Ordnerwechsel sind verfügbar. | **Mail → Review → Daily routine** erstellt bis zu fünf Antwortvorschläge pro Konto. Die Prüfung ist auch von Home erreichbar. Der Versand bleibt eine einzelne Entscheidung. Die Routine benötigt ein Modell mit Werkzeugzugriff. |
| Kontakte | **People → ⋯ → Sync contacts…**. iCloud, Google, Outlook, Fastmail, Infomaniak oder einen CardDAV-Server (Nextcloud) verbinden. Das erste Adressbuch gleicht sofort ab, jedes weitere erst nach dem Einschalten. | Freigegebene CRM-Werkzeuge können Personen finden und bearbeiten. Änderungen können bei aktiver Synchronisierung das externe Adressbuch erreichen. |
| Kalender | **Calendars** blendet Quellen ein oder aus. **Schedule a task** reserviert Zeit für eine Aufgabe. **Share availability** kopiert ausgewählte Zeitfenster oder erzeugt einen Buchungslink. | Agenten können Based-Termine lesen, anlegen, verknüpfen und ändern. Vor einer Löschung ist eine Bestätigung erforderlich. Der Agent muss externe Quellen für freie Zeiten separat prüfen. |
| Meetings | In Meetings und Voice notes Aufzeichnungen und Transkripte öffnen. Eine Aufnahme im Eingang erst nach Bestätigung transkribieren. | Der konfigurierte Transkriptionsdienst verarbeitet die Aufnahme. Den Text kann man anschließend mit Based auswerten. Die KI-Sichtung erhält keine Rohaufnahme. |
| GitHub | Repository im Server einem Projekt zuweisen. Über **Settings → Agents → Background work** aktualisieren oder Issues per signiertem Webhook übernehmen. | Ein Issue wird als Projektfrage übernommen. Änderungen in Based schreiben keine Issues, Kommentare oder Fehler automatisch ins externe Repository. |

## Dokumente automatisch ablegen

Auf dem Hauptgerät einen eigenen Zielordner für eine Kategorie freigeben. Jeder gekoppelte Client mit Zugriff auf diesen Server kann den freigegebenen Ordner lesen. Unter **Inbox captures** erst die Zusammenfassungen aktivieren, dann **Automatic filing → Add rule** öffnen. Zum Beispiel für **Invoice** den Ordner **Rechnungen** auswählen und die Regel bestätigen. Betroffene Personen mit Zugriff auf diesen Ordner sehen anschließend die Kopien.

Die Regel gilt nur für passende neue Eingänge mit einer geprüften Datei und einem verwendbaren Namensvorschlag. Das Modell kann falsch klassifizieren. Originale bleiben in Based. Ein Namenskonflikt überschreibt keine vorhandene Datei. Für alte Dokumente **File a copy** verwenden. Beim Abschalten der Sichtung verfallen die Regeln. Für die portable Variante erklärt die [Terminalanleitung](../apps/desktop/portable/LIESMICH.md) die Einrichtung.

## Kalender und Agenten

- **Calendar** zeigt Tag, Woche, Monat, Jahr oder Liste. Die Pfeile blättern, **T** springt zu heute. Unter **Calendars** lassen sich Quellen ausblenden, eine zweite Zeitzone wählen oder die Woche am eingestellten Wochentag beginnen. Der Export liegt unter **Import & export**.
- Im Zeitraster öffnet ein freies Feld einen neuen Termin. Mit der Maus einen Bereich aufziehen, einen Based-Termin verschieben oder am unteren Rand seine Dauer ändern. Beim Ziehen einer Wiederholung verschiebt sich nur der gewählte Termin. Im Editor lässt sich die ganze Based-Serie ändern. **Schedule a task** öffnet die unerledigten Aufgaben. Aufgabe wählen oder auf das gewünschte Zeitfenster ziehen und bestätigen.
- **Agents → New agent → Templates & AI** öffnet sieben Vorlagen oder kopiert den Text einer bestehenden Rolle. Die KI kann einen Entwurf an ein Projekt und vorhandene Rollen anpassen. Modell, Kontext und Vorschläge vor dem Speichern prüfen. Neue Agenten beginnen ohne freigegebene externe Verbindungen. Eine Vorlage startet keinen Auftrag. Die Regeln eines Projekts gelten weiterhin.
- Unter **Settings → Models** zuerst ein Modell einrichten. Vor dem unbeaufsichtigten Einsatz einen Testauftrag ohne Schreibrechte ausführen und seine Rückmeldung im Projekt prüfen. Für geplante Arbeit bei geschlossenem Client den [Server einrichten](project-background.md).

## Termine teilen

Unter **Calendar → Share availability** Dauer, Wochentage und Uhrzeiten einstellen. Einzelne Zeiten abwählen. **Copy times** funktioniert ohne Buchungsserver. Ein Live-Link braucht einen erreichbaren HTTPS-Freigabezugang und `BASED_SHARE_URL`. Nur den eingeschränkten Freigabezugang veröffentlichen. Gäste sehen freie Zeiten in ihrer Zeitzone und können eine ICS-Datei herunterladen. Bei der Buchung prüft der Server Based und CalDAV erneut. Für lokale Kalenderabos gilt der Stand beim Erstellen des Links. Die Reservierung erscheint im Based-Kalender. Es wird keine automatische Einladung verschickt.

## Austauschformate und offene Grenzen

| Daten | Unterstützter Weg | Wichtige Grenze |
| --- | --- | --- |
| Kontakte | vCard und CSV einschließlich Google-Spalten | Google erfordert eine eigene OAuth-Anwendung mit People API. iCloud und Infomaniak benötigen geeignete App-Passwörter. |
| Kalender | ICS-Feed, CalDAV, ICS-Import eines Jahres bis 500 Einträge und 4 MB, Export der sichtbaren Termine | Abos sind lesbar. Beim Dateiimport entstehen einzelne Termine. Externe Serien und Termine mit Gästen in der Quell-App bearbeiten. |
| Mail | IMAP, SMTP, EML und MBOX, Google-Anmeldung, Gmail-Labels und geplanter Versand | Für Google ist eine eigene OAuth-Anwendung notwendig. Zeitversetzter Versand benötigt einen laufenden Based-Server. Ein abgelaufener Rücknahmezeitraum lässt sich beim Empfänger nicht rückgängig machen. |
| Transkripte | TXT, SRT, WebVTT, JSON und Markdown-Export | Ein echter Transkriptionsdienst muss konfiguriert sein. Sprecher und Zeitangaben hängen von den Quelldaten ab. |
| Seiten und Datenbanken | Notion-Export, Markdown, HTML, Word, Obsidian, Evernote, OPML, CSV, JSON Lines und Based-Archiv je nach Importweg | Komplexe Ansichten, Formeln und fremde Blocktypen vor einem vollständigen Wechsel anhand eines Beispiels prüfen. |
| Integrationen | API, MCP-Werkzeuge und freigegebene GitHub-Webhooks | Zugriff und unterstützte Aktionen hängen vom Anbieter, Modell, Projekt und Gerät ab. Google Docs, Sheets, Slides und Drive-Dateien können als freigegebene Links eingebunden werden. |

## Technische Anleitungen

- [Adressbücher und OAuth](contact-sync.md)
- [Mail und Signaturen](mail.md), [Google](mail-google.md), [Archivimport](mail-import.md) und [zeitversetzter Versand](mail-scheduling.md)
- [Buchungslinks](calendar-booking.md)
- [Sprachaufnahmen und Transkripte](transcript-exchange.md)
- [Servermodell, Projektregeln und GitHub](project-background.md)
- [iPhone, Apple Watch und Teilen-Erweiterung](../apps/mobile/ios/README.md)
- [Unterstützte Importe](import-sources.md)
- [MCP und Agentenwerkzeuge](mcp.md)

## Kalender mit Tastatur und Touch bedienen

| Aktion | Tastatur |
| --- | --- |
| Tag, Woche, Monat, Jahr, Liste | D, W, M, Y, L |
| Zurück, weiter, heute | [, ], T |
| Termin anlegen, sichtbare Termine suchen | N, F |
| Nächster oder vorheriger Termin, Auswahl öffnen | J, K, Eingabe |
| Uhrzeit im Textfeld ändern | Pfeil auf oder ab für eine Minute, mit Umschalttaste für 15 Minuten |

Auf dem Handy öffnet ein Tipp auf einen Termin dessen Details. Start, Ende und Datum lassen sich dort ändern. In Tag, Monat und Liste wechselt ein horizontaler Wisch den Zeitraum. Eine freie halbe Stunde wird werktags zwischen 9 und 18 Uhr vorgeschlagen, sobald alle verbundenen Kalender geprüft sind. Ausgeblendete Kalender zählen bei der Prüfung mit. Der Vorschlag öffnet einen Entwurf. Erst **Create** speichert ihn.

Eine Übersicht über die Werkzeuge für externe KI-Clients findest du unter [MCP-Funktionen](mcp-capabilities.md).
