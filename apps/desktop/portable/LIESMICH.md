# Based mit lokalem Server

Für macOS und Linux auf x64 oder ARM64. Benötigt Node.js ab 22.13 mit dem Modul `node:sqlite` und einen aktuellen Browser. Das passende ZIP vollständig entpacken und im Terminal in den entpackten Ordner wechseln.

## Erster Start

1. Falls die bisherige Vorschau noch läuft, in deren Terminal mit Strg+C beenden. Andere Programme auf den Ports 47824 und 47825 bleiben unangetastet.
2. `sh Start-Based.sh` ausführen. Für dauerhaften Start nach der Anmeldung **stattdessen** einmal `sh Start-Based.sh install` ausführen.
3. Im Browser die lokale Serveradresse prüfen. „Connect“ wählen und die sechs angezeigten Ziffern innerhalb von zwei Minuten im Terminal bestätigen. Den Link privat halten. Im Zweifel die Eingabe leer lassen.
4. Ohne Autostart das Terminal offen lassen. Mit Strg+C den Vordergrundprozess beenden. Beim nächsten Start dasselbe Browserprofil benutzen.

Der Server stellt Web-App, Projekte und Mail auf diesem Computer bereit. Erst nach der Kopplung kann das Browserprofil auf den Server zugreifen. Mailkonten und externe Dienste müssen einzeln verbunden werden. Die lokale Installation läuft unabhängig von Based Next, Beta und Preview. Sie importiert keine bestehenden Arbeitsbereiche.

## Befehle

| Befehl | Wirkung |
| --- | --- |
| `sh Start-Based.sh` | Öffnet [Based](http://127.0.0.1:47824/) und startet bei Bedarf den Server |
| `sh Start-Based.sh pair` | Verbindet ein neues Browserprofil nach Bestätigung im Terminal |
| `sh Start-Based.sh status` | Prüft API und Kopplung und zeigt den Datenordner |
| `sh Start-Based.sh cli config` | Prüft die lokale Kommandozeile, ohne Schlüssel auszugeben |
| `sh Start-Based.sh install` | Richtet einen Hintergrunddienst für die eigene Anmeldung ein und startet ihn |
| `sh Start-Based.sh uninstall` | Beendet und entfernt den Hintergrunddienst. Laufzeit, Daten und Sicherungen bleiben erhalten |

Der Autostart verwendet auf dem Mac einen LaunchAgent und unter Linux systemd im Benutzerkonto. Er braucht keine Administratorrechte. Für ein Update erst im alten Ordner `sh Start-Based.sh uninstall` ausführen, dann die neue Version in einem eigenen Ordner entpacken und dort installieren.

Die Dateien liegen unter macOS in `~/Library/Application Support/Based Portable` und unter Linux in `~/.local/share/based-portable`. Datenbank und Sicherungen sind unabhängig vom entpackten Paket. Vor dem Löschen von Browserdaten oder einem Gerätewechsel die Synchronisierung und Sicherung eigener Daten prüfen. Eine Kopie auf demselben Laufwerk schützt nicht vor einem Defekt des Laufwerks.

## Andere Geräte

Dieses Paket akzeptiert nur lokale Verbindungen. Ein Handy kann die Adresse 127.0.0.1 eines anderen Geräts nicht erreichen. Die separate Mac-App bietet für Geräte im eigenen Tailscale-Netz eine optionale Kopplung unter „Local server“ → „Reachable from your phone“. Für die mobile Web-App ist eine erreichbare HTTPS-Installation erforderlich. Das Linux-Paket ist für Rechner mit aktuellem Browser vorgesehen und wurde nicht als reMarkable-App entwickelt.

## Lokale Cloud-Ordner verbinden

Wähle nur Projektordner aus, deren Dateien dieses Browserprofil und gekoppelte Geräte lesen dürfen. Die Ordner müssen schon auf dem Rechner synchronisiert sein. Based montiert keine Laufwerke und braucht für diese Funktion keine Cloud-Zugangsdaten.

`sh Start-Based.sh folder add kdrive "/absoluter/Pfad/Projekt"` gibt den Ordner frei. Als Anbieter sind `icloud`, `google`, `kdrive` und `other` möglich. Die Freigabe gilt sofort für den lokalen Server. In Drive die Ordnerliste aktualisieren.

`sh Start-Based.sh folder list` zeigt die freigegebenen Pfade. Mit `sh Start-Based.sh folder remove "/absoluter/Pfad/Projekt"` entziehst du die Freigabe. Bereits heruntergeladene Dateien bleiben auf den Geräten. Beim Speichern einer Kopie musst du den Zielordner und Dateinamen bestätigen. Bestehende Dateien werden nicht überschrieben.

## Hintergrundarbeit und GitHub

Der portable Server läuft im Vordergrund oder nach einer ausdrücklichen Installation im Benutzerkonto. Aufträge benötigen einen mit dem Server synchronisierten Arbeitsbereich. Lege für Modell und GitHub bei Bedarf eine private Datei `.based-server.env` direkt im Datenordner an. Sie muss dem eigenen Benutzerkonto gehören und darf nur für dieses Konto lesbar sein, zum Beispiel mit `chmod 600 .based-server.env`. Bewahre sie außerhalb aller verbundenen Ordner auf. Sie enthält Klartext. Zugangsdaten gehören weder ins ZIP noch in den Browser oder ein Versionsarchiv.

Für ein bereits eingerichtetes lokales Modell kann der Inhalt so aussehen. Den Beispielnamen und die Projektzuordnung durch tatsächliche Werte ersetzen.

```dotenv
BASED_PROJECT_MODEL=ollama/MEIN_MODELL
BASED_OLLAMA_URL=http://127.0.0.1:11434
BASED_GITHUB_PROJECTS='{"organisation/repository":"projekt-id"}'
```

Für manuell importierte GitHub-Issues zusätzlich `BASED_GITHUB_TOKEN` mit Leserechten für die benötigten Issues konfigurieren. Beim lokalen Start bleibt der Server nur auf diesem Rechner erreichbar. Ein gesetztes `BASED_GITHUB_WEBHOOK_SECRET` allein macht ihn für GitHub nicht erreichbar.

Statt Ollama lässt sich etwa `BASED_PROJECT_MODEL=openai/MODELL` mit `BASED_OPENAI_API_KEY` konfigurieren. Externe Modelle können Kosten verursachen und erhalten Daten, die du für die Verarbeitung freigibst. Die Optionen `BASED_AGENT_MODEL`, `BASED_AGENT_PROVIDER` und `BASED_AGENT_LOW_MODEL` gelten für ausführende Agenten. Die automatische Sichtung neuer Eingänge und die Hintergrundarbeit für ein Projekt benötigen jeweils eine gesonderte Freigabe in Based.

Nach Änderungen den Server neu starten. Im Vordergrund haben gleichnamige Umgebungsvariablen Vorrang. Beim Autostart die Datei verwenden und für den nächsten regulären Start ab- und wieder anmelden. Bestehende Datenbanken, Ports und Netzwerkfreigaben lassen sich über diese Datei nicht ändern.

## Automatische Ablage für neue Dateien

Standardmäßig bleibt die automatische Ablage aus. Du kannst pro Kategorie **einen bereits freigegebenen Ordner** festlegen. Der gewählte Ordner kann zum Beispiel über iCloud Drive, Google Drive oder kDrive synchronisiert werden. Wenn er mit anderen Personen geteilt wird, können diese die Kopien sehen. Eine KI-Klassifizierung kann falsch sein. Wähle darum zuerst einen privaten Zielordner.

1. Den lokalen Server starten, ein Projektmodell einrichten und die automatische Sichtung von Eingängen in Based ausdrücklich aktivieren.
2. In einem zweiten Terminal im entpackten Paket den gewünschten Ordner freigeben, zum Beispiel mit `sh Start-Based.sh folder add kdrive "/absoluter/Pfad/Rechnungen"`.
3. Mit `sh Start-Based.sh filing add Invoice "/absoluter/Pfad/Rechnungen"` erlaubst du, künftige Rechnungen automatisch dorthin zu kopieren. Weitere mögliche Kategorien sind `Receipt`, `Contract` und `Document`. Jede braucht eine eigene Regel.
4. Mit `sh Start-Based.sh filing list` Regeln ansehen. Mit `sh Start-Based.sh filing remove Invoice` eine Regel entfernen. Für einen anderen Zielordner die alte Regel zuerst entfernen.

Nur neue, vom Server gesichtete Eingänge mit passendem Original auf ihrer Seite und sicherem Namensvorschlag kommen infrage. Unterstützt werden PDF, PNG, JPEG, WebP, GIF, TIFF, HEIC, HEIF, DOCX, XLSX und PPTX. Der Server prüft Dateiendung, Dateikennung, Größe und Prüfsumme. Ein vom Modell vorgeschlagener Ordner hat keinen Einfluss auf das Ziel. Der Server überschreibt keine vorhandene Datei und lässt das Original in Based. Die manuelle Ablage bleibt separat.

Später eintreffende Anhänge prüft der Server höchstens achtmal, ohne erneut das Modell aufzurufen. Ein Namenskonflikt oder nicht verifizierbares Format stoppt die Kopie. Wenn du die automatische Sichtung abschaltest, entfallen alle Regeln und noch wartende Aufträge. Bereits gestartete Kopien können fertig werden. Kopien und Originale bleiben erhalten. Gekoppelte Geräte können den Status im Eingang sehen. Nur der Serverbesitzer kann die Regeln ändern.
