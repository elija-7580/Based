<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Einstieg und Orientierung

Aufgabe des Reviews ist der Weg vom ersten Start zur richtigen Seite, zum richtigen Projekt oder Ordner und zurück.
Basis ist `eeed9b73`. Maßgeblich sind die erreichbaren Ziele in `apps/web/src/App.tsx`, `shell/router.ts`,
`shell/sidebarNav.ts` und `shell/settings.ts`. Die Bestandsaufnahme trennt auswählbare Ansichten von Optionen, die nur je
nach Build, Gerät, Server, KI-Schalter und Rechten auftauchen. Sie ist kein Beleg dafür, dass jeder Zweig durchlaufen wurde.

## Inventar vor der Änderung

| Ansicht und Einstieg | Aufgabe und erreichbare Schritte | Leer oder eingeschränkt | Mit Inhalt |
|---|---|---|---|
| WorkspaceStart | Zwischen lokalem Beginn und bestehendem Arbeitsbereich wählen. Beitritt über Adresse, Kopplung, Konto, Firmenanmeldung, Einladung, Reset, Wiederherstellung und zweiten Faktor. Zurück, Abbruch, Bestätigung und Sicherung der Wiederherstellungscodes. | Ohne Eingabe ist die Anmeldung gesperrt. | Bei Kopplung Code bestätigen oder abbrechen, bei bereits vorhandenem Profil weiter zum Inhalt. |
| Welcome, Tour und Einrichtung | Willkommen, Daten, Meeting notes, Models, Team, Context, Apps, Beta, Start. Zurück, Weiter, Überspringen, erneut über Hilfe öffnen. Einrichtung in Zeilen mit Anmelde-, Auswahl- und Importfeldern. | Leerer Start, Import oder Startvorlage wählen. | Vorhandene Verbindungen zeigen ihren Stand. Die erneut geöffnete Tour legt nichts an. |
| Geteilter Arbeitsbereich | Warten auf Freigabe, geteilte Seite öffnen, nach Ablauf zurück zum eigenen Bereich. Konto, Passwort, zweiter Faktor und Abmelden nur für Mitglieder. | GuestWaiting, GuestEmpty, GuestRevoked, MissingPage. | Nur geteilte Seiten und erlaubte Aktionen, ggf. eigener Papierkorb. |
| Workspace-Menü | Am Namen Home & pages, Customize sidebar, Workspace settings oder Settings öffnen. | Name bleibt als zugängliche Beschriftung erhalten. | Rückkehr aus den Einstellungen zum Auslöser. |
| Sidebar, Symbolleiste und ausgeblendete Leiste | Suche, Ein-/Ausblenden, Create, Home, Inbox, Chat, Projects, Tasks, Calendar, Mail, Library, Agents, More, Sync, Trash und Settings. Rechtsklick zum Verschieben, Anheften, Lösen und Ausblenden, Rand zum Anpassen. | KI-Ziele und gesperrte Bereiche fehlen je nach Build und Einstellung. | Eigene Reihenfolge, untere Ziele, Zähler, laufende Aufnahme und Importstatus. |
| Seitenbaum und Apps | Favorites, Recent, Apps, optional Private und Teamspaces öffnen oder einklappen. Zeilenmenü für Favorit, Startseite, Namen, Unterseite, Duplikat, Vorlage, Tab, Split, Fenster, Link, Verschieben, Export und Papierkorb. Mehrfachauswahl, Zielwahl, Teamspace anlegen, bearbeiten oder Löschen bestätigen. | Leere Gruppen werden je nach Einstellung ausgelassen. | Lange Namen, Unterseiten, Datenbanken, App-Menü und angeheftete Seiten. |
| Bereichsspalte und Pfad | Von einem Bereich zum Detail und zur Liste. Home und Today, Projekte, Aufgaben und Anfragen, Kalender, Meetings und Voice notes, Postfächer, Chatverlauf, Agents einschließlich More, Library mit People, Drive, Apps, Templates und Graph. | Ohne Spalte bleiben Bereichswechsel über Menü oder Umschalter erreichbar. | Aktiven Ort und Unterauswahl erkennen. Direkte Pins und Pfad öffnen dieselben Ziele. |
| Home ohne KI und eigene Startseite | Seite wählen, neue Seite anlegen, suchen, Startseite ändern oder entfernen. | HomePlain oder vorläufiges Laden. | Eigene Seite per Home, neuem Tab und beim Start. Today bleibt gesondert erreichbar, wenn KI aktiv ist. |
| Daily Home | Entscheidungen beantworten, aktive Projekte öffnen, an Seiten weiterschreiben, Aufgaben ohne Termin und Agenda ansehen. | Schnellstart, fehlende Quelle, kein Modell, Ladehinweis oder erneuter Versuch. | Vorschau für Aufgaben und Termine, alle Einträge, abgeschlossene Arbeit, Fragen und Antworten, Auftrag und Chat. |
| Klassisches Home | Overview oder Timeline, Projektbaum, Arbeitsliste All, Agents, Tasks und Events, Tageswahl, Mehrfachauswahl, Vorschau, Verlauf und Rückgängig. | Open inbox, Connect apps oder Tagesfilter zurücksetzen. | Schritte, Projektseite, Lauf, Auftrag, Nachfragen und Freigaben öffnen. |
| Home-Menü, Anpassung und Telefon | New idea, Kurzbericht als PDF oder EPUB, Completed work, klassische oder tägliche Ansicht, verborgene Fragen, Customize this page, Choose Home page. Reihenfolge, Sichtbarkeit, Kalender, letztes Meeting, Briefing, Standard wiederherstellen und Done. | Nicht verfügbare Profiloptionen sind gesperrt. | Telefon mit Home, Agenda, Suche, Ask Based und Schnellaktionen. |
| Tabs und Verlauf | Öffnen, wechseln, umsortieren, schließen. Vor und zurück im jeweiligen Tab, Tastenkürzel, Browserhistorie, Deep Link, Neuladen. | Ein Tab hat keine Leiste. | Titel und Symbole unterscheiden die Ziele. Das aktive Ziel soll auch bei vielen Tabs sichtbar bleiben. |
| Geteilte Ansicht | Split view, zweiter Tab, Ziehen an den Rand, aktives Fenster wechseln, Teiler und Zurücksetzen, Split schließen. | Keine Paarung mit identischem Ziel. | Eigene Verläufe und Entwurfsrückfragen vor dem Ersetzen. |
| Chat und Rückkehr | Seitenpanel, Vollansicht, Verlauf, Projektchat, Main agent, More, Verweise auf Objekte und Rückkehr zum Ausgangspunkt. | Ohne vorausgehende Ansicht gilt die Startseite. | Wechsel zwischen Gesprächen, Zurück, Open as side panel und Entwürfe. |
| Quick Find und Suche in der Seite | Zuletzt Geöffnetes, Bereiche, Titel, Inhalte, Objekte, Befehle und Einstellungen finden. Filter, Zeit, Sortierung, Trefferwahl, neue Suche, schließen. Innerhalb der Seite vorigen oder nächsten Treffer wählen. | Ohne Ergebnis Eingabe ändern oder zurücksetzen. Als Gast nur freigegebene Seiten. | Richtige Objektart und Kennung öffnen, auch bei gleichem Titel. |
| Create, Objektmenü und Objektwahl | Seite, Datenbank, App, Chat, Idee, Meeting, Datei, Aufgabe, Projekt, Import oder Vorlage wählen. Customize für Reihenfolge und Tasten. Objekt suchen, öffnen, Link kopieren, verbinden oder lösen. | Rechte und Kanal bestimmen verfügbare Befehle. | Zielbezogene Menüs, neue Tabs und geteilte Ansicht. |
| Settings → Overview und Suche | Zustand prüfen, Theme oder Modelle ändern, zu einer Zeile springen, zurück zum vorherigen Bereich. | Nur tatsächlich angebotene Einstellungsseiten. | Treffer und Unterseiten bleiben ein Halt im Verlauf. |
| Settings → Workspace | General mit Import/Export, Sync & server mit Activity log, This device und Advanced, Connections, People, Teamspaces und Security. Je nach Zugang Kopplung, Serverwechsel, Einladungen, Mitgliedschaft, Konto und Anmeldeschutz. | Lokale Daten, Speicher und Kopplungsangebot. | Geräte, Zugriff, Abgleich, Sicherungen und gesonderte Rückfragen. |
| Settings → AI | Models mit Privacy, Agents, Skills & memories und Based MCP. Modellauswahl, Anbieter, Rechte, Kosten, Regeln und Zugangsdaten verwalten. | Keine Kontoanforderung beim Ansehen. | Verbundene Modelle und Dienste, Bestätigung vor Entfernung. |
| Settings → App | Appearance, Sidebar, Home & pages mit Wochenbeginn, Notifications, Mac permissions, Meeting notes, About mit Updates, Billing und Diagnostics. Design-Kit über Diagnostics. | Plattformabhängige Einträge entfallen. | Persönliche Dichte, Schrift, Startseite und Navigation. |
| Connections und geführte Einrichtung | Mail, Kalender und optional Modelle schrittweise einrichten. Suche und Kategorie, Konten und Integrationen, Marketplace, Google- und Kalendermenüs, eigenes Angebot, Connect, Details, Manage, Bearbeiten, Wiederverbinden, Abbruch und Entfernen bestätigen. | Angebot, Ladezustand, Fehler und neuer Versuch. | Verbunden, pausiert, Anmeldung erforderlich und Kontodetails. |
| Hilfe und Rückmeldungen | Show the tour, Keyboard shortcuts, Tastenhinweise, Report a problem, Diagnose, Absturzbericht, Speichern, Export und optionaler Versand. | Ohne Notiz kein Versand. | Übermittlungsstatus oder lokal gespeicherter Bericht. Kein echter Versand für diesen Review. |
| Systemmeldungen und Wiederherstellung | Sync-Details, Offlinehinweis, Server lehnt Gerät ab, Speicher voll, schreibgeschützt, Sitzung im Speicher, Arbeitsbereich fehlt, serverseitig gelöschte Inhalte, Lade- oder Startfehler, Aktualisierung, Hinweis mit Undo. | Wiederholen, neu laden, verbinden, importieren oder exportieren je nach Zustand. | Ungesicherte Arbeit vor Verlassen schützen. Auswahl vor Behalten oder Löschen prüfen. |

Der Vergleich [Sidebar mit identischen Beispieldaten](ui-01-sidebar.html) dient der Diskussion. Anzahl, Gruppierung,
Reihenfolge der Bereiche und Spalten bleiben offen. Gespeicherte Positionen und persönliche Startseiten bleiben erhalten.

## Befunde mit Nachtest

Die folgenden Vorherwerte stammen aus montierten React-Komponenten mit erfundenen Daten in jsdom bzw. aus dem
vorherigen Kontrollfluss in App. Die Nachtests benutzen die Produktkomponenten, den Router und das Objektverzeichnis.
Worker und Konten sind simuliert. Die Angaben bezeichnen DOM-Zustände und ausgelöste Aktionen. Ein angeforderter
Scrollvorgang belegt noch keine sichtbare Position in Chromium oder WebKit.

| Ansicht | Problem vorher und Folge | Änderung und Ergebnis danach | Konkreter Nachtest |
|---|---|---|---|
| Home ohne KI, schreibgeschützt | Die leere Ansicht war auf Offline und Fehler begrenzt. Ohne bestehende Seite konnte bei Schreibschutz der Ladehinweis stehen bleiben. Separater Sync-Status konnte sogar die automatische Erstellung freigeben. | App prüft Schreibschutz vor der automatischen Erstellung. Das leere Home erklärt den Zustand und bietet Search an. Die lokale Wahl einer vorhandenen Seite bleibt möglich. | In `HomePlain.test.tsx` erst während der Erstsynchronisierung warten, dann bei `readonly` mit und ohne separatem `synced` prüfen. Ohne Seite suchen, mit Seite die Verfügbarkeit von Choose a page prüfen. |
| Home ohne KI, leer | Choose a page war auch bei ausschließlich gelöschten Seiten und Datenzeilen primär. Die Auswahl lief ins Leere. Der Hinweis setzte eine Maus voraus. | Ohne wählbares Ziel führt New page direkt weiter, sofern Schreiben möglich ist. Bei vorhandenen Seiten verweist der Hinweis auf Settings → Home & pages. | In `HomePlain.test.tsx` offline mit gelöschter Seite und Zeile starten, einmal New page drücken. `homeChoice.test.ts` prüft eigene Wahl, automatische Belegung und Entfernen. |
| Tabs und Split | „Agents / Agents / Notifications“ benannte drei verschiedene Ziele. Im geteilten Fenster war Projects kaum zu finden. | Sichtbarer Titel und zugänglicher Name lauten „Projects / Agents / Inbox“. Projects trägt das Ordnersymbol. | In `TabBar.test.tsx` über `#team-projects` einsteigen, Agents und Inbox öffnen, ersten Tab rechts andocken. Namen und aktive Seite abgleichen. |
| Tabs per Tastatur | Beim Weiterschalten erhielt der alte Tab den Fokus. Mit vielen Tabs fehlte die Anforderung zum Sichtbarmachen des neuen Ziels. | Fokus folgt erst dem tatsächlich aktivierten Tab. Der Tab fordert den nächsten sichtbaren Ausschnitt an. Der Editor bleibt fokussiert, wenn dort geschrieben wird. | Mit Pfeilen in beide Richtungen über das Ende wechseln, Entwurfsrückfrage ablehnen. Mit 50 Tabs vom letzten zum ersten wechseln und den Fokus im Textfeld prüfen. |
| Quick Find, Textstelle | Direktes Öffnen traf den Block, Menü, Rechtsklick und Copy link verloren ihn. Man musste die Seite erneut durchsuchen. | Alle Wege verwenden dieselbe Blockkennung. Auch Sonderzeichen in Seite und Block bleiben erhalten. | In `QuickFindActions.test.tsx` „panes“ suchen, mit Pfeil rechts die Aktionen öffnen, neuen Tab wählen. Gesondert die Kennung für Rechtsklick und die kopierte Adresse prüfen. |
| Quick Find, laufende Suche | Beim Tippen blieb die vorherige Liste kurz stehen. Ein Klick oder Pfeil rechts konnte das alte Ziel öffnen. | Frühere Ergebnisse sind vorübergehend als deaktiviert markiert und bieten keine Aktionen an. Ein wartendes Öffnen daneben verwendet das neue Ergebnis. | „panes“ durch „tulips“ ersetzen, vor der Antwort klicken, Pfeil rechts und Alt+Enter drücken. Anschließend die Antwort liefern. Nur der neue Block wird einmal daneben geöffnet. Den Versuch mit einem Ordner wiederholen. |
| Quick Find, leer oder fehlgeschlagen | Ohne Filter fehlte nach null Treffern eine Möglichkeit, die Suche mit einem Klick zurückzusetzen. Bei einem Fehler darf ein wartendes Enter nicht beim nächsten Versuch feuern. | Clear search leert die Eingabe, der Fokus kehrt zurück. Die vorhandene Fehlerbehandlung bewahrt die Eingabe und verwirft Enter. | Nach 200 Zeichen ohne Treffer Clear search wählen. Gesondert die Antwort scheitern lassen, Retry drücken und prüfen, dass erst ein weiteres Enter öffnet. |
| Suche und Erwähnungen in Drive | Zwei Ordner „Greenhouse“ waren gleich beschriftet. Ein weiterer im Papierkorb und seine Datei erschienen ebenfalls. Die Suche bot fünf statt drei Objektziele an. | Der Pfad unterscheidet North und South. Einträge im Papierkorb einschließlich der Nachfahren fehlen. Dateiliste und Ordner teilen weiter einen Schnappschuss. | Gleiche Titel für Seite, Projekt und zwei Ordner anlegen. Alle vier Treffer einzeln öffnen und Typ, Kennung sowie Block prüfen. Zusätzlich den dritten Ordner samt Datei über einen gelöschten Vorfahren ausschließen. |
| Verweise, Chat und Rückkehr | Verwechslungsgefahr bei gleicher Beschriftung. Die Zuordnung über die vorhandenen Verweise funktionierte im Vorher-Test. | Unverändert. Neue Tests sichern die Sprungziele, den Verlauf und die gewählte Startseite ab. | In `TabBar.test.tsx` vier echte MentionText-Links über ihre Hashes auswerten, Haupt- und Projektchat öffnen, den Chat verlassen, zurück und vorwärts navigieren. Ein neuer Tab führt zur eigenen Home-Seite. |

## Weitere Wege aus dem Inventar

Für die folgenden Ansichten bleiben Aufbau und Verhalten im Gebiet Orientierung unverändert. „Bestand“ bedeutet
eine zugeordnete Prüfung bestehender Funktionalität. Referenzierte Tests decken Teilwege ab, keine vollständigen
Geräte- oder Kontoabläufe. Der letzte Schritt beschreibt jeweils die manuelle Abnahme, soweit noch offen.

| Ansicht | Risiko und Folge | Vorher, nachher und Nachtest |
|---|---|---|
| WorkspaceStart | Abgebrochene Kopplung könnte zu doppeltem Beitritt führen. | Bestand, `WorkspaceStart.test.tsx`. Testticket vor Anfrage prüfen, nicht erneut koppeln, wenn nur das Speichern scheitert. |
| Welcome, Tour und Einrichtung | Wiederholung könnte den bisherigen Einstieg überschreiben. | Bestand, `welcomeTourSteps.test.ts` und `setup/setup.test.tsx`. Schritte vor und zurück durchlaufen, überspringen, über Hilfe neu öffnen und bestehende Auswahl prüfen. |
| Freigabe und Konto | Ein alter Gastlink könnte die falsche Seite zeigen. | Bestand, `GuestWaiting.test.ts`, `guestScope.test.ts` und `shellReview.test.tsx`. Zwei Testfreigaben getrennt öffnen, Freigabe aufheben und zum eigenen Bereich zurückkehren. |
| Workspace-Menü | Nach Schließen könnte der Tastaturfokus fehlen. | Bestand, Menüpfade im Code gelesen. Menü mit Tastatur öffnen, Escape und anschließend Settings → Sidebar prüfen. Fokus nach Rückkehr manuell offen. |
| Sidebar, ausgeblendete Leiste und Baum | Doppelte aktive Bereiche, verschwundene Pins oder unabsichtliche Umsortierung würden die Orientierung stören. | Bestand, `Sidebar.test.tsx`, `sidebarNav.test.ts` und `settingsActions.test.tsx`. Mit Pins, ausgeblendeten Einträgen und eingeklappter Leiste Chat und Projects aufrufen, danach gespeicherte Anordnung vergleichen. |
| Bereichsspalte und Pfad | Ein schmales Fenster könnte Unterziele abschneiden. | Bestand, `areaSidebar.test.tsx`, `arrowNav.test.ts`. Durch Library → Drive → North gehen, Fenster verkleinern, Ordner über den Umschalter wählen. Sichtprüfung offen. |
| Geteilte Ansicht | Nach dem Schließen könnte der andere Verlauf verloren gehen. | Bestand der Route, neue Tabprüfung. In `split.test.ts` und `docking.test.tsx` andocken, aktive Hälfte wechseln, schließen und je Tab zurückgehen. |
| Daily Home, klassisches Home und Anpassung | Eine verspätete Antwort könnte die Auswahl verdrängen. Beim Zurücksetzen könnten Pins verloren gehen. | Bestand des Einstiegs, `homeReview.test.tsx`, `DailyLayout.test.tsx`, `settingsActions.test.tsx`. Anpassen, verbergen, zurücksetzen und rückgängig machen. Auf dem Telefon den Weg zur Agenda gesondert prüfen. |
| Create, Objektmenü, Seitenwahl und Suche in der Seite | Bei gleichnamigen Zielen könnte die falsche Zeile geöffnet werden. | Menüreferenzen wie oben korrigiert, übriger Bestand in `NewPalette.test.ts` und `objectDirectory.test.ts`. Aus Create abbrechen, im Objektmenü öffnen und auf der Seite den nächsten Treffer anspringen. |
| Settings → Overview und Suche | Verborgene Seiten oder ein falscher Rücksprung würden in die Irre führen. | Bestand, `Settings.test.tsx`, `settings.test.ts`, `reveal.test.ts`. Über die Suche zu einer konkreten Zeile, anschließend zurück zum Ausgangsbereich. |
| Settings → Workspace | Gerätewechsel mit ungesicherten Daten könnte Arbeit verwerfen. | Bestand, `syncSection.test.tsx`, `serverReview.test.tsx`, `sessionChange.test.tsx`. Nur mit Testdaten Änderung beginnen und abbrechen. Keine echten Server oder Konten geändert. |
| Settings → AI und App | Nicht verfügbare Funktionen könnten als auswählbar erscheinen. | Bestand, `settings.test.ts` und `settingsActions.test.tsx`. Modellkonfiguration ohne Anmeldung öffnen, zur Darstellung wechseln, Sidebar zurücksetzen, Undo und eigene Home-Seite prüfen. |
| Connections und geführte Einrichtung | Bei abgelaufener Anmeldung fehlt möglicherweise die Rückkehr zur Anmeldung. | Offen, `connections/shared.test.ts:137` meldet im simulierten Ablauf weiterhin „connecting“ anstelle von „failed“. Die Tests in `secondReview.test.tsx` prüfen unter anderem Abbruch und Kontowechsel. |
| Hilfe und Rückmeldungen | Falsche Tastaturhinweise oder ein unbeabsichtigter Versand wären störend. | Bestand. `keyboardLayout.test.ts` prüft deutsche Kürzel. Hilfe öffnen, Tour verlassen, Bericht ohne Versand schließen. Kein echter Versand geprüft. |
| Systemmeldungen | Fehlende Hinweise bei Speicherproblemen könnten ungesicherte Arbeit verbergen. | Bestand, `StorageAlert.test.tsx`, `storageLoss.test.ts` und `syncProblem.test.ts`. Im Testprofil Speicherfehler simulieren, Hinweis lesen und Wiederherstellung abbrechen. Schreibgeschütztes Home siehe oben. |

## Prüfgrenzen

- Der abschließende Lauf mit den acht folgenden Dateien bestand mit **53 von 53 Tests**. Davon sind 15 neu.
  Vor den Korrekturen scheiterten drei der ersten vier Tabtests, die ersten vier Suchtests und alle drei
  Komponententests des leeren Home. Der zusätzliche Ordnertest reproduzierte fünf statt drei Objektziele.
  ESLint für die berührten Dateien sowie Design- und Sprachprüfung bestanden.

  ```sh
  NODE_OPTIONS=--no-experimental-webstorage pnpm --filter @based/web exec vitest run --maxWorkers=1 \
    src/screens/HomePlain.test.tsx src/components/QuickFindActions.test.tsx src/components/TabBar.test.tsx \
    src/shell/homeChoice.test.ts src/components/QuickFind.test.ts src/shell/objectDirectory.test.ts \
    src/shell/routeSafety.test.ts src/shell/docking.test.tsx
  ```

- Die drei Skizzen wurden lokal im DOM geprüft. Bei Hell und Dunkel stimmen die aktiven Pfade und die verglichenen Zielnamen sowohl leer als auch gefüllt überein. Keine Produktentscheidung zur Sidebar.
- Node 26 stellt ohne Speicherdatei einen unbrauchbaren globalen Speicher bereit. Der Nachlauf mit
  `NODE_OPTIONS=--no-experimental-webstorage` nutzt den isolierten jsdom-Speicher. In `shortcuts.test.ts`
  erwartete ein plattformabhängiger Test Strg+N ohne explizite Plattform. Der Nachtest prüft die tatsächliche
  Erkennung für Linux, Windows, macOS und einen ferngesteuerten Browser mit Mac-Kennung. Auf dem Mac bleibt
  Strg dem Text vorbehalten, auf den anderen drei Wegen öffnet sich die Palette. Die Apple-Regel blieb unverändert.
- **Feinschliff · Erneut anmelden** (UX/Polish) bleibt offen. Der Verbindungstest mit erfundener abgelaufener Anmeldung
  ist reproduzierbar rot. Im UI-Review wurde keine Anmeldelogik verändert.
- **Feinschliff · Suche während des Ladens** (UX/Polish) braucht noch eine Kontrolle mit Bildschirmleser.
  Den deaktivierten Treffer mit Tastatur ansteuern, eine verzögerte Antwort abwarten und die Ansage vergleichen.
- **Checkliste: geprüft** wurden die oben beschriebenen DOM- und Logikpfade einschließlich Tastatur, Fokus, Beschriftungen,
  langen Eingaben, Lade-, Fehler-, Offline- und Nur-Lese-Zuständen. **Behoben** wurden falsche Tabtitel, Fokuswechsel,
  fehlende Sichtbarkeitsanforderung, verlorene Blockziele, veraltete oder gelöschte Suchziele, fehlende Pfade,
  Suchrücksetzung und der leere Einstieg bei Schreibschutz. **Offen** bleiben der genannte Verbindungstest sowie
  die unabhängige Bild- und Geräteabnahme in Hell und Dunkel bei 900 × 600, 1280 × 820, 1728 × 1000 und 375 px Breite,
  kompakter Dichte, reduzierter Bewegung, tatsächlicher Touchbedienung und Bildschirmleser. Lokaler Browserstart und
  Socket-Bindung waren blockiert. Die Skizzen und DOM-Prüfungen ersetzen diese Abnahme nicht.
