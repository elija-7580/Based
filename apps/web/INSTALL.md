# Based als Web-App

Öffne die private HTTPS-Adresse auf dem Gerät, auf dem du Based nutzen möchtest. Eine Adresse mit `localhost` oder `127.0.0.1` funktioniert nur auf dem Gerät, auf dem der Server läuft.

- [iPhone und iPad](https://support.apple.com/de-at/guide/iphone/iphea86e5236/ios) – In Safari auf **Teilen → Zum Home-Bildschirm** tippen. Falls angeboten, **Als Web-App öffnen** aktivieren. Mit **Hinzufügen** bestätigen.
- [Mac ab macOS Sonoma](https://support.apple.com/de-at/104996) – In Safari **Ablage → Zum Dock hinzufügen** auswählen.
- [Linux und Mac mit Chrome](https://support.google.com/chrome/answer/9658361?hl=de&co=GENIE.Platform%3DDesktop) – In der Adressleiste das Installationssymbol wählen. Alternativ im Menü von Chrome die Seite als App installieren.

Öffne Based danach über das neue Symbol. Lass die App beim ersten Start online, bis unter **Settings → Sync & server → This device → Web app → Offline access** der Status **Ready** erscheint. Die Offline-Dateien benötigen je nach Version etwa 16 MB. Bei **Update ready** zuerst die Arbeit sichern und dann alle Based-Fenster und -Tabs schließen. Beim nächsten Start steht die neue Version bereit.

## Ein Gerät koppeln

1. Auf dem Hauptgerät unter **Settings → Sync & server** einen Gerätenamen eingeben und **Pair…** wählen. Verwende dafür den Hauptzugang des Servers. Auf dem Mac ist die lokale Kopplung über ein bereits verbundenes privates Tailscale-Netz möglich.
2. Auf dem neuen Gerät den QR-Code mit der Kamera öffnen. Für eine bereits installierte Web-App **Open an existing workspace** wählen und den Link dort einfügen. Auf unterstützten Geräten öffnet **Scan QR code** den Scanner in Based. Der Link gilt zwei Minuten und lässt sich einmal verwenden.
3. Die Serveradresse prüfen und **Connect** wählen. Den angezeigten sechsstelligen Code auf dem Hauptgerät eingeben und **Approve device** wählen. Beide Geräte online lassen, bis die Verbindung steht.
4. Bei einem bestehenden lokalen Arbeitsbereich den Hinweis zum Zusammenführen beachten. Wenn die Daten getrennt bleiben sollen, die Kopplung abbrechen und ein eigenes Browserprofil verwenden.

Eine abgelaufene Einladung lässt sich auf dem Hauptgerät ersetzen. Bei einem Verbindungsabbruch nach der Genehmigung zuerst auf dem neuen Gerät erneut **Connect** wählen. Wenn ein Gerät verloren geht, unter **Paired devices** mit **Revoke** den Zugang sperren. Bereits gespeicherte lokale Kopien bleiben erhalten.

## Arbeitsbereich und Datenschutz

Jedes Browserprofil und jede Adresse kann einen eigenen lokalen Speicher haben. Auch eine installierte Web-App kann getrennt von Safari starten. Um bestehende Daten zu verwenden, verbinde unter **Sync & server** denselben Arbeitsbereich. Vor dem Löschen von Websitedaten oder einem Adresswechsel Synchronisierung oder Sicherung prüfen. Die lokale Datenbank und Offline-Dateien können dabei verloren gehen.

Verwende ein vertrauenswürdiges Gerät. Die App kann offline bereits lokal vorhandene Inhalte öffnen. Neue Daten vom Server, externe Integrationen und Cloud-Modelle benötigen eine Verbindung. Die Web-App benötigt einen aktuellen Browser mit WebAssembly und Dateispeicher für Websites. Linux allein garantiert diese Funktionen auf einem E-Ink-Gerät nicht.

## Bereitstellung

Im Repository mit `pnpm --filter @based/web build` bauen. Den Inhalt von `apps/web/dist` unter der Wurzel einer eigenen HTTPS-Adresse bereitstellen. Bei privatem Zugriff auch Manifest, Icons, Worker und Assets mit derselben Sitzung ausliefern. Für `based-sw.js` JavaScript, für `manifest.webmanifest` den Medientyp `application/manifest+json` und für WASM `application/wasm` verwenden. HTML, Worker und Manifest bei jedem Abruf erneut validieren. Beim Update alle Dateien gemeinsam veröffentlichen und alte Asset-URLs für laufende Sitzungen verfügbar lassen.

Der Service Worker prüft jedes statische Release-Asset gegen die beim Build erzeugte SHA-256-Prüfsumme. Nachträgliche Änderungen am HTML oder JavaScript durch den Hoster verhindern die Offline-Installation. Normale HTTP-Komprimierung ist möglich. API-Antworten, Dokumente und Zugangsdaten landen nicht im Service-Worker-Cache. Ein unvollständiges Update lässt die letzte vollständige Version intakt.
