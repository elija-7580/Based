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
5. **Open page** öffnet die Kopie. **Add feedback to page** hängt einen sichtbaren Hinweis an diese Seite an. Wer Zugriff auf die Seite hat, kann den Hinweis lesen. Personen mit Bearbeitungsrechten können auf der Seite ergänzen. Das ist kein separater Kommentar-Thread. **Share** öffnet die reguläre Based-Freigabe für die Kopie. Freigabelinks und Veröffentlichung benötigen einen verbundenen Based-Sync-Server und die entsprechende Funktion im Build. Der Chat wird nicht mitgeteilt.

## Live-Daten

Beispiel für einen Auftrag ist `/artifact Zeige mir den Live-Stand der Agentenaufträge als Diagramm mit window.basedCounts. Zeige ohne Verbindung einen leeren Zustand.`

Bei HTML mit `basedCounts` im Quelltext lässt sich die Übergabe von drei Anzahlen einschalten. `total` zählt Aufträge, `done` abgeschlossene Aufträge und `needsYou` offene Fragen und Vorschläge. Im Projektchat gilt dies nur für das aktuelle Projekt. Die Vorschau startet bei geänderten Zahlen neu. Es gibt keine Übergabe von Titeln, IDs, Auftragsinhalten oder MCP-Zugangsdaten. Die Werte werden direkt beim Aufbau der isolierten Vorschau gesetzt. Beim Wechsel zur Quelle, zum Editor oder zu einem anderen Ergebnis endet die Freigabe. Keine Übernahme in Download, Nachricht oder Seitenkopie.

## Grenzen und Sicherheit

Die Erkennung akzeptiert vollständige Markdown-Blöcke mit `html`, `htm`, `svg` mit SVG-Element sowie `md` oder `markdown` mit führender Hauptüberschrift bis zur HTML-Größengrenze des Editors. Die Liste entsteht aus abgeschlossenen Antworten und deren Varianten. Es gibt keine Änderung am Workspace-Format.

HTML und SVG nutzen die Vorschau des Editors in einem iframe mit `sandbox="allow-scripts"` und `referrerpolicy="no-referrer"`. Die Content Security Policy sperrt externe Skripte und Fetch-Aufrufe. Das Fenster akzeptiert aus dieser Vorschau ausschließlich ein festes Fehlersignal für die Anzeige. Kein Werkzeugaufruf und kein automatisches Senden. Markdown nutzt die bestehende Antwortdarstellung.

Fremden Code vor dem Start prüfen und keine Zugangsdaten eingeben. Der Rahmen begrenzt weder Rechenzeit noch Speicher und ist keine allgemeine Netzisolation. Externe Programme öffnen heruntergeladene Quellen ohne die Based-Sandbox. Eingaben und Reglerstände gehen bei einem Neustart der Vorschau verloren.

## Prüfen

- `pnpm --filter @based/web exec vitest run src/chat/artifacts.test.ts src/chat/conversation.test.ts`
- `pnpm --filter @based/web exec playwright test chat-artifacts --trace off`
- Mit `BASED_SCREENSHOTS=1` im Chromium-Lauf entstehen die Ansichten unter `docs/design/screens/web-chat-artifact-*.png`.
