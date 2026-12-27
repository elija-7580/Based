# Artifacts im Agent-Chat

Mit `/artifact` im allgemeinen Chat beginnen. Beispiele für die drei Formate sind

- `/artifact Erstelle einen Reiserechner mit Reglern für Nächte und Preis pro Nacht.`
- `/artifact svg Zeichne ein responsives Streckennetz mit drei Haltestellen.`
- `/artifact markdown Schreibe einen kurzen Projektplan mit Überschrift und Checkliste.`

Der Auftrag durchläuft Modellwahl, Kostenfreigabe und Datenschutzprüfung des Chats. Im Verlauf steht die ursprüngliche Eingabe. Die Anweisung zum Ausgabeformat erhält nur das Modell. Der Projektchat erkennt fertige Antworten des Hauptagenten ebenfalls. Dort bleibt der bestehende Projektplaner zuständig.

## Arbeiten mit Ergebnissen

1. **Preview** öffnet das Ergebnis neben dem Chat. In schmalen Fenstern führt Schließen zurück zum Gespräch. **Artifacts** im Kopf öffnet über die Liste zuerst **Source**. Identische Quellen desselben Formats erscheinen nur einmal. Unter **Artifact actions** stehen Handybreite, Neustart und Download zur Verfügung.
2. **Edit source** öffnet den Editor. **Save version** legt eine Fassung im Tab an und startet die Vorschau. **Changes** vergleicht mit der vorigen Fassung oder der letzten gleichnamigen Antwort desselben Formats. Gleiche Titel sind nur eine Hilfe zum Vergleich, keine Identitätsprüfung. **Version history** öffnet ältere Quellen. **Restore as new version** übernimmt eine ältere lokale Fassung, ohne neuere zu löschen.
3. **Ask for changes** übernimmt die aktuelle Quelle samt eventueller Textmarkierung aus dem Editor in eine sichtbare Nachricht. Bei vorhandenem Chatentwurf bleibt dieser unverändert. Der Nutzer prüft und sendet selbst. Je nach Format gibt es zusätzlich Korrektur, Kürzen, Barrierefreiheit und Codeprüfung. Bei einem gemeldeten Skriptfehler bereitet **Ask to fix** eine Reparaturanfrage vor.
4. **Save as page** speichert die gewählte Fassung als eigenständige Kopie in **Private**. Markdown wird normal importiert, HTML und SVG als Codeblock gespeichert. Vom Agenten gelieferte Quellen bleiben im Chat. Lokale Bearbeitungen und Zwischenstände nutzen den Sitzungsspeicher des Tabs. Bei vollem Speicher bleibt die Änderung nur im offenen Fenster. Für dauerhafte Ablage die Seite speichern oder die Datei herunterladen.
5. **Open page** öffnet die Kopie. **Add feedback to page** hängt einen sichtbaren Hinweis an diese Seite an. Wer Zugriff auf die Seite hat, kann den Hinweis lesen. Personen mit Bearbeitungsrechten können auf der Seite ergänzen. **Share** öffnet die reguläre Based-Freigabe für die Kopie. Freigabelinks und Veröffentlichung benötigen einen verbundenen Based-Sync-Server und die entsprechende Funktion im Build. Der Chat wird nicht mitgeteilt.

## Kommentare und Antworten

**Page comments** im Artefakt oder oben auf der gespeicherten Seite öffnet dieselbe Diskussion. Jeder neue Kommentar beginnt einen Thread. **Reply** antwortet in diesem Thread. Der Seiteninhalt bleibt unverändert. Für eine Notiz im Dokument steht weiterhin **Add feedback to page** zur Verfügung.

Der Besitzer liest und schreibt Kommentare im eigenen Workspace, auch offline; sie werden wie Seiten abgeglichen. Für Gäste gelten die Freigaberechte der jeweiligen Seite. Die Zahl neben dem Symbol oben auf der Seite zeigt, wie viele Kommentare es gibt. Erledigte Gespräche zählen nicht mit. Wer den Link in Based mit **Can comment** öffnet, darf antworten und eigene Threads beginnen. **Can view** erlaubt nur das Lesen. Die Liste aktualisiert sich im offenen Dialog alle 15 Sekunden und über **Refresh**. Erwähnungen führen keine Aktionen aus. Für Antworten in Threads brauchen Client und Server die neue Version.

Der Haken am ersten Kommentar erledigt das Gespräch, es steht dann unter **Show resolved** und lässt sich mit **Reopen** oder durch eine Antwort wieder öffnen. Bearbeiten und Löschen stehen im Menü am Kommentar:

| Wer | Bearbeiten | Löschen | Erledigen |
|---|---|---|---|
| Besitzer | eigene | alle | alle |
| Mitglied mit **Full access** | eigene | alle | alle |
| Mitglied mit **Can comment** oder **Can edit** | eigene | eigene, ein Gespräch nur ohne fremde Antworten | alle |
| Gast über einen Link | nein, alle Gäste teilen sich eine Kennung | nein | alle |
| **Can view** | nein | nein | nein |

Wird ein Kommentar bearbeitet oder gelöscht, zieht die Meldung im Eingang des Besitzers nach. Kommentare an Aufgaben lassen sich ebenso bearbeiten und löschen; bereits gestartete Läufe bleiben davon unberührt, und Antworten von Agenten gehören zu ihrem Lauf.

## App-Zustand auf diesem Gerät

**Artifact actions → Remember app state** (in der iPhone-App unter „…“) startet die HTML-Vorschau neu und aktiviert den verschlüsselten Gerätespeicher für genau diesen Chat oder dieses Projekt und diesen Quelltext. **Forget app state** löscht den Zustand. Die Zuordnung zur gespeicherten Seite liegt ebenfalls im Gerätespeicher. Ein Export oder eine Freigabe der Seite enthält weder den lokalen App-Zustand noch die MCP-Verbindung. Der Verlauf manueller Codefassungen bleibt im Tab.

Einfache Formulare können mit stabilen IDs oder Namen arbeiten. Beim Öffnen stellt Based geeignete Eingaben wieder her und löst die Ereignisse `input` und `change` aus. Komplexere Apps lesen `window.basedState` beim Start und speichern bei Änderungen mit `window.saveBasedState?.({ selected: 3 })`. Der gesamte JSON-Zustand ist auf 65.536 Zeichen begrenzt. Die App entscheidet selbst, was sie übergibt. Nur bei vertrauenswürdigem Code einschalten und keine vertraulichen Daten eingeben.

## MCP-Live-Daten

Beispiel für einen Auftrag ist `/artifact Erstelle ein Diagramm aus window.basedData mit den Feldern Monat und Umsatz. Zeige vor dem Verbinden einen Leerzustand.`

1. **Artifact actions → Connect live data** öffnen. Die Liste zeigt die als lesend gekennzeichneten Werkzeuge verbundener HTTP-MCP-Server. Im Projekt müssen auch Hauptagent und Projekt zugelassen sein. Eine Kennzeichnung durch den Server ist keine Garantie für sein Verhalten.
2. Werkzeug wählen und Argumente als JSON-Objekt eingeben. **Read data** ruft es auf und zeigt die Antwort zur Prüfung. **Use in preview** übergibt das Ergebnis an den HTML-Code als `window.basedData`. JSON wird geparst, sonst erhält die App Text. Ergebnisse über 256.000 Zeichen werden abgewiesen.
3. **Refresh data** ruft dieselbe Abfrage erneut auf. Optional aktualisiert **Refresh every minute while visible** sie bei sichtbarem Tab einmal pro Minute. Geänderte Daten starten die Vorschau neu. Ein Fehler pausiert automatische Aktualisierungen. **Disconnect** trennt die Verbindung.

Pro Vorschau kann eine MCP-Abfrage aktiv sein. Bei Live-Daten pausiert der App-Speicher. Das Artefakt selbst kann weder ein Werkzeug wählen noch Argumente ändern oder einen Aufruf auslösen. Die Verbindung wird beim Schließen oder Wechseln der Ansicht beendet.

## Auftragszahlen

Beispiel für einen Auftrag ist `/artifact Zeige mir den Live-Stand der Agentenaufträge als Diagramm mit window.basedCounts. Zeige ohne Verbindung einen leeren Zustand.`

Bei HTML mit `basedCounts` im Quelltext lässt sich die Übergabe von drei Anzahlen einschalten. `total` zählt Aufträge, `done` abgeschlossene Aufträge und `needsYou` offene Fragen und Vorschläge. Im Projektchat gilt dies nur für das aktuelle Projekt. Die Vorschau startet bei geänderten Zahlen neu. Es gibt keine Übergabe von Titeln, IDs, Auftragsinhalten oder MCP-Zugangsdaten. Die Werte werden direkt beim Aufbau der isolierten Vorschau gesetzt. Beim Wechsel zur Quelle, zum Editor oder zu einem anderen Ergebnis endet die Freigabe. Keine Übernahme in Download, Nachricht oder Seitenkopie.

## Grenzen und Sicherheit

Die Erkennung akzeptiert vollständige Markdown-Blöcke mit `html`, `htm`, `svg` mit SVG-Element sowie `md` oder `markdown` mit führender Hauptüberschrift bis zur HTML-Größengrenze des Editors. Die Liste entsteht aus abgeschlossenen Antworten und deren Varianten. Es gibt keine Änderung am Workspace-Format.

HTML und SVG nutzen die Vorschau des Editors in einem iframe mit `sandbox="allow-scripts"` und `referrerpolicy="no-referrer"`. Die Content Security Policy sperrt externe Skripte und Fetch-Aufrufe. Das Fenster akzeptiert aus der aktiven Vorschau ein festes Fehlersignal und bei aktiviertem Gerätespeicher eine begrenzte JSON-Nachricht für diese Fassung. Kein Werkzeugaufruf und kein automatisches Senden.

In der iPhone-App läuft die Seite nicht im Fenster von Based, dort sind Rahmen und Skripte im Text gesperrt. Sie bekommt eine eigene Ansicht von iOS ohne Speicher und mit derselben Content Security Policy (`mobile/ArtifactFrame.tsx`, `Screens/ArtifactFrame.swift`). Links darin führen nirgends hin.

Eine Vorschau bleibt nie wortlos leer (`chat/previewReport.ts`): Sie meldet Skriptfehler, gesperrte Adressen aus dem Netz und eine Seite ohne sichtbaren Inhalt. Angezeigt wird nur der Name des Rechners, nie ein Text aus der Seite. **Ask to fix** bereitet eine Bitte um eine Fassung ohne Netz vor.

Markdown nutzt die bestehende Antwortdarstellung.

Fremden Code vor dem Start prüfen und keine Zugangsdaten eingeben. Der Rahmen begrenzt weder Rechenzeit noch Speicher und ist keine allgemeine Netzisolation. Externe Programme öffnen heruntergeladene Quellen ohne die Based-Sandbox. Ohne aktivierten App-Speicher gehen Eingaben und Reglerstände bei einem Neustart der Vorschau verloren.

## Prüfen

- `pnpm --filter @based/web exec vitest run src/chat/artifacts.test.ts src/chat/conversation.test.ts`
- `pnpm --filter @based/web exec playwright test chat-artifacts --trace off`
- Mit `BASED_SCREENSHOTS=1` im Chromium-Lauf entstehen die Ansichten unter `apps/web/test-results/screens/web-chat-artifact-*.png`.
