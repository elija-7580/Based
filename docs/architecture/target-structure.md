# Based · Zielstruktur

Ausgangspunkt ist der Zugriffsbranch bei `a1492fcfc6`. Die erste Etappe betrifft die Web-Oberfläche. Zuordnung gemäß `apps/web/src/shell/router.ts`, `sidebarNav.ts` und `components/Sidebar.tsx`.

| Ziel | Bisherige Routen | Erster Schritt und offene Arbeit |
|---|---|---|
| Inbox | notifications, foryou | Gemeinsamer Einstieg, Wechsel in beide Richtungen. Freigaben aus Home und Agents müssen noch zusammengeführt werden. |
| Home | home, chat | Chat über G C oder Befehlssuche. Persönliche Startseite bleibt erhalten. |
| Library | library, page, graph, meetings, drive, customers, customer | Drive und Customers im Kopf, Graph und Meetings bleiben Reiter. Meeting-Notizen bleiben Dokumente. |
| Tasks | tasks | Tracker und Requests bleiben lesbar. Erst nach Einführung gemeinsamer Befehle die Projektansichten verbinden. |
| Agents | team, agent, project, coding | Projekte bleiben bis zur Klärung ihrer Identität direkt aufrufbar. Coding über die Befehlssuche. |
| Mail | mail einschließlich Threads | Eigener Bereich. Nur Hinweise auf relevante Mails in der Inbox. |
| Calendar | calendar, calls, call | Calls in der Kalenderleiste. Die Aufnahme bleibt separat adressierbar. |
| Werkzeuge | settings, connections, trash | Search, Trash und Settings unten. G O öffnet Connections. |

## Fachliche Grenzen und Reihenfolge

1. **Navigation** · Nur Standardpositionen ändern. Keine gespeicherten Listen zurücksetzen. Alte Links, Pins, Drag-and-drop, deaktivierte KI und Beta prüfen. Risiko sind versteckte Ziele. UI-Abnahme in drei Größen und zwei Farbschemata steht aus.
2. **Inbox** · Eine Freigabe anhand der bestehenden Request-ID darstellen. Home und Agenten zeigen Verweise. Eine Benachrichtigung erledigen darf niemals eine Aktion erlauben oder ablehnen. Mit zwei Geräten, Wiederöffnung und abgelaufenen Anfragen testen.
3. **Aufgaben parallel** · In Brain einen gemeinsamen Befehl für Zuweisung einer Tracker-Zeile erarbeiten. Zeilen-ID, Zuständiger und Lauf-ID unterscheiden. Mehrfachverarbeitung und Neustart dürfen keinen zweiten Lauf erzeugen. Bestehende Requests mit eigener Identität separat lesen. Keine automatische Verknüpfung von Projekten allein über gleiche Namen.
4. **Befehle** · Nach Tests die Adapter für UI, Agenten und MCP einzeln auf denselben fachlichen Befehl umstellen. Je Adapter eine explizite Freigabeliste. Ein Tastenkürzel erteilt keine Berechtigung. Berechtigung und Freigabe unmittelbar vor der Wirkung erneut prüfen.
5. **Einrichtung** · Lokal oder Server vor Import wählen. Verbindungen mit Ausführungsort, letztem Test und Reparaturweg anzeigen. Agenten erst nach erfolgreichem Modelltest vorschlagen.

Für Etappe 1 ändern sich weder Datenmodell noch Sync-Protokoll. Spätere Änderungen an Identitäten und Ereignissen erfordern eine eigene Entscheidung mit Altclient- und Migrationstests. Bestehende Workspaces bleiben lesbar.
