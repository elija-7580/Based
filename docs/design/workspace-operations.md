# Based im Alltag · Technik und Abnahme

[Bedienung und Gestaltungsregeln](workspace.md) · [Frühere Sichtprüfung](workspace-audit.md)

## Das Arbeitsmodell

1. **Eine Seite hat eine stabile ID.** Eine Datenbank definiert ihre Properties und Ansichten an der Quelle. Favoriten und eingebettete Ansichten verweisen auf diese Quelle. Wer eine Zeile über eine verknüpfte Tabelle ändert, sieht die Änderung auch im Original. Ansichtsfilter bleiben getrennt. „Library → Manage types“ legt Bezeichnung und Farbe an der Datenbank ab. Ein Stern steuert den Schnellzugriff. Weder das Umbenennen noch das Entfernen einer Farbmarke löscht Felder.
2. **Fachansichten greifen auf dieselben Daten zu.** People, Companies und Verkaufsstufen bieten passende Vorgaben. Über „Database → Open as database“ lassen sich Eigenschaften, Ansichten und Titel ändern. Für Pflanzen und Erde können zwei beliebige Datenbanken mit einer Relation und eigenen Typen verwendet werden. Ein Typname aktiviert keine Kontakt-Automatik. Für andere Schemata verbindet [Match rows](library-matching.md) zwei Felder über einen eindeutigen Wert oder die Domain. Manuelle Verknüpfungen bleiben erhalten. Die spezialisierte CRM-Regel kann Firmen anlegen. Ein freier Abgleich verknüpft nur bestehende Zeilen.
3. **Delegieren ist eine Datenbankoperation.** Agents und Squads zeigen das Eingabefeld direkt. Auto vergleicht den Auftrag mit Namen und Rollen. Bei Gleichstand übernimmt der Hauptagent. Die Auswahl lässt sich pro Auftrag überschreiben. Enter zeigt Aufgabe und Lauf direkt beim Feld. Umschalt+Enter fügt eine Zeile ein. Eine bestehende Aufgabe behält ihre ID. Der Delegate-Befehl verbindet Aufgabe, Lauf und gegebenenfalls Seite, Datenbank oder Whiteboard in einer Transaktion. Der bereits vorhandene Ausführer übernimmt. Ein fehlendes Modell bleibt sichtbar. Ein gespeicherter Auftrag ist noch kein erledigter Auftrag. Der allgemeine Planer in Home unterscheidet Fragen und Arbeitsaufträge. Chatnachrichten erzeugen keine zusätzlichen Tracker-Zeilen.
4. **Berechtigungen sind zweckgebunden.** Die Freigabe eines Mailkontos, die Freigabe eines Werkzeugs für einen Agenten und das Versenden einer Nachricht sind getrennte Entscheidungen. Ein automatischer Eingangslauf darf einen Entwurf vorbereiten. Die Abnahmesituation ist ein einziger Entwurf je Nachricht, der vor externem Versand zur Freigabe vorliegt. Die Tagesdemo mit erfundenen Terminen ist dafür kein Live-Nachweis.
5. **Suche und Gedächtnis haben verschiedene Aufgaben.** Quick Find liefert lokale Treffer vor langsamen Quellen, verwirft überholte Antworten und bietet bei Teilfehlern einen neuen Versuch. Der Textfilter unter Memory bleibt verfügbar. Nach Sitzungsfreigabe und Installation des lokalen E5-Modells durchsucht recall_memories alle aktiven Erinnerungen. Worttreffer haben Vorrang, passende Vektortreffer füllen die zwölf Plätze auf. Der komprimierte Index liegt lokal pro Memories-Datenbank. Geänderte Inhalte, Freigaben und Modellversionen werden berücksichtigt. Beim Neustart ist die Freigabe wieder aus. Revoke löscht den Index und behält das Modell für die Seitensuche. Automatischer Agentenkontext und serverseitiger Recall bleiben getrennt.

## Was gehört wohin?

| Aufgabe | Bedienung und Abnahme |
| --- | --- |
| Andere Startseite | Workspace → Home & pages → Agent overview. Öffnen lässt die persönliche Startseite bestehen. „Set as Home“ ersetzt sie. Beim Einstieg ohne KI ist die Aktivierung ausdrücklich getrennt. Die Notes-Beta enthält die Agentenoberfläche nicht. |
| Übersicht | Liste und Hauptagent nebeneinander. Wochenansicht, Briefing, Fortschritt und Schnellzugriffe sind konfigurierbar. Letzte Besprechung und doppelte Fußleisten entfallen in der Voreinstellung. Auch bei schmalem Fenster bleiben Eingabe und Modell erreichbar. |
| Kalender, Calls, Meetings | Navigation per Tastatur, Tag und Woche, Termine der sichtbaren Kalender, laufende Nachtschichten und Einstieg außerhalb der Bürozeiten prüfen. Notizen am Termin öffnen. |
| Navigation | Kein festes Logo. Workspace enthält die Identität und die Navigationseinstellungen. Settings übernimmt das Fenster und kehrt zum vorherigen Inhalt zurück. Sync & server enthält die Geräte. Übergeordnete Seiten sind im Pfad erreichbar. |
| Erstellen und Suchen | Create → Customize. Ziehen oder Tastatur ändert Reihenfolge und Ziffern, der Stern bestimmt die direkte Aktion. Escape verwirft. ⌘K zeigt wenige letzte Ziele. Modifier halten blendet passende Hinweise ein. |
| Editor | / öffnet in der Seitenansicht das Blockmenü am Cursor. Textauswahl bleibt nativ, Blockauswahl beginnt im Rand. Escape oder Fokusverlust verwirft die Vorschau. „…“ bündelt Seitenaktionen und die Suche nach verwandten Stellen. |
| Graph und große Datenbanken | Fit, Suche, Gruppierung, Ziehen, Zoom und Auflösen einzeln prüfen. Die Gruppierung ändert keine Datensätze. Bei dichten Netzen haben ausgewählte Titel Vorrang. |
| Google | Eine gemeinsame Anmeldung für bis zu sieben ausgewählte Workspace-Werkzeuge. [Gmail und Kontakte auf dem Server](../mail-google.md) teilen auf Wunsch eine zweite Anmeldung. Separat eingerichtete Konten bleiben getrennt. Zusätzliche Rechte können erneute Zustimmung verlangen. |
| Apple | Ein App-Passwort für iCloud Mail und Kalender. Kontakte lassen sich mit gesonderter Zustimmung über dieselbe Anmeldung aktivieren. Für Drive muss der Mac den gewählten Ordner freigeben. |
| Server und Geräte | Lokaler Start und Sync in einem Schritt auf dem Desktop. Für weitere Geräte kurzlebige Einladung und Codevergleich. Externe KI-Apps bekommen einen eigenen widerrufbaren Zugang. Ein Suchtreffer darf keine Einladung ausstellen. |
| Mobile Nutzung | Eingabe, Fokus, Überlauf, Tastatur, Reihung per Touch, farbige Typen und Kontoeinrichtung bei 390 Pixeln. Browserprüfungen separat von der Abnahme auf einem echten iPhone erfassen. |

## Technische Weiterentwicklung

- Die Qualität der semantischen Suche mit einem mehrsprachigen Prüfsatz messen. Zeit bis zum ersten Treffer nach Neustart und bei warmem Index getrennt ausweisen.
- Für neue Hintergrundaktionen zuerst Quelle, eindeutige Ereignis-ID, Berechtigung und erforderliche Freigabe festlegen. Nach Offline-Zeit oder Wiederanlauf darf ein doppeltes Ereignis keine zweite externe Aktion auslösen. Den automatischen Test für Mail auf Kalenderbuchungen und mehrstufige Aktionen ausweiten.
- Bei jeder Änderung erst Datenoperation und Rechte prüfen, dann den vollständigen Weg in der Oberfläche mit Tastatur, Maus und Touch. Zeitmessungen unter ruhiger Last wiederholen. Produktivkonten, ein signierter Mac-Build, ein zweites Gerät und ein installiertes Modell brauchen jeweils einen eigenen Nachweis. Ein grüner Webtest belegt diese Schritte nicht.
- Die offene Frage zur Beschränkung der Lead-Ansicht auf das Web bleibt dokumentiert. Bis zur Entscheidung bleibt der Zugang in der App erhalten.

## Nachprüfung im neuen Profil

Über „Enable AI and open overview“ lässt sich die Übersicht vor der Modellwahl öffnen. Der Home-Planer kann Anfragen bis zur Einrichtung vorhalten. Die direkte Zuweisung in Agents oder Squads speichert dagegen sofort eine Aufgabe und startet einen Lauf. Ohne Modell sieht man vor dem Absenden einen Hinweis und anschließend gegebenenfalls „Failed“. Im Test blieb nach dem Neuladen genau eine Aufgabenzeile mit „Main agent“ erhalten. Nach der Einrichtung des Modells im Lauf „Retry“ wählen. So kann ein später gewähltes kostenpflichtiges Modell keine bereits fehlgeschlagenen Aufträge überraschend nachholen.

Für die semantische Prüfung wurden die vier Dateien von multilingual-e5-small in Katalogversion 761b726 auf Größe und Prüfsumme geprüft und aus einem lokalen Testserver geladen. Bei drei aktiven englischen Beispielerinnerungen mit Autorenlink verloren zwei deutsche Anfragen zunächst ihren Treffer. Ursache war der Einfluss der internen Kennung auf kurze Texte. Der lokale Vergleich lässt nun die automatisch erzeugte Autorenzeile und interne Ziel-IDs weg. Vollständiger Originaltext, Herkunft und Sichtbarkeit werden weiterhin vor der Ausgabe geprüft. „Pflanzen gießen“ und „Kräuter bewässern“ fanden „Watering“, „Bahnfahrt zum Arbeitsplatz“ fand „Transportation“. Nach dem Widerruf entfiel der zusätzliche Treffer. Der Test prüfte auch das Entfernen des Modells. Diese drei Fragen sind ein Funktionstest. Für eine Aussage zur allgemeinen Trefferquote braucht es einen größeren Prüfsatz.
## Server und Gerät

Unter **Settings → Connections → Google → Gmail in Based Mail** vor der Anmeldung **Include Google Contacts** wählen. **Enable contact sync** aktiviert den beidseitigen Abgleich getrennt. Wer ausschließlich Workspace-Werkzeuge für den Chat braucht, kann den Serverzugang weglassen. Der Gerätezugang bleibt beim Gerät, das Serverkonto muss auch bei geschlossener App funktionieren. Ein gemeinsamer Kontobildschirm erteilt keinem Agenten pauschal alle Rechte.

**Agents → Routines → New routine → Prepare mail triage** verbindet die eingehende Nachricht mit Entwurf, Aufgabe und Lauf. Bei **Suggest calendar events** prüft der Server den Based-Kalender vor der Freigabe und vor dem Anlegen. Betroffene Zeiten in anderen Kalendern zusätzlich prüfen. Es gehen weder Einladungen noch Antworten automatisch hinaus. Unter **Use Ollama on the server** gilt das explizit konfigurierte lokale Servermodell. Bei Ausfall wechselt der Lauf nicht selbstständig zu einem kostenpflichtigen Anbieter.

Ein lokales Modell kann einen einfachen Auftrag ohne Werkzeuge erledigen. Bei Ollama bricht Based auf eine unmittelbar wiederholte identische Schreibaktion hin vor der Wiederholung ab. Leere Antworten oder das Schrittlimit ohne Abschluss führen zum Fehler. Vor Retry die letzte bestätigte Aktion prüfen.

[Prüfplan und offene Betriebsnachweise](workspace-priorities.md)
