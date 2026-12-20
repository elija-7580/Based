# Arbeitsoberfläche in Based

[Technische Entscheidungen, Bedienwege und Prüfkriterien](workspace-operations.md)

Home öffnet die persönlich gewählte Seite. Über „Set as Home“ im Seitenmenü wird diese Wahl lokal gespeichert. Bei aktiver KI bleibt die Übersicht unter „Overview“ erreichbar. Ohne eigene Startseite führt Home direkt dorthin. Ohne KI bleibt die bisherige Startseite erhalten. Über „Overview“ oder Workspace → Home & pages ist „Enable AI and open overview“ erreichbar. „Open overview“ lässt eine eigene Startseite bestehen. „Set as Home“ in der Zeile „Agent overview“ ersetzt sie.

## Gemeinsame Bedienelemente

- Über Workspace → Customize sidebar lassen sich Create und Search einzeln ausblenden und in drei Größen anzeigen. Bereiche wie Connections können hinzugefügt und per Drag-and-drop sortiert werden. Settings bleibt erreichbar.
- Die Bereichsleiste unter den Schnellaktionen wechselt mit dem aktiven Tab. CRM und Pipelines gehören zur Library. Kalender, Besprechungen und Anrufe haben eine gemeinsame Navigation.
- Unter Appearance und über die drei Punkte der Übersicht werden dieselben Gerätepräferenzen verwendet. Kalender, Briefing, Arbeitsfortschritt, Projekte und Seiten lassen sich einzeln umschalten. Offene Entscheidungen erscheinen in jeder Arbeitsliste.
- Der Kalender berücksichtigt die sichtbaren Kalender. Die Tagesleiste zeigt auch vergangene Termine. Der Arbeitsvorrat unterscheidet fällige Aufgaben, laufende Aufträge und Freigaben.
- Home und Chat verwenden denselben Modellwähler. Das Modell für neue Aufträge des Hauptagenten ist getrennt vom Chatmodell einstellbar. Anbieter und Berechtigungen werden mit derselben Komponente in Chat und Einstellungen eingerichtet.

## Offene Produktentscheidung

Soll die Lead View künftig nur im Web angeboten werden? Bis zur Entscheidung bleibt sie in der App verfügbar. Lange Namen erhalten zwei Zeilen. Auch Split View bleibt unverändert verfügbar.

## Entscheidungen und Prüfkriterien

Die Arbeitsfläche gehört dem Inhalt. Auf großen Bildschirmen bleiben Arbeitsliste und Hauptagent nebeneinander. Am Handy sind Modellauswahl, Eingabe und der frei belegbare Tab auch mit eingeblendeter Tastatur erreichbar. Die neueste Nutzerrückmeldung hat Vorrang vor früheren Demo-Varianten.

| Aufgabe | Einstieg | Erwartetes Verhalten |
| --- | --- | --- |
| Arbeitsbereich erkennen oder wechseln | Workspace → Workspace settings | Name und Symbol stehen in den Einstellungen. Die Seitenleiste braucht keinen dauerhaften Markenkopf. |
| Eigene Navigation | Workspace → Customize sidebar | Größe von Create und Search, Bereichsauswahl und Namen in der eingeklappten Leiste sind Gerätepräferenzen. Ältere Sortierungen bleiben erhalten. |
| Geräte verbinden | Settings → Sync & server | Dieselbe Arbeitsfläche verwenden. Ein Geheimnis erscheint nur in dem Schritt, der es braucht. |
| Tastatur | Create → Customize | ⌘N öffnet das Menü oder die gewünschte Aktion. Am Griff lassen sich die Befehle per Maus und Touch verschieben. Die ersten neun Positionen legen die Ziffern fest. Beim Halten von ⌘ gehören die Hinweise direkt zu den erreichbaren Zielen. |
| Eingaben | Offene Seite in der Seitenansicht | / im Editor zeigt das Blockmenü am Cursor. Normale Texteingaben dürfen nicht von globalen Befehlen abgefangen werden. |
| Wiederkehrende Entscheidungen | Übersicht → … | Agenten, Aufgaben und Ereignisse filtern die Arbeitsliste. Offene Freigaben bleiben erreichbar. Keine Freigabe wird automatisch erteilt. |
| Konten | Settings → Connections | Apple und Google bündeln Dienste mit lokalen Anbietersymbolen. Ein vorhandenes Konto wird nur mit den passenden Berechtigungen verwendet. Die Auswahl der Dienste ist keine Pauschalfreigabe. |
| Eigene Sammlungen | Library → CRM oder eine beliebige Datenbank | Seiten und Properties sind die Grundlage. Die Fachansicht ist eine zusätzliche Darstellung. Star und verknüpfte Ansichten verwenden die ursprüngliche ID. Eine Pflanzenliste mit Erde, Lichtbedarf und Gießdatum braucht keine CRM-Felder. |
| Neue Datensätze | Fachansicht → New | Ein kontextbezogenes Formular hält die Liste sichtbar. Abbrechen schreibt nichts. Ein bekannter Domainname soll auf einen vorhandenen Datensatz hinweisen. |
| Große Bestände | Library → Graph | Datenbankzeilen dürfen die Beschriftung nicht verdecken. Gruppen sind reine Anzeige und lassen sich auflösen. Die Suche erreicht einzelne Seiten. |
| Suche | Search oder ⌘K | Lokale Ergebnisse erscheinen unabhängig von langsameren Quellen. Frühere Abfragen dürfen aktuelle Treffer nicht ersetzen. |

## Gestaltungsgrundlagen

- [Apple Human Interface Guidelines zu Seitenleisten](https://developer.apple.com/design/human-interface-guidelines/sidebars) empfehlen anpassbare Ziele, Gruppen und das Ein- und Ausblenden der Navigation.
- [Apple Human Interface Guidelines zu Werkzeugleisten](https://developer.apple.com/design/human-interface-guidelines/toolbars) priorisieren häufige Aktionen, sparsame Hervorhebung und einen eigenen Ort für weitere Aktionen.
- [Apple Human Interface Guidelines zur Tastatur](https://developer.apple.com/design/human-interface-guidelines/keyboards) priorisieren Standardbelegungen, Tastaturzugänglichkeit und kontextgerechte Befehle.
- [Based-Gesamtplan](https://app.notion.com/p/415618c1167e81b1953afd7a29b06532) und [Based Default](https://app.notion.com/p/413618c1167e81abab1bfee3c8c49f27) bleiben Grundlage für lokale Daten, die freiwillige KI-Aktivierung, Typografie und gemeinsame Bedienelemente.

Die Prüfung verwendet ein getrenntes Testprofil. Produktivdaten, echte Anmeldungen, Mailversand und die Kopplung fremder Geräte sind keine Testvoraussetzung. Fehlende externe Endtests werden separat ausgewiesen.

[Produktaudit mit Prüfschritten, Befunden und offenen Punkten](workspace-audit.md)
