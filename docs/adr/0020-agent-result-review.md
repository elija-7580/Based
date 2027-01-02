<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# ADR 0020 · Unabhängige Prüfung von Agentenergebnissen

**Vorgeschlagen am 1. Januar 2027.** Gilt zunächst für ausdrücklich ausgewählte Projektpläne.
Die [Umsetzung](#stand-der-umsetzung-2-januar-2027) ergänzt optionale Felder und lässt bestehende Aufträge unverändert.

Ein Agent vergleicht drei Angebote. Der Prüfer stellt fest, dass bei einem Angebot die Versandkosten fehlen.
Beide Läufe sind technisch erfolgreich beendet. Der Vergleich bleibt fachlich offen. Based soll den fehlenden
Beleg benennen, die zwei anderen Angebote behalten und die Entscheidung wieder bei derselben Aufgabe zeigen.
Auch nach einer späteren Abnahme erfordert eine Bestellung ihre eigene Freigabe.

## Was Based heute schon kann

- Der [Hauptagent](0013-main-agent-task-cards.md) nimmt den Auftrag an. Die Projektleitung verteilt Arbeit.
  [Pläne](../../packages/brain/src/agents/graph.ts) beschreiben Abhängigkeiten und Rollen. Der
  [Runner](../../packages/brain/src/agents/agentRunner.ts) behandelt die Rolle `reviewer` als lesend.
- [Projektabläufe](../../packages/brain/src/agents/workflows.ts) speichern Versionen und Kriterien.
  Beim Erzeugen des Plans teilt `materialize` allen Schritten dieselbe Agentenkennung zu. Ein Rollenwechsel
  allein belegt deshalb keine unabhängige Prüfung.
- [Die Zielprüfung](../../packages/brain/src/agents/goalReview.ts) bindet eine Empfehlung des Hauptagenten
  an konkrete Eingaben und Ergebnisse. [Die Rückgabe](../../packages/brain/src/agents/delegation.ts)
  bietet dem Menschen die Abnahme an. Das ist ein geeigneter Ort für das Prüfergebnis.
- [Tracker-Aufgaben](../../packages/brain/src/agents/taskWorkflow.ts) können je Status andere Zuständige haben.
  Der Status der Zeile ist eine Arbeitsanweisung. Er belegt keine fachliche Prüfung.

**Beobachtung im lokalen TypeScript-Stand.** In einem Plan mit Entwurf → Prüfung → Weiterverarbeitung
wurden über `AgentStore.updateRun` nacheinander synthetische Ergebnisse gesetzt. Bei `done` mit
„Nicht ausreichend. Die zweite Quelle fehlt.“ ließen sowohl `startableRuns` als auch
[`AgentStore.claimRun`](../../packages/brain/src/agents/store.ts) den Folgeschritt zu. Bei `done` mit
positivem Urteil ebenfalls. Bei `failed` sperrten ihn beide. Der Versuch im Arbeitsspeicher prüfte die
Startentscheidung. Er führte weder ein Modell noch eine Außenwirkung aus.

## Entscheidungsvorschlag

Für jeden Plan legt der Mensch vor dem Start fest, welche Ergebnisse eine unabhängige Prüfung brauchen.
Einfachen Aufgaben bleibt der direkte Weg erhalten. Die Projektleitung koordiniert über bestehende Läufe.
Dasselbe Projekt kann für Recherche, Entwurf und Prüfung unterschiedliche Agenten wählen.

| Verantwortung | Wer entscheidet | Grenze |
|---|---|---|
| Auftrag und Kriterien | Mensch mit der Projektleitung | Eine Änderung am Ziel erfordert einen neuen Abgleich. |
| Ausführung | Beauftragter Agent oder Team | Liefert Ergebnis und Belege. Darf die eigene Arbeit nicht unabhängig bestätigen. |
| Fachprüfung | Separat beauftragter Agent mit Leserechten | Bewertet jedes Kriterium anhand der zugelassenen Belege. Kann Nacharbeit verlangen. |
| Abnahme | Mensch am ursprünglichen Auftrag | Übernimmt eine bestimmte geprüfte Fassung. |
| Außenwirkung | Bestehende Werkzeug- und Freigabeprüfung | Prüft Handlung, Ziel und Argumente zum Ausführungszeitpunkt erneut. |

Eine unabhängige Prüfung braucht einen eigenen Lauf, eine eigene Agentenkennung und einen frischen Kontext.
Kein beteiligter Autor darf Prüfer des gemeinsamen Ergebnisses sein. Ein anderer Modellanbieter ist optional.
Fehlt ein geeigneter Prüfer, gibt Based den Auftrag zur manuellen Prüfung zurück. Die Projektleitung springt
nicht stillschweigend ein. Manuelle Entscheidungen bleiben als solche erkennbar.

## Was ein Urteil gültig macht

1. **Auftrag festhalten.** Vor dem Start stehen Ziel, beantwortete Rückfragen, Kriterien mit stabilen
   Kennungen, Workflow-Version, zuständige Agenten und der erlaubte Umfang fest.
2. **Ergebnisse zuordnen.** Jede Prüfung verweist auf Workspace, Projekt, Auftrag, Plan und Versuch sowie
   die betroffenen Schritte mit Lauf-ID und vollständiger Ergebnisfassung. Für verwendete Dokumente zählt
   der geprüfte Stand. Titel, gekürzte Vorschau und eine wiederverwendete Lauf-ID reichen dafür nicht aus.
3. **Prüfen.** Der Prüfer erhält nur die nötigen, lesbaren Eingaben. Pro Kriterium liefert er ein Urteil
   (erfüllt, Nacharbeit oder unklar), eine Begründung und Verweise auf die erlaubten Belege.
   Based prüft Form, Zuordnung und Vollständigkeit. Die inhaltliche Bewertung bleibt ein Urteil des Prüfers.
   Aus Freitext wird keine Zustimmung abgeleitet.
4. **Entscheidung anwenden.** Nur die aktuelle, vollständige Prüfung mit allen Kriterien erfüllt erlaubt
   die reguläre Abnahme. Unklare, fehlende oder widersprüchliche Belege gehen an den Menschen. Nacharbeit
   geht mit konkretem Grund an den verantwortlichen Schritt. Eine Korrektur erzeugt eine neue Fassung.
5. **Erneut abgleichen.** Vor Speicherung des Urteils, Abnahme und jedem geschützten Folgeschritt prüft
   Based den aktuellen Stand. Bei geänderten Eingaben verfallen alle davon abhängigen Urteile. Unabhängige
   Zweige bleiben erhalten. Ändert sich das gemeinsame Ziel, betrifft das den ganzen Plan.

Im Angebotsvergleich erfordert die Ergänzung der Versandkosten eine neue Prüfung dieses Angebots und
der Gesamtsumme. Eine Umbenennung der Ansicht bleibt folgenlos. Ändert der Mensch die geforderte Lieferfrist,
müssen alle drei Angebote erneut gegen die neue Vorgabe geprüft werden.

## Einbau und Wiederanlauf

- **Koordination durch Ereignisse.** Abschluss eines Laufs, Änderung eines Belegs, eine Antwort oder ein
  Wiederanlauf lösen den Abgleich aus. Der Scheduler liest die vorhandenen Fakten. Für die Frage, ob
  Arbeit ansteht, braucht er keinen Modellaufruf. Bei einem blockierten Schritt können unabhängige Zweige
  weiterarbeiten. Pausieren verhindert neue Übernahmen. Beim Fortsetzen werden Eingaben und Rechte neu geprüft.
- **Eine Entscheidung im Brain.** Eine gemeinsame, seiteneffektfreie Funktion berechnet aus dem aktuellen
  Stand den nächsten erlaubten Schritt und den Grund. Planansicht, Rückgabe und Inbox lesen dieselbe
  Entscheidung. Änderungen laufen über [fachliche Befehle](../architecture/domain-commands.md).
  Die endgültige Prüfung gehört in die Übernahme und die Speicherung, auch bei direktem Aufruf.
- **Eine Quelle pro Sachverhalt.** Der Plan enthält die Vorgabe, der Lauf liefert das Ergebnis, der
  Prüfauftrag trägt das Urteil und der ursprüngliche Auftrag die menschliche Entscheidung. Die Inbox
  zeigt eine offene Abnahme je Auftrag und Fassung. Chat, Tracker und Benachrichtigung leiten ihren
  Stand daraus ab. Rückfragen und Werkzeugfreigaben behalten eigene Kennungen.
- **Begrenzte Arbeit.** Zuerst höchstens ein automatischer Prüfversuch je Fassung. Nacharbeit beginnt
  auf ausdrückliche Anforderung. Projektbudget, Agentenrechte und Gerätezuständigkeit gelten weiterhin.
  Bei fehlendem Budget, unklarer Ausführung oder entzogenem Zugriff wartet der Auftrag mit Begründung.
- **Neustart und Sync.** Bestehende [Übernahme und Wiederaufnahme](../architecture/automation-reliability.md)
  nutzen. Doppelte Zustellung derselben Entscheidung bleibt folgenlos. Eine verspätete Antwort auf eine
  andere Fassung wird abgewiesen. Widersprüchliche Offline-Entscheidungen brauchen Klärung, bevor etwas
  nach außen wirkt. Ein bereits versuchter Schreibzugriff wird nie wegen Nacharbeit wiederholt.

## Einführung in zwei Schritten

**Zuerst ein abschließender Prüfbericht.** Ein neuer Projektplan mit zugehörigem Auftrag endet mit einem
lesenden Prüflauf und der menschlichen Entscheidung am Auftrag. In diesem Plan tritt der Prüfbericht an
die Stelle der optionalen Empfehlung des Hauptagenten. Der Pilot verarbeitet nur Ergebnisse mit eindeutig bestimmbarer
Fassung. Es gibt keinen automatisch ausführbaren Schritt hinter der Prüfung. So kann auch ein älteres Gerät,
das nur `done` kennt, keinen solchen Schritt vorzeitig starten. Bestehende Pläne, Routinen, Tracker und
`autoReview` außerhalb des Piloten behalten ihr Verhalten. Eine herkömmliche Erledigt-Markierung auf einem
alten Gerät zählt niemals als Nachweis einer unabhängigen Prüfung.

**Später geschützte Folgeschritte.** Erst wenn alle ausführenden Geräte und der Server die Prüfpflicht
nachweislich verstehen oder die Übernahme zentral durchgesetzt wird, darf Based abhängige Arbeit freigeben.
Ein optionales Feld allein schützt nicht vor älteren Ausführern. Vor einer Umsetzung sind die additiven
Felder und Kompatibilitätstests nach [BSD-569](../data-format.md) festzulegen. Kein Umschreiben alter Daten.

### Abnahmetests für die Umsetzung

| Fall | Erwartung |
|---|---|
| Prüfer beendet den Lauf erfolgreich und fordert Nacharbeit | Der Lauf ist fertig. Der Auftrag bleibt offen. Der betroffene Schritt und Grund sind sichtbar. |
| Autor als Prüfer, fehlendes Kriterium oder Beleg aus einem fremden Projekt | Keine unabhängige Bestätigung. Kein Zugriff auf fremde Inhalte. |
| Ein Ergebnis ändert sich hinter Zeichen 160 oder unter derselben Lauf-ID | Alte Prüfung und verspätete Abnahme verlieren ihre Wirkung. |
| Zwei Geräte antworten, ein Gerät startet neu, das Budget ist erschöpft | Keine doppelte Wirkung und kein weiterer automatischer Modellaufruf. |
| Mensch akzeptiert den Vergleich | Die Aufgabe kann enden. Eine Bestellung bleibt ein gesonderter Vorgang. |
| Alter Plan oder Gerät ohne Unterstützung | Das bisherige Verhalten bleibt erhalten. Der Pilot legt keine geschützte Folgearbeit vorab an. |

Testorte sind [Plangraph](../../packages/brain/test/agent-graph.test.ts),
[Rückgabe](../../packages/brain/test/agents-delegation.test.ts),
[Projektabläufe](../../packages/brain/test/workflows.test.ts) und
[Wiederanlauf](../../apps/server/test/project-team-restart.test.ts). Die Tabelle beschreibt neue Sollfälle.

## Stand der Umsetzung (2. Januar 2027)

Beide Schritte sind für neue Projektpläne umgesetzt. Die gemeinsame Entscheidung trifft
[`reviewDecision`](../../packages/brain/src/agents/planReview.ts). Planansicht, Scheduler, `claimRun`, Wiederaufnahme und
die [Übernahme am Server](../../apps/server/src/run-claims.ts) lesen sie.

- **Schutz vor älteren Ausführern.** Geschützte Schritte tragen in `dependsOn` einen Sperreintrag. Eine ältere App findet
  dazu keinen Lauf und startet den Schritt nicht ([Datenformat](../data-format.md)). Die Startzusage des Servers liest die
  Prüfpflicht zusätzlich aus dem aktuellen Plan. Legt eine ältere App Läufe ohne Sperreinträge an oder fehlt der Prüflauf,
  gibt es keine Zusage. Abläufe ohne Prüfung betrifft das nicht.
- **Geprüfter Stand.** Der Prüflauf merkt sich beim Start eine Kennung aus Ziel, Prüfer, Kriterien, Auftrag, vollständigem
  Ergebnis und aufgezeichneten Befehlen. Passt sie nicht mehr, verfällt das Urteil. Zu lange Ergebnisse gehen an den
  Menschen, gekürzt wird nicht.
- **Strenges Urteil.** Ein gespeichertes Urteil zählt nur, wenn jedes Kriterium genau einmal vorkommt, mit Grund und Belegen
  aus den geprüften Schritten. Doppelte und unbekannte Kriterien machen es ungültig.
- **Belege.** Der Prüfer nennt je Kriterium die Art seines Belegs. Ein Ergebnis, das selbst die Arbeit ist, darf er am Text
  beurteilen. Für Tests und Code braucht „erfüllt“ einen Befehl, den
  [Based im Lauf aufgezeichnet hat](../../packages/brain/src/agents/planReviewProof.ts): ohne Fehler, mit Ausgabe und nach
  der letzten erkannten Dateiänderung. Bei Code muss die vollständige Commit-Kennung in dieser Ausgabe stehen. Seiten
  bleiben beim Menschen. Fehlt der Beleg, ist das Kriterium unklar und der Folgeschritt gesperrt. Based sucht nicht nach
  Schlüsselwörtern und fragt weder Git noch das Netz ab.
- **Bitte eines Menschen.** Nacharbeit und erneute Prüfung gelten nur für den Stand, den der Mensch gesehen hat: Versuch,
  Ergebnis, Belege und jedes einzelne Urteil. Die Kennung reist mit der Bitte zum Server. Weicht sein Stand ab, beginnt nichts.
- **Nacharbeit.** Nur auf Anforderung, nur für die bemängelten Schritte, die Arbeit darauf und die zugehörige Prüfung.
  Schritte mit einem versuchten Schreibzugriff bleiben stehen und brauchen einen neuen Auftrag.

Offen bleiben:

- Ob ein Kriterium am Text prüfbar ist, entscheidet der Prüfer. Ordnet er einen Testbericht als Text ein, sieht das nur ein
  Mensch, der Begründung und Beleg liest.
- Dateiänderungen durch Shell-Befehle erkennt die Aufzeichnung nicht. Ein Befehl ohne Ausgabe zählt nicht als Beleg.
- Bleibt ein Kriterium unklar, kann ein Mensch neu prüfen lassen, den Folgeschritt aber nicht von Hand freigeben.
- Ohne ausführenden Server gewinnt beim Abgleich der neuere Eintrag. Eine verspätete Bitte kann dort bezahlte Arbeit
  wiederholen, gibt aber nie etwas frei.
- Die strenge Bindung der menschlichen Abnahme an alle Ergebnisse folgt aus #917. Bis dahin gilt der bisherige Vergleich
  der Rückgabe. Eine ältere App kann die Abnahme schon anbieten, sobald der Prüflauf beendet ist.
- Gespeicherte Abläufe übernehmen noch keine Prüfung.
- Workspace-Seiten, die der Prüfer zusätzlich liest, sind nicht an eine Fassung gebunden.
- Bearbeitet eine ältere App einen Entwurf, können die Sperreinträge fehlen. Aktuelle Ausführer und der Server lehnen
  solche Läufe ab. Ein älterer Ausführer ohne aktuellen Server erkennt das nicht.

## Herkunft und Abwägung

Aus [i247 v0.2.5](https://github.com/maddevsio/i247/blob/v0.2.5/docs/architecture.md) stammen die Ideen
der getrennten Zuständigkeiten, der an einen bestimmten Stand gebundenen Nachweise und der erneuten
Prüfung vor dem nächsten Schritt. Based nutzt dafür eigene Aufgaben, Pläne und Läufe. Es braucht keinen
GitHub-Zugang, keinen zusätzlichen Dienst und keine ständig laufende Agentengruppe. Der Preis ist ein
weiterer Modellaufruf samt Wartezeit pro geprüfter Fassung. Deshalb wird die Prüfung gezielt gewählt.
