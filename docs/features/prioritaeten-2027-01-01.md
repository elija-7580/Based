# Based · P0 und P1 am 1. Januar 2027

[Funktionskatalog](README.md) · [Arbeitsliste](backlog.md) · [UX-Nachprüfung](../quality/ux-review-859.md) · [Pilotabnahme](../quality/business-pilot.md)

Der Entwicklungsbranch baut auf [den vier vorherigen Änderungen](umsetzung-2027-01-01.md) auf. Alle fünf P0- und 39 P1-Tickets sind unten einzeln aufgeführt. Die ergänzenden Editorfälle zählen separat. Die Angaben betreffen Web und TypeScript-Server, soweit keine andere Plattform genannt ist. Alle Prüfungen verwenden Testdaten. Die Tabelle unterscheidet Änderungen am Produkt, Testbelege und reine Abhängigkeitsklärungen. Alle Tickets bleiben bis zur jeweiligen Abnahme offen.

## Was vor einem Wechsel von Notion fehlt

1. **Getrennte Arbeitsbereiche.** Zuerst pro Organisation eine getrennte lokale Datei samt Entwürfen und Tabs. Danach die Berechtigungen von Suche, Export, Anhängen, Agenten und Konten mit mehreren Rollen gemeinsam abnehmen. [Identitätsmodell](../architecture/workspace-scope.md)
2. **Alltag und Wiederherstellung.** Den Mehrgerätepilot mit einem freigegebenen Testbestand, gleichzeitiger Bearbeitung, Offlineänderungen und Wiederherstellung durchführen. Die automatisierten Tests decken davon nur Teilfälle ab.
3. **Kommunikation.** Beeper ist eine optionale lokale Leseverbindung. Gemeinsame Chatverläufe, Zuordnung und Agentenrechte benötigen eine eigene Abnahme. [Einrichtung und Grenzen](../beeper.md)

## P0 · Workspace, Rechte und CRM

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#727 · Kontaktvorschläge](https://github.com/elija-7580/Based/issues/727) | Kalender und ausdrücklich ausgewähltes Postfach liefern Vorschläge mit Quelle, Zeitpunkt und Bestätigung. Doppelte Vorschläge werden zusammengeführt. | Transkripte, automatische Wiedervorlagen und alle Berechtigungskombinationen fehlen. |
| [#728 · Identität beim Sync](https://github.com/elija-7580/Based/issues/728) | Der Server vergibt eine stabile Workspace-ID. Der Sync merkt sich Workspace und Konto, stoppt bei abweichender oder fehlender Kennung und sendet bei Folgeanfragen die erwarteten IDs. Tests mit Neustart, Rollenwechsel und lokalen Änderungen. | Getrennte Tabs, Entwürfe und Einstellungen je Organisation, aktive Auswahl und plattformübergreifende Abnahme fehlen. Eine Datenbankkopie behält ihre Identität. |
| [#729 · Rollen und Zugriffsgrenzen](https://github.com/elija-7580/Based/issues/729) | Die Rollenmatrix beschreibt Besitzer, Admin, Mitglied, Gast, Link und App. Der Router prüft die erwarteten Kennungen. Zugriffe auf den lokalen Messenger bleiben dem Besitzer vorbehalten. Tests mit zwei Mitgliedern und einem Admin. | Team- und Feldrechte, laufende Aufträge, indirekte Anzeigen und vollständige Widerrufsprüfung fehlen. |
| [#730 · Organisation und Agenten](https://github.com/elija-7580/Based/issues/730) | Anbieter, Modelle und Monatsbudget können je Workspace begrenzt werden. Laufende Anfragen werden erneut geprüft. Ältere Clients bewahren gesetzte Limits. | Verwaltung und Durchsetzung über alle Ausführungswege fehlen. |
| [#731 · Eigene Verbindungen](https://github.com/elija-7580/Based/issues/731) | Ein Wechsel oder Widerruf entwertet bisherige MCP- und Drive-Verbindungen. Veraltete Kalenderantworten werden verworfen. Tests für laufende Anfragen und Kontowechsel bestanden. | Durchgängige Zuweisung aller Konten je Mitglied und Workspace sowie explizite Delegation fehlen. |

## P1 · Schreiben, Suchen und Chat

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#788 · Termine verlinken](https://github.com/elija-7580/Based/issues/788) | Eigene Based-Termine sind in Home, Chat und Kommentaren über @ wählbar. Verschieben, Umbenennen, Neuladen und Löschen geprüft. | Native Geräte und geteilte Kalender getrennt prüfen. |
| [#789 · Globale Suche](https://github.com/elija-7580/Based/issues/789) | Die Suche bietet Filter für Seiten, Aufgaben, Mail, Chats, Dateien und Kontakte. Die Tests prüfen unter anderem die Titelsuche und weitere Mailtreffer. 30 Browserfälle bestanden. | Abnahme mit den tatsächlich verbundenen Konten und auf nativen Geräten fehlt. |
| [#819 · Vom Chat zurück zu Home](https://github.com/elija-7580/Based/issues/819) | Zurück führt nach dem Wechsel zu Daily Home wieder ins Gespräch. Entwurf, Anhang und Leseposition bleiben bei einer verspäteten Antwort erhalten. In Chromium und WebKit geprüft. | Neuladen der eigenen Startseite nur in Chromium geprüft. Ursprüngliche Meldeversion unbekannt. Die installierte App wurde dadurch nicht aktualisiert. |
| [#820 · Dateien im Chat](https://github.com/elija-7580/Based/issues/820) | Synthetisches 33-KB-PDF, Scan ohne Textebene, beschädigte und unzulässige Dateien geprüft. Entwurf und gültiger Anhang bleiben erhalten. Nach Wiederholung erreicht genau ein Auftrag den lokalen Agenten. | Regressionstests mit PDF.js ohne echten Modellaufruf. Der ursprüngliche Dateityp ist unbekannt. |
| [#826 · Kontext im Chat](https://github.com/elija-7580/Based/issues/826) | Kompakte Anzeige enthält Messzeit, Änderungen je Nachricht und zugängliche Verweise. Unbekannte Anteile werden nicht geschätzt. | Vollständige Aufteilung nach Quellen und Geräteprüfung fehlen. |
| [#836 · Aufträge im Chat](https://github.com/elija-7580/Based/issues/836) | Laufkarten zeigen Agent, Projekt, Gerät und ungeklärte externe Aktionen. Stopp bleibt sichtbar. Veraltete Freigaben bleiben inaktiv. | Vollständige Rückfragetypen und Gerätewechsel offen. |
| [#841 · Vergleiche im Chat](https://github.com/elija-7580/Based/issues/841) | Strukturierte Antworten unterstützen Kennzahlen, Balken, sortierbare Tabellen und fünf Feldtypen. Ohne angebundenen Versand lässt sich die Antwort kopieren. | Versandanbindung, geräteübergreifender Wiederholschutz und Übergabe als Artefakt fehlen. |
| [#850 · Bewegung und Diktat](https://github.com/elija-7580/Based/issues/850) | Die Diktatprüfung deckt reduzierte Bewegung, Abbruch, verspätete Ergebnisse und erneutes Starten ab. Die Prüfung mit dem Kalender ist im UX-Bericht verlinkt. | Bewegungen für Sortieren, Ziehen, Rückgängig und Zähler sowie Aufnahmen auf echten Geräten bleiben offen. |
| [#859 · Visuelle Abnahme](https://github.com/elija-7580/Based/issues/859) | Der Review dokumentiert neun Perspektiven, Vorher und Nachher für die Kalenderverbindung sowie einen Website-Fall. Bei 900 × 600 bleibt in der Website-Demo ein Scrollschritt nötig. | Reale Geräte und Mikrofon bleiben offen. Der Website-Befund gehört zu #852. |

## P1 · Arbeit und Verbindungen

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#737 · Erste Schritte](https://github.com/elija-7580/Based/issues/737) | Die optionale Home-Checkliste bietet Personal, Freelancer/Founder und Team. Die Auswahl ist lokal änderbar und erhält bestehende Aufgaben. | BASED_FIRST_DAYS=on erforderlich. WebKit-Fälle einzeln geprüft, vollständiger gemeinsamer Lauf offen. |
| [#787 · Aufgabe aus Mail](https://github.com/elija-7580/Based/issues/787) | Fälligkeit und Priorität sind optional. Nach Neustart bleiben mehrere Ziele derselben Unterhaltung einzeln erreichbar und lösbar. Rückverweis, Wiederholung, Neustart und gleichnamige Mails in zwei Testkonten mit deaktivierter KI geprüft. | Reale Postfächer und native Geräte offen. |
| [#791 · Firmen nach Phase](https://github.com/elija-7580/Based/issues/791) | Firmen lassen sich nach Pipeline gruppieren. Phasenwechsel, archivierte und nicht zugeordnete Firmen sowie Rückkehr zur vorherigen Zeile geprüft. | Native Abnahme und vollständige Berechtigungsmatrix offen. |
| [#822 · Persönliche Aufgaben](https://github.com/elija-7580/Based/issues/822) | Manuelle Übernahmen bleiben gespeichert. 100 simulierte GitHub-Issues ergaben drei persönliche Aufgaben. Briefing, Neuzuweisung und Wiederöffnung getestet. | Live-GitHub und WebKit-Neustart offen. |
| [#823 · Kalender manuell einrichten](https://github.com/elija-7580/Based/issues/823) | CalDAV-Verbindung bis zum ersten Termin in Kalender und Home geprüft, hell und dunkel in beiden Browsern. | Echte Anbieter und native Geräte offen. |
| [#824 · Google verbinden](https://github.com/elija-7580/Based/issues/824) | Die Rückkehr nach der Anmeldung wird gegen das gewählte Postfach geprüft. | Echte OAuth-Konten und weitere Dienste offen. |
| [#825 · Projektansichten](https://github.com/elija-7580/Based/issues/825) | Projektstatus, Rücknahme, gespeicherte Ansichten und Konfliktschutz geprüft. | WebKit-Neustart und native Abnahme offen. |
| [#840 · Zugriffsrechte anzeigen](https://github.com/elija-7580/Based/issues/840) | Die Kalenderverbindung unterscheidet bearbeitbare und lesbare Kalender. Ungeprüfter Agentenzugriff wird ausgewiesen. | Alle Anbieter und tatsächliche Agentenrechte je Konto prüfen. |
| [#732 · Vom Deal zum Projekt](https://github.com/elija-7580/Based/issues/732) | Aus offenen Deals lassen sich verknüpfte Aufgaben anlegen. | Vollständige Übergabe an ein Projekt und Automatisierung fehlen. |
| [#734 · Vertriebsübersicht](https://github.com/elija-7580/Based/issues/734) | Abschlussquote, überfällige Schritte und verknüpfte Deals sind verfügbar. | Währungen, Teamfilter und gespeicherte Ansichten fehlen. |
| [#735 · Kontaktimport](https://github.com/elija-7580/Based/issues/735) | Vorschau für CSV und VCF. Geprüft mit 10.000 Kontakten, 100 Firmen, 100 Deals und Rücknahme. | Externe IDs, Feldzuordnung und Migration samt Rückexport pro Anbieter fehlen. |
| [#733 · Teampilot](https://github.com/elija-7580/Based/issues/733) | Die Pilotanleitung definiert Szenarien und Belege. Einzelne Wiederherstellungs- und Sync-Fälle liefen mit Testdaten. | Kein realer Mehrgerätepilot. Keine Freigabe für betriebliche Nutzung. |

## P1 · Agenten und Wissen

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#790 · Agent im Teamchat](https://github.com/elija-7580/Based/issues/790) | Abhängigkeit geklärt. Der Projektchat zeigt Aufträge, ein gemeinsamer Nachrichtenverlauf mit Mitgliedsrechten fehlt. | Offen. Zuerst #641 und den Zugriff je Nachricht klären. Keine automatische Übertragung privater Chats. |
| [#792 · Entscheidungen](https://github.com/elija-7580/Based/issues/792) | Kartenwechsel schützt vor gehaltener Berührung. Reihenfolge und Listenposition bleiben erhalten. Webprüfung mit 16 Entscheidungen sowie Swift-Prüfung bestanden. | Gehaltene Geste auf einem physischen iPhone offen. |
| [#793 · Abnahmen](https://github.com/elija-7580/Based/issues/793) | Frühere Belege bleiben je Kriterium erhalten. Änderungen an Anweisungen entwerten bisherige Belege. | Externe Versionsprüfung und Projektchat fehlen. |
| [#794 · Automatische Modellwahl](https://github.com/elija-7580/Based/issues/794) | Modellbezogene Claude-Wochenlimits und weitere Verbrauchsfenster werden berücksichtigt. Eine feste Wahl bleibt bestehen. | Wechsel zu einem ausdrücklich zugelassenen anderen Anbieter fehlt. |
| [#795 · Projektabläufe](https://github.com/elija-7580/Based/issues/795) | Die Vorschau prüft Abhängigkeiten, Zyklen und Rollen. Abbruch und Tastaturbedienung verbessert. | Bindung einer Routine an eine feste Version fehlt. |
| [#842 · Widersprüche](https://github.com/elija-7580/Based/issues/842) | Geänderte und entzogene Belege entwerten frühere Freigaben. Weiterleitungen und mehrdeutige Zuordnungen überschreiben Entscheidungen nicht automatisch. | Projektübergreifendes Wissen, MCP und visuelle Prüfung offen. |
| [#843 · Nachfassen](https://github.com/elija-7580/Based/issues/843) | Bestätigter manueller Versand startet die Wartefrist der bestehenden Aufgabe neu. Doppelte Bestätigung und verspätete Antwort geprüft. | Kontakte, Deals und Entwurfseditor noch nicht vollständig verbunden. Kein automatischer Versand. |
| [#844 · Modellkosten](https://github.com/elija-7580/Based/issues/844) | Anbieterabhängige Kosten und Cache-Verbrauch werden mit geprüften Verbrauchswerten geschätzt. | Ein versionierter Katalog mit Quellen, Stand und Fähigkeiten fehlt. |
| [#847 · Werkzeugwahl](https://github.com/elija-7580/Based/issues/847) | Lokale Werkzeuge prüfen Gerät, Konto, Projekt und Ausführungsversuch erneut. Reihenfolge als Modellanweisung hinterlegt. | Vollständige automatische Wahl und reale Gerätewechsel fehlen. |

## P1 · Messenger

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#831 · Beeper verbinden](https://github.com/elija-7580/Based/issues/831) | Optionale, lokale Leseverbindung für den Besitzer. Konto, Chat und ältere Nachrichten sind auswählbar. Standardmäßig aus. Testdaten bei 375 und 1280 Pixeln geprüft. | Echtes Konto und dauerhafte Synchronisierung fehlen. |
| [#832 · Nachrichten finden](https://github.com/elija-7580/Based/issues/832) | Beeper ist über den Eingang erreichbar und hat eine eigene Suche im geladenen Inhalt. | Gemeinsame Mailansicht und globale Suche fehlen. |
| [#833 · Tagesbriefing](https://github.com/elija-7580/Based/issues/833) | Die Leseverbindung unterscheidet ein- und ausgehende Nachrichten. | Offen. Keine Übernahme ins Briefing. |
| [#834 · Zuordnung](https://github.com/elija-7580/Based/issues/834) | Der Leseweg hält Konto und Gespräch auseinander. | Offen. Keine dauerhafte Zuordnung zu Personen, Firmen oder Projekten. |
| [#835 · Zusagen aus Nachrichten](https://github.com/elija-7580/Based/issues/835) | Einfache Erkennung im geladenen Gespräch mit Testdaten geprüft. | Dauerhafte Aufgaben und zuverlässige Auflösung nach Antworten fehlen. |
| [#837 · Antworten vorbereiten](https://github.com/elija-7580/Based/issues/837) | Ein lokaler Entwurf ist im Beeper-Fenster möglich. Kein Versand und keine Lesebestätigung. | Offen. Der Main Agent hat keinen Zugriff. Entwürfe sind temporär. |

## P1 · Serverprotokoll

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#853 · Betriebshinweise](https://github.com/elija-7580/Based/issues/853) | Das Serverprotokoll gruppiert bestätigte Fehlanmeldungen mit anschließendem Erfolg je Viertelstunde. Die geschützte Ansicht zeigt nur bestätigte Gruppen und meldet unvollständige Daten. | Keine Ableitung einer Kontosperre aus Fehlversuchen. Weitere Ereignisse und echte Mehrgeräteprüfung fehlen. |
| [#854 · Benachrichtigung](https://github.com/elija-7580/Based/issues/854) | Die geöffnete Protokollansicht prüft alle 45 Sekunden und bei Wiederverbindung. Die Zustellentscheidung je Gerät ist mit Testdaten abgesichert. | Keine Betriebssystemmeldung oder dauerhafte Zustellreservierung. Nur die geöffnete Ansicht aktualisiert sich. |
| [#855 · Wiederholte Ablehnungen](https://github.com/elija-7580/Based/issues/855) | Bekannte abgelehnte Werkzeuge werden je Lauf und Viertelstunde zusammengefasst. Die Protokollansicht meldet die Anzahl der Gruppen. | Unteraufträge werden ohne belegte Zuordnung nicht verbunden. Detailansicht und weitere Werkzeuge fehlen. |

## Ergänzende Editorprüfungen

| Issue | Änderung oder Befund | Offene Abnahme |
| --- | --- | --- |
| [#665 · Gasteditor](https://github.com/elija-7580/Based/issues/665) | Auf macOS ließ Home den Cursor am Zeilenende. Die Tests setzen und prüfen den Cursor vor dem Tippen. 40 Browserfälle in Chromium und WebKit bestanden. | Testkorrektur. Reale Gastgeräte und Offline-Fälle bleiben separat. |
| [#781 · Gemeinsamer Text](https://github.com/elija-7580/Based/issues/781) | Der Regressionstest erhält auch absichtlich wiederholte Ausrufezeichen. Zwei alte Stände verlieren beim Schreiben die Zeichenidentität. 26 aktuelle Editorfälle und 18 Unterbrechungsläufe in zwei Datenformaten bestanden. | Die ursprünglichen CI-Abläufe lassen sich ohne deren Traces nicht exakt zuordnen. |

## Gemeinsame Prüfung

- Typprüfung aller Pakete, ESLint, Sprachprüfung, Designprüfung und Web-Produktionsbuild bestanden. Nach der letzten Korrektur der Mailverweise die betroffenen Dateien und Typen erneut geprüft.
- Je Datenformat bestanden 384 gezielte Tests in Server, Web, Brain, Editor und Sync. Der optionale CRM-Lasttest war dabei ausgeschaltet und bestand separat mit 10.000 Kontakten. Mit Laden nach Bedarf bestanden weitere 358 gezielte Tests. Der Serverlauf wurde nach der Korrektur vollständig in beiden Formaten wiederholt. Zuvor konnte die Reihenfolge der Datenbankzeilen einen Mailverweis nach einem Neustart verdecken.
- Alle 142 Browserfälle in Chromium und WebKit unter macOS bestanden im gemeinsamen Nachlauf ohne Wiederholung. Zusätzlich bestanden 42 Chromium-Kernabläufe und 10 Beta-Fälle, darunter Notion-Import, Export, erneuter Import und Wiederherstellung der Sicherung. Die Tastaturnavigation zu Links verwendet auf WebKit am Mac Option+Tab. Die Kommentarprüfung verwendet pro Fall eigene Aufgaben und Seiten, da sich persistente Profile überlagern konnten.
- Der lokale Schnelllauf stoppt in den Skripttests unter macOS. Dieselben 13 Fälle scheiterten schon auf dem Ausgangsstand. In einem isolierten Linux-Container mit Node 22 bestanden alle 52 Release- und Update-Tests. Die einzelnen Nachläufe ersetzen keine vollständige CI auf main.
- Keine produktiven Konten, keine Änderung an laufenden Installationen. Keine Freigabe für einen vollständigen Umstieg oder Teamrollout.

## Reproduzierbare Belege

[Sync mit Offline-Änderungen](../../packages/sync/test/recovery.test.ts) · [Rollen](../../apps/server/test/members.test.ts) · [Serverprotokoll](../../apps/server/test/audit.test.ts) · [Kontowechsel](../../apps/server/test/shared-revocation.test.ts) · [Agentenbudget](../../packages/brain/test/project-budget.test.ts) · [Mailverweise](../../apps/server/test/mail-tasks.test.ts)

[Chat und Home](../../apps/web/e2e/chat-continuity.spec.ts) · [Dokumente](../../apps/web/src/components/PictureDraftDocuments.test.tsx) · [Suche](../../apps/web/e2e/find.spec.ts) · [Termine](../../apps/web/e2e/compose-mention.spec.ts) · [Kalender](../../apps/web/e2e/calendar-manual.spec.ts) · [Vertrieb](../../apps/web/e2e/contacts-sales.spec.ts) · [Projektansichten](../../apps/web/e2e/project-views.spec.ts) · [Entscheidungen](../../apps/web/e2e/decision-review.spec.ts)
