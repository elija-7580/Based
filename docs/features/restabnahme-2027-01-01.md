# Zweite Abnahme der fünf P0- und 39 P1-Issues · 1. Januar 2027

[Funktionskatalog](README.md) · [Arbeitsliste](backlog.md) · [Erste Runde](prioritaeten-2027-01-01.md)

Alle 44 Tickets bleiben offen. Die Ergebnisse gelten für den Entwicklungsbranch, das Web und den TypeScript-Server. Die Tabellen enthalten auch wiederholte Prüfungen und Befunde aus der ersten Runde. Es gab keine Auslieferung und keine Tests an produktiven Kundendaten.

## Was vor einem Wechsel von Notion fehlt

1. **Firmen trennen.** Drei lokale Speicherplätze ersetzen noch kein Organisationsverzeichnis. Mit zwei Firmen und mehreren Rollen den Wechsel und den Entzug von Zugriff in laufenden Aufträgen prüfen. [Rollenmodell](../architecture/workspace-scope.md)
2. **Konten und Kosten prüfen.** Modellfreigaben, echte Kontingente und persönliche Verbindungen je Mitglied mit getrennten Testkonten prüfen. Keine echten Nachrichten aus Testläufen versenden.
3. **Den Teamalltag nachstellen.** Nach dem lokalen Test mit drei Datenbanken fehlt der gemeinsame Lauf auf Mac, Web und iPhone samt Wiederherstellung. [Pilot](../quality/business-pilot.md) · [UX-Prüfung](../quality/ux-review-859.md)

## P0 · Workspace, Rechte und CRM

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#727 · Kontaktvorschläge](https://github.com/elija-7580/Based/issues/727) | Transkript und Quelle sind wählbar. Firma und Folgeaufgabe werden bewusst bestätigt. Der Kalendertest prüft die zunächst leere Firmenauswahl und den Klick. | Echte Besprechungsquellen, gemeinsame Bearbeitung und Gerätewechsel prüfen. |
| [#728 · Identität beim Sync](https://github.com/elija-7580/Based/issues/728) | Im Web trennen drei lokale Speicherplätze Dateien, Verlauf, Tabs, Entwürfe und Suche. Der Browsertest prüft nach jedem Wechsel die ID gleichnamiger Seiten. | Kein Kontoverzeichnis. Weitere Tabs müssen den Speicher freigeben. Native Apps und Wechsel zwischen Firmenkonten fehlen. |
| [#729 · Rollen und Zugriffsgrenzen](https://github.com/elija-7580/Based/issues/729) | Geänderte Rollen und entzogene Freigaben greifen beim Lesen und bei laufenden Downloads. Separat geteilte Zeilen bleiben erreichbar. | Team- und Feldrechte sowie laufende Agentenaufträge vollständig abnehmen. |
| [#730 · Organisation und Agenten](https://github.com/elija-7580/Based/issues/730) | Die Modellfreigabe wird direkt vor dem Versand neu geprüft. Kostenpflichtige Streams unter einer Obergrenze benötigen eine belastbare Buchung. | Verwaltung der Organisationsregeln und Projektbudgets fehlen. |
| [#731 · Eigene Verbindungen](https://github.com/elija-7580/Based/issues/731) | Die Google-Anmeldung bleibt an die Startsession gebunden. Drive und Kalender prüfen Widerrufe. Private Besitzerverbindungen und die Werkzeugliste für Mitglieder sind eingeschränkt. | Eigene Anbieterzugänge je Mitglied und alle delegierten Ausführungen mit Testkonten prüfen. |

## P1 · Schreiben, Suchen und Chat

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#788 · Termine verlinken](https://github.com/elija-7580/Based/issues/788) | Home, Chat und Kommentare unterscheiden zwei gleichnamige Termine. Der Chat öffnet die stabile Referenz auch nach Umbenennen, Verschieben und Neuladen. Für jeden Lauf wird ein eigener lokaler Port verwendet. | Zugriffsentzug und Ausschluss rein gerätegebundener Termine gemeinsam prüfen. |
| [#789 · Globale Suche](https://github.com/elija-7580/Based/issues/789) | Die Suche bietet Filter für Seiten, Aufgaben, Mail, Chats, Dateien und Kontakte. Die Tests prüfen unter anderem Titelsuche und weitere Mailtreffer. | Verzögerte Quellen, Gastmodus und reine Seitenauswahl zusammen abnehmen. |
| [#819 · Vom Chat zurück zu Home](https://github.com/elija-7580/Based/issues/819) | Zurück führt nach dem Wechsel zu Daily Home wieder ins Gespräch. Entwurf, Anhang und Leseposition bleiben bei einer verspäteten Antwort erhalten. | Neustart und geteilte Ansicht mit allen Startzielen prüfen. Die ursprüngliche Meldeversion ist unbekannt. |
| [#820 · Dateien im Chat](https://github.com/elija-7580/Based/issues/820) | Synthetisches 33-KB-PDF, Scan ohne Textebene, beschädigte und unzulässige Dateien geprüft. Entwurf und gültiger Anhang bleiben erhalten. Nach Wiederholung erreicht genau ein Auftrag den lokalen Agenten. | Regressionstests mit PDF.js ohne echten Modellaufruf. Der ursprüngliche Dateityp ist unbekannt. |
| [#826 · Kontext im Chat](https://github.com/elija-7580/Based/issues/826) | Der Chat unterscheidet Dokumente und zwischengespeicherten Kontext. | Echte Modellaufrufe und Kostenabgleich fehlen. |
| [#836 · Aufträge im Chat](https://github.com/elija-7580/Based/issues/836) | Beantwortete Anfragen bleiben lesbar. Bei unklarer Zuordnung ist die Aktion gesperrt. | Ende-zu-Ende mit einem laufenden externen Agenten prüfen. |
| [#841 · Vergleiche im Chat](https://github.com/elija-7580/Based/issues/841) | Haupt- und Projektchat zeigen vor dem Versand eine Vorschau. Doppelte Antworten werden abgefangen. Bei Fehlern bleibt der Entwurf. Große Tabellen sind als Artefakt verfügbar. | Live-Modell, Tastatur und kleine Displays gemeinsam abnehmen. |
| [#850 · Bewegung und Diktat](https://github.com/elija-7580/Based/issues/850) | Tests prüfen stabile Zähler beim Sortieren und reduzierte Bewegung. Der Chat behält einen ungesendeten Diktatentwurf. | Drag-and-drop, Mikrofon und reale Aufzeichnungen fehlen. |
| [#859 · Visuelle Abnahme](https://github.com/elija-7580/Based/issues/859) | Die erste Runde dokumentiert neun Perspektiven, Vorher und Nachher für die Kalenderverbindung sowie einen Website-Fall. Bei 900 × 600 bleibt ein Scrollschritt nötig. | Ein echter UI-PR mit vollständigem Bildvergleich sowie Geräte und Mikrofon bleiben offen. |

## P1 · Arbeit und Verbindungen

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#737 · Erste Schritte](https://github.com/elija-7580/Based/issues/737) | Die ersten Schritte lassen sich pro lokalem Workspace abhaken. Ein Besuch allein genügt nicht. | Einstieg mit echten Einladungen auf Mac und iPhone abnehmen. |
| [#787 · Aufgabe aus Mail](https://github.com/elija-7580/Based/issues/787) | Zwei simulierte Speicherfehler prüfen die Rücknahme einer unvollständigen Aufgabenanlage aus einer Mail. | Mit echtem Postfach und Gerätewechsel prüfen. |
| [#791 · Firmen nach Phase](https://github.com/elija-7580/Based/issues/791) | Zwei Vertriebspipelines unterstützen Phasen, Archiv und Suche. Lastprobe mit 100.000 Deals und 10.000 Kontakten. | Gemeinsame Anpassung und Geräteabnahme fehlen. |
| [#822 · Persönliche Aufgaben](https://github.com/elija-7580/Based/issues/822) | Persönliche Aufgaben unterscheiden eine GitHub-Zuweisung von einer selbst übernommenen Aufgabe. | Mit mehreren echten Konten vergleichen. |
| [#823 · Kalender manuell einrichten](https://github.com/elija-7580/Based/issues/823) | Die manuelle Kalendereinrichtung unterscheidet gespeicherte Einstellungen vom gescheiterten Erstabruf. | Mit externem CalDAV-Konto prüfen. |
| [#824 · Google verbinden](https://github.com/elija-7580/Based/issues/824) | Die Google-Verbindung prüft gewählte Anmeldung und Datenabruf getrennt. | Echter OAuth-Durchlauf und Kontowechsel fehlen. |
| [#825 · Projektansichten](https://github.com/elija-7580/Based/issues/825) | Projektansichten lassen sich gruppieren und sortieren. Die Auswahl ist an den Workspace gebunden. | Geteilte Ansichten und native Geräte prüfen. |
| [#840 · Zugriffsrechte anzeigen](https://github.com/elija-7580/Based/issues/840) | Die Ansicht unterscheidet sichtbare MCP-Werkzeuge von Agentenrechten und zeigt den letzten erfolgreichen Kalenderabruf. | Rechte mit mehreren realen Konten und Geräten prüfen. |
| [#732 · Vom Deal zum Projekt](https://github.com/elija-7580/Based/issues/732) | Die erneute Projektübergabe verwendet die Verbindung zwischen Deal, Kunde und Projekt wieder. | Vorlagen und automatische Folgeabläufe fehlen. |
| [#734 · Vertriebsübersicht](https://github.com/elija-7580/Based/issues/734) | Die Auswertung trennt Währungen, Team, Verantwortliche und Monate und bietet CSV-Export. | Gespeicherte benannte Ansichten und gemeinsame Abnahme fehlen. |
| [#735 · Kontaktimport](https://github.com/elija-7580/Based/issues/735) | CSV-Import erlaubt Spaltenzuordnung, Konfliktprüfung, Aktualisierung über externe IDs und erneuten Export. | Anbieterspezifische Deal-Importe fehlen. |
| [#733 · Teampilot](https://github.com/elija-7580/Based/issues/733) | Drei lokale Clients mit eigenen SQLite-Dateien testen Besitzer, Bearbeiter und Leser über HTTP, einschließlich Offlineänderung, Neustart und Rechteentzug. | Der gemeinsame Pilot auf Mac, Web und iPhone steht aus. |

## P1 · Agenten und Wissen

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#790 · Agent im Teamchat](https://github.com/elija-7580/Based/issues/790) | Im Projektgespräch lässt sich ein Agent auswählen. Rechte werden erneut geprüft. Die Veröffentlichung erfolgt manuell. | Eigenständige Aufträge durch Mitglieder fehlen. |
| [#792 · Entscheidungen](https://github.com/elija-7580/Based/issues/792) | Die Entscheidungsansicht verwirft abgebrochene Touch-Gesten. | Auf einem physischen iPhone prüfen. |
| [#793 · Abnahmen](https://github.com/elija-7580/Based/issues/793) | Eine Änderung an der geprüften Based-Seite entwertet den bisherigen Prüfstand. | Externe Git-Versionen müssen manuell abgeglichen werden. |
| [#794 · Automatische Modellwahl](https://github.com/elija-7580/Based/issues/794) | Automatische Auswahl ist optional. Nur ungebundene Routinen dürfen mit aktuellen Nutzungsdaten das Abo wechseln. | Unter echten Kontingenten und mehreren Anbietern abnehmen. |
| [#795 · Projektabläufe](https://github.com/elija-7580/Based/issues/795) | Projektabläufe binden die Version einer Routine und prüfen sie vor dem Start. | Unterschiedliche Skill-Rechte benötigen weiterhin einen Plan. |
| [#842 · Widersprüche](https://github.com/elija-7580/Based/issues/842) | Geänderte oder entzogene Quellen verwerfen ausstehende Entscheidungen. Mehrdeutige Zuordnungen überschreiben keine Freigabe. | Projektübergreifendes Wissen und MCP prüfen. |
| [#843 · Nachfassen](https://github.com/elija-7580/Based/issues/843) | Der manuelle Versand prüft Titel und Kanäle erneut. Unvollständige Quellen verhindern den Entwurf. | Kein unbeaufsichtigter Versand. Echte Kanäle abnehmen. |
| [#844 · Modellkosten](https://github.com/elija-7580/Based/issues/844) | Der versionierte Offlinekatalog prüft Aktualisierungen und trennt Anmeldung, Anbieter und reservierte Cachekosten. | Verbindliche Preisdaten und durchgängige Anzeige bei der Modellwahl fehlen. |
| [#847 · Werkzeugwahl](https://github.com/elija-7580/Based/issues/847) | Die Ausführungsberechtigung wird erneut geprüft. Desktopaktionen benötigen ein festgelegtes Gerät. Abbruch und Browserwechsel sind getestet. | Mit mehreren verbundenen Geräten prüfen. |

## P1 · Messenger

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#831 · Beeper verbinden](https://github.com/elija-7580/Based/issues/831) | Der Besitzer kann ausgewählte lokale Beeper-Gespräche einlesen. Trennen und Abruffehler leeren den Bestand. | Kein dauerhafter Abgleich und kein Agentenzugriff. |
| [#832 · Nachrichten finden](https://github.com/elija-7580/Based/issues/832) | Schnellsuche und Eingang zeigen ausgewählte Nachrichten mit Quellenbezug. | Keine geräteübergreifende Volltextsuche. |
| [#833 · Tagesbriefing](https://github.com/elija-7580/Based/issues/833) | Home zeigt Hinweise zu ausgewählten Nachrichten samt Quelle. | Ein gemeinsames Briefing über alle Kanäle fehlt. |
| [#834 · Zuordnung](https://github.com/elija-7580/Based/issues/834) | Private Zuordnungen zu Personen, Firmen, Projekten und Aufgaben bleiben im Tab. | Keine dauerhafte CRM-Zusammenführung. |
| [#835 · Zusagen aus Nachrichten](https://github.com/elija-7580/Based/issues/835) | Die Auswertung berücksichtigt Nachrichtenrichtung und bereits erfüllte Zusagen. | Erkennung an realen Gesprächsverläufen abnehmen. |
| [#837 · Antworten vorbereiten](https://github.com/elija-7580/Based/issues/837) | Bearbeitbare Antwortentwürfe bleiben beim Ansichtswechsel erhalten und verfallen bei entfallenem Bezug. | Kein Versand und keine dauerhafte Synchronisierung. |

## P1 · Serverprotokoll

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#853 · Betriebshinweise](https://github.com/elija-7580/Based/issues/853) | Das Serverprotokoll trennt bestätigte Sperren von Fehlanmeldungen mit anschließendem Erfolg. Die Anzeige nennt Zeitraum und Anzahl. | Weitere Ereignistypen und Mehrgeräteabnahme fehlen. |
| [#854 · Benachrichtigung](https://github.com/elija-7580/Based/issues/854) | Ein geöffneter Hintergrundtab kann neue dringende Ereignisse neutral melden. Freigabe und Browserberechtigung sind nötig. Der erste Abruf bleibt still. Tests prüfen doppelte Meldungen und Widerruf. | Keine Zustellung bei geschlossener App. Echte Betriebssystemmeldungen prüfen. |
| [#855 · Wiederholte Ablehnungen](https://github.com/elija-7580/Based/issues/855) | Das Protokoll gruppiert wiederholte Werkzeugablehnungen nach Lauf und Viertelstunde mit Zeit und Anzahl. | Richtlinienblockaden und belegbare Zuordnung von Unteraufträgen fehlen. |

## Prüfungen mit Beispieldaten

- Typprüfung, Lint, Sprach- und Designprüfung sowie der Web-Build bestanden.
- Je 347 gezielte Tests bestanden mit dem bisherigen Format, dem neuen Format und Laden nach Bedarf. Pro Lauf wurden zwei Fälle übersprungen.
- 42 Chromium-Smoke-Tests und zehn Beta-Fälle bestanden.
- Der lokale Schnelllauf brach auf macOS mit 79 bestandenen und denselben 13 fehlgeschlagenen Backup- und Updatefällen wie in der ersten Runde ab. Unter Linux bestanden 52 Release- und Updatetests. Die Gesamtabnahme bleibt offen.

## Belege

[Workspacewechsel](../../apps/web/e2e/workspace-slots.spec.ts) · [Rechteentzug](../../apps/server/test/share-revocation.test.ts) · [Teamtest](../../apps/server/test/business-pilot.test.ts) · [CRM](../../apps/web/e2e/contacts-sales.spec.ts) · [Projektgespräch](../../apps/web/src/chat/ProjectChatDiscussion.test.tsx) · [Meldungen](../../apps/web/src/shell/securityAlerts.test.ts) · [Messenger](../beeper.md)

## Browser und Checkliste

Im abschließenden Lauf bestanden 148 Fälle in Chromium und WebKit ohne automatische Wiederholung. Die Terminsuche hatte im wiederverwendeten WebKit-Speicher alte Einträge gefunden. Der Test trennt nun die lokale Adresse je Lauf und verlangt weiterhin genau zwei gleichnamige Treffer. Eine kurzzeitig laufende Animation bei reduzierter Bewegung aus einem früheren Chromium-Lauf war danach nicht reproduzierbar. Drei Wiederholungen in beiden Browsern für Terminauswahl, Workspacewechsel und Bewegung ergaben 18 bestandene Prüfungen.

**Checkliste** · Geprüft wurden ausgewählte Webabläufe mit Testdaten. Behoben wurden unter anderem die fehlende Trennung beim lokalen Wechsel und die vorausgewählte Firmenverknüpfung. Offen bleiben vollständige Bildvergleiche der geänderten Ansichten, reale Geräte, Anbieterzugänge, Systemmeldungen und der Geschäftspilot.
