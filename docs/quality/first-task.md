# Erste Aufgabe nach dem Einstieg · #1048

**Echte Abnahme offen.** Der Ablauf ist gebaut und mit Tests abgedeckt. Zeiten von Menschen und ein Auftrag mit echtem Modell fehlen noch, deshalb stehen unten leere Zeilen.

## Drei Abnahmepfade

Die Pfade werden getrennt geprüft und getrennt gezählt. Ein Erfolg auf einem Pfad belegt keinen anderen.

| Pfad | Was als Erfolg zählt | Stand |
| --- | --- | --- |
| Lokaler Weg, ohne Modell und Server | Eine echte Aufgabe für heute steht in Tasks. Die Seite sagt, dass sie ohne AI auf dem Gerät entstand und was nicht verwendet wurde. | gebaut, automatisch geprüft, Messung mit Menschen offen |
| Öffentliche Demo, #852 | nichts davon. Sie bleibt eine Simulation mit Beispieldaten und misst weder Ergebnis noch Aktivierung. | nicht Teil dieses Stands |
| Auftrag an einen Agenten | Ein echtes Modell liest die Beispielseite. Ergebnis, Quelle, fehlender Zugriff und nächster Schritt stehen an der Aufgabe, und ein Mensch hat die Antwort mit der Seite verglichen. | Ablauf gebaut und mit Testadapter geprüft, **echter Auftrag offen** |

## Was geprüft wird

Der letzte Schritt des Einstiegs bietet neben „Import from Notion“ und „Start empty“ den Weg „Do a first task“ mit drei Zielen. Jedes Ziel legt eine als Beispiel gekennzeichnete Seite und eine Aufgabe für heute in Tasks an. Seite und Aufgabe sind miteinander verlinkt. Es gibt keinen Zugriff auf ein Modell, ein Konto oder das Netz, und nichts ist vorab erledigt.

An der Aufgabe steht danach ein zweites, freiwilliges Angebot: dieselbe Aufgabe dem Main Agent geben. „Review the text…“ zeigt den vollständigen Auftrag. Erst „Assign“ sendet ihn, und zwar genau den gezeigten Text. Hat sich die Aufgabe oder ihre Seite inzwischen geändert, steht zuerst der neue Text da. Der Lauf nutzt den Modellzugang, der schon eingerichtet ist, und die geltenden Agentenrechte. Ohne Modell ist „Assign“ gesperrt, und die Aufgabe geht von Hand weiter. Stand, Fehlergrund und Ergebnis stehen an der Aufgabe. Ein fertiger Lauf setzt sie auf „In review“, abgehakt wird von Hand.

Liegt die Seite eines Ziels im Papierkorb, fragt Based vorher: zurückholen, neu anfangen oder abbrechen. Von selbst kommt nichts zurück.

| Frage | Beleg |
| --- | --- |
| Inhalt, Kennzeichnung, Verweise, Wiederholung, Papierkorb, Sperre, Nur-lesen | [firstGoals.test.ts](../../apps/web/src/worker/firstGoals.test.ts), je Ziel fünf frische Testspeicher |
| Auswahl, Zurück, Doppelklick, Fehler mit neuem Versuch, Beta ohne Tasks, Modell für iPhone und Android | [WelcomeGoals.test.tsx](../../apps/web/src/screens/WelcomeGoals.test.tsx) |
| Weg im Browser, Neuladen, Offlinebetrieb, Suche, Papierkorbfrage, 900 × 600 und Telefonbreite | [first-goal.spec.ts](../../apps/web/e2e/first-goal.spec.ts) |
| Papierkorbfrage aus der Suche, auch wenn sie scheitert | [TrashedGoal.test.tsx](../../apps/web/src/shell/TrashedGoal.test.tsx) |
| Vorschau, geänderter Text, gesperrtes Zuweisen, zweites Fenster, Fehler | [GoalAgent.test.tsx](../../apps/web/src/tasks/GoalAgent.test.tsx), [goalAgentRun.test.ts](../../apps/web/src/tasks/goalAgentRun.test.ts) |
| Auftrag im Browser mit Testadapter: ein Lauf nach Neuladen, Neustart, Fehler, Unterbrechung und mit zwei Fenstern | [first-goal-agent.spec.ts](../../apps/web/e2e/first-goal-agent.spec.ts) |
| Auswahl und Rückweg mit den Bedienelementen von iPhone und Android | `testStart` in [BasedUITests.swift](../../apps/mobile/ios/UITests/BasedUITests.swift), `start` in [BasedUITest.kt](../../apps/android/app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt) |
| Zeit, Schritte und Fehler eines Automaten | [first-task-measure.spec.ts](../../apps/web/e2e/first-task-measure.spec.ts), Werte unten |
| Zeit bis zur ersten Aufgabe auf Mac, im Web und am Telefon mit Menschen | offen, Ablauf unten |
| Auftrag mit echtem Modell | offen, Ablauf unten |

Der Testadapter ersetzt nur das Modell. Zuweisung, Lauf, Lesezugriff und Ergebnis sind der echte Weg. Seine Antwort ist vorgegeben, sie belegt also nicht, dass ein Modell die Aufgabe brauchbar löst.

## Automatische Messung

Je Weg fünf frische Workspaces. Die Uhr beginnt beim ersten sichtbaren Schritt des Einstiegs. Gezählt werden Klicks und Eingaben, Text und Enter sind zwei. Fehler sind Ausnahmen der Seite und sichtbare Fehlermeldungen. Der Automat liest und zögert nicht, und der Testadapter antwortet sofort. Die Zeiten vergleichen deshalb nur die Wege miteinander. Sie gelten weder für Menschen noch für echte Modelle.

Der Test verlangt Ergebnis, Zahl der Schritte und null Fehler. Eine Zeitschwelle gibt es nicht. Start über den Workflow `CI` mit `only=first-task-measure`, die Zeilen beginnen mit `first task`.

<!-- Messwerte: Automat -->
| Weg | Schritte | Ergebnis | Fehler | Median | Spanne |
| --- | --- | --- | --- | --- | --- |
| vorher: leer anfangen, Aufgabe selbst schreiben | 6 | ausstehend | ausstehend | ausstehend | ausstehend |
| nachher: lokale Aufgabe, 1280 × 820 | 4 | ausstehend | ausstehend | ausstehend | ausstehend |
| nachher: lokale Aufgabe, 402 × 874 | 4 | ausstehend | ausstehend | ausstehend | ausstehend |
| Auftrag mit Testadapter, 1280 × 820 | 6 | ausstehend | ausstehend | ausstehend | ausstehend |
| Auftrag mit Testadapter, 402 × 874 | 6 | ausstehend | ausstehend | ausstehend | ausstehend |
| Auftrag ohne Modell, 1280 × 820 | 6 | ausstehend | ausstehend | ausstehend | ausstehend |
<!-- /Messwerte -->

Offene Werte kommen aus dem [Messlauf vom 02.01.2027](https://github.com/elija-7580/Based/actions/runs/53317189179) am Stand `e5bd3a5ea`. Solange dort kein Ergebnis steht, ist nichts gemessen.

Beim letzten Weg ist „kein Ergebnis des Agenten“ das erwartete Ende. Er zählt nicht als Erfolg, die lokale Aufgabe bleibt.

## Ablauf der Messung mit Menschen

1. Vorversion (`14e7fe82f`) und Kandidat mit Commit, Gerät, Betriebssystem und Browser notieren. Nur Testspeicher ohne Konto und ohne eigene Inhalte verwenden.
2. Je Weg und Gerät mindestens fünf frische Workspaces. Nach jedem Lauf das Profil verwerfen, am Telefon die Testinstallation entfernen.
3. Start der Stoppuhr beim ersten sichtbaren Schritt des Einstiegs, „Skip“ bis zur Wahl. Ende, sobald eine Aufgabe für heute in Tasks geöffnet ist.
4. Vorher: „Start empty“, dann Tasks öffnen und die Aufgabe von Hand anlegen. Nachher: „Do a first task“, Ziel wählen, Verweis auf die Aufgabe öffnen.
5. Zeit, Klicks oder Tipps, Abbrüche und Rückfragen je Lauf aufschreiben. Median und Spanne nennen, abgebrochene Läufe mitzählen.
6. Einen Lauf je Gerät vor der Auswahl und einen direkt danach beenden und neu starten. Es darf weder eine zweite Seite noch eine zweite Aufgabe geben.

Based zeichnet dafür nichts auf und sendet nichts. Die Werte trägt ein, wer den Lauf gemacht hat.

| Gerät | Weg | Commit | Läufe | Median | Spanne | Abbrüche | Beleg |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mac | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Mac | nachher | — | 0 von 5 | — | — | — | ausstehend |
| Web | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Web | nachher | — | 0 von 5 | — | — | — | ausstehend |
| iPhone | vorher | — | 0 von 5 | — | — | — | ausstehend |
| iPhone | nachher | — | 0 von 5 | — | — | — | ausstehend |
| Android | vorher | — | 0 von 5 | — | — | — | ausstehend |
| Android | nachher | — | 0 von 5 | — | — | — | ausstehend |

## Ablauf für den echten Auftrag

1. Frischer privater Testworkspace mit einem Modellzugang, der schon freigegeben ist. Keinen neuen Anbieter anlegen, vorher Modell und mögliche Kosten notieren.
2. „Do a first task“, ein Ziel wählen, die Aufgabe öffnen, „Review the text…“, den Text lesen, „Assign“.
3. Das Ergebnis mit der Beispielseite vergleichen. Es nennt Quelle, fehlende Zugriffe und den nächsten Schritt und erfindet nichts dazu. Mail, Kalender und fremde Daten bleiben unberührt.
4. Fünf Läufe je Gerät. Zeit, Status der Aufgabe, Modell und Urteil aufschreiben. Fehlt der Zugang oder ist die Antwort unbrauchbar, zählt der Lauf als Fehler.

| Gerät | Modell | Commit | Läufe | Brauchbar | Median | Beleg |
| --- | --- | --- | --- | --- | --- | --- |
| Mac | — | — | 0 von 5 | — | — | ausstehend |
| Web | — | — | 0 von 5 | — | — | ausstehend |
| iPhone | — | — | 0 von 5 | — | — | ausstehend |
| Android | — | — | 0 von 5 | — | — | ausstehend |

## Grenzen

- Die Kennung der Seite ist zufällig. Wählen zwei Geräte dasselbe Ziel ohne Verbindung, stehen nach dem Abgleich zwei Seiten und zwei Aufgaben da. Es geht nichts verloren, danach öffnet das Ziel die ältere Seite.
- In der Beta ist Tasks ausgeblendet, deshalb fehlt dort der Weg.
- Preise, Bezahlung und eine öffentliche Einführung gehören nicht zu diesem Stand.
