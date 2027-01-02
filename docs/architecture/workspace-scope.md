# Aktiver Workspace und Rollen · #728 und #729

## Datenmodell und Grenzen

Eine Serverdatenbank steht für einen Workspace. Beim ersten Start erhält sie im vorhandenen Schlüsselwertspeicher den
zufälligen Schlüsselwert `server.workspace.id`. Er bleibt beim Neustart und beim Wiederherstellen derselben Sicherung erhalten.
Eine Kopie der ganzen Datenbank ist damit dieselbe Identität und darf nicht als unabhängige Organisation betrieben werden.
Es gibt keine Änderung an Records, Import-IDs oder dem Dateischema. Die ID ist kein Zugangsschlüssel.

Die Antwort von `GET /sync/v2/info` enthält optional `scope` mit `workspaceID`, `memberID` und `role`.
Eine Mitgliedskennung gilt nur zusammen mit ihrer Workspace-ID. Für den einzigen Besitzer ist sie konstant, für
Konten gilt die bestehende Konto-ID, für Gäste, Links und Apps die jeweilige interne ID mit eigenem Präfix.
Tokens, E-Mail-Adressen und Namen gehören nicht in die Antwort. Die Rolle kann sich ändern.

| Wer | Grundlage | Reichweite |
| --- | --- | --- |
| Besitzer | Serverzugang oder eigenes Gerät | Gesamter Workspace und Besitzerverwaltung |
| Admin | Aktives Konto und Gerät | Workspaceweit mit Ausnahmen für Besitzeraktionen |
| Mitglied | Konto mit Freigabeidentität | Freigegebene Ressourcen und deren jeweilige Lese- oder Schreibrechte |
| Gast oder Link | Gastidentität oder gültige Freigabe | Nur der freigegebene Ausschnitt |
| App | Gerätezugang oder Autorisierung | Bestehende MCP-Regeln und Richtlinien des Zugangs |

## Verwechslungen verhindern

Eine Adresse kann nach einer Neuinstallation auf eine andere Firma zeigen. Auch ein Konto kann an derselben Adresse
wechseln. Der Sync muss vor dem Versenden lokaler Änderungen den gemeldeten Kontext abgleichen. Nach dem Abruf
könnte die nächste Anfrage wiederum einen anderen Server erreichen. Die optionalen Header `X-Based-Workspace` und
`X-Based-Member` beschreiben deshalb die Erwartung des Clients. Der Router vergleicht sie mit dem angemeldeten
Kontext. Sie verleihen keine Rechte. Ältere Clients ohne Header unterliegen weiterhin allen bisherigen Freigabeprüfungen.

Die Prüfung verhindert versehentliche Verwechslungen auf den unterstützten Pfaden. Sie schützt nicht vor einem
manipulierten Server. Die erste Zuordnung einer alten Datei ohne Kennung lässt sich nicht nachträglich beweisen.

## Wer einen Lauf auslöst und wer mitgeschrieben hat

Der Server hält lokal zwei Dinge auseinander. Nichts davon steht im Workspace, und ein Update schreibt keine Records um.

- **Auslöser** (`server_run_access`): Konten außer dem Besitzer, die den Lauf angelegt, wiederholt, ihm zugestimmt oder
  seinen Auftrag oder seine Routine geändert haben. Verschieben des nächsten Termins, Pausieren und Rang zählen nicht.
  Ein Lauf beginnt nur, solange jeder Auslöser Admin ist. Beginnt der Server selbst mit einer Aufgabe oder einem Auftrag,
  gilt das Konto, dessen Änderung diese Arbeit angestoßen hat: Zuweisung, Statuswechsel oder Antwort
  (`server_work_trigger`). Eine andere Änderung an der Aufgabe zählt nicht. Schreibt der Server wegen eines Laufs weiter,
  etwa für den nächsten Schritt eines Workflows, bleibt es beim Auslöser dieses Laufs.
- **Herkunft** (`server_run_source`): Konten, deren Text in der Aufgabe, im Auftrag oder im Plan steht, auch wenn der
  Besitzer den Lauf auslöst. Sie hält keinen Lauf auf. Dazu gehören Namen und Anweisungen des Trackers, soweit der Lauf
  sie liest. Die Auswahl vorhandener Optionen, Haken, Zahlen und Daten zählt nicht: Darin steht kein eigener Text.

### Zwei Rechte

Ein Lauf hat zwei Rechte, die der Server getrennt entscheidet ([run-access.ts](../../apps/server/src/run-access.ts)):

| Recht | Umfang | Fehlt, wenn |
| --- | --- | --- |
| **Rechnen** (`computes`) | Abo oder API-Schlüssel, Dateien und Shell im Projektordner | ein anderes Konto, ein Gast oder ein Bearbeitungslink Auslöser oder Herkunft ist |
| **Persönliche Verbindungen** (`personal`) | Mail, Kalenderkonten, verbundene Dienste, Zugänge, Browser, freigegebene Ordner und Geräte | irgendein Text im Auftrag nicht vom Besitzer ist |

Text ohne Konto (öffentliches Formular, Buchung, Issue) nimmt einem Lauf nur die persönlichen Verbindungen. Wer allein
arbeitet, behält deshalb überall Modell und Projektwerkzeuge. Einem Lauf ohne persönliche Verbindungen steht das im Verlauf.

**GitHub.** Ein Issue, ein Pull Request oder ein Kommentar gilt als Text des Besitzers, wenn ihn das verbundene Konto
verfasst hat, sonst als fremd. Ein Issue ohne Verfasserangabe stammt aus einer älteren Version. Es zählt erst als fremd,
wenn hier je ein anderes Konto, ein Gast oder ein Bearbeitungslink Zugang hatte (`server_ever_shared`).

**Nebenbei Gelesenes.** Tagesübersicht, Gesprächsverlauf, Seiten und Erinnerungen des Projekts gehören nicht zum Auftrag.
Stücke daraus mit Text anderer gibt der Runner nicht weiter, wenn sie dem Lauf ein Recht nähmen. Stattdessen steht dort,
wie viele fehlen und mit welcher Kennung ein Werkzeug sie liest ([withheld.ts](../../packages/brain/src/agents/withheld.ts)).
Ein Gespräch verliert seine Verbindungen so nie.

**Lesen per Werkzeug.** Erkennt der Server im Ergebnis eines Based-Werkzeugs vermerkten Text anderer, behält der Lauf seine
Rechte. Ab dann gelten für ihn dieselben Rückfragen wie nach dem Lesen einer Webseite oder Mail
([tool-reads.ts](../../apps/server/src/tool-reads.ts)). Eigener Text löst keine Rückfrage aus. Die Erkennung vergleicht
Wortfolgen und ist eine zusätzliche Vorsicht, kein Nachweis, dass ein Ergebnis nur eigenen Text enthält. Sie erfasst
keinen Text, den erst eine Formel zusammensetzt, keine sehr kurzen Texte und keine Läufe einer App, für die der Server beim
Start kein `reads` verlangt hat.
Ergebnisse vorheriger Schritte gehören zum Auftrag und zählen.

**Gerade Offenes.** Seite, Ansicht oder Markierung, die die App von selbst an eine Nachricht hängt, sind kein Auftrag und
nehmen dem Gespräch kein Recht. Stammt etwas darin von anderen, liest das Modell statt Name und Text nur die Kennung
([openView.ts](../../packages/brain/src/agents/openView.ts)). Was jemand selbst schreibt oder anhängt, zählt weiter zum
Auftrag.

Ein Auftrag besteht aus Textstücken, die ihren Record nennen ([brief.ts](../../packages/brain/src/agents/brief.ts)).
Ein bloßer `string` passt nicht in den Typ; fester Text von Based ist als solcher geschrieben. Der Server prüft genau
diese Stücke: wenn der Lauf ankommt, und für Projekt, Seiten, Erinnerungen, vorherige Schritte, Gespräch und
Tagesübersicht, bevor das Modell sie liest. Eine App baut diesen Teil selbst und fragt dafür den Server
(`POST /agents/v1/runs/reads`); ohne Antwort beginnt der Lauf nicht. Text ohne Quelle oder von einem unbekannten Konto
gilt als fremd, ebenso Antworten aus öffentlichen Formularen und Angaben aus Buchungen. Läufe älterer Apps nennen keine Quellen: Sie gelten erst als fremd, wenn
ein anderes Konto hier schon geschrieben hat.

Der Server vermerkt fremden Text an jedem Record, auch außerhalb von Aufgaben. Zieht jemand ihn später in eine Aufgabe,
bleibt er fremd. Zieht ein anderes Konto etwas hinein, gilt es ganz als dessen Beitrag. Welche Eigenschaften und
verknüpften Titel zählen, sagt dieselbe Funktion, die den Auftrag schreibt (`taskRowFacts`). Ob ein Text neu ist,
entscheidet jedes Zeichen. Vermerke gelöschter Records behält der Server 90 Tage, falls sie jemand zurückholt.

Was ein Lauf am Server anlegt, erbt beides, ebenso die nächste Aufgabe einer Wiederholung. Eine Erinnerung nennt ihren Lauf
und erbt deshalb auch, wenn eine App sie gespeichert hat. Die Herkunft eines Textes endet, wenn der Besitzer ihn ganz ersetzt hat. Nach
einer Teiländerung bleibt sie. Dafür speichert der Server Prüfsummen von Wörtern und kurzen Wortfolgen, keinen Text
(`server_work_source`). Gleiche Wortfolgen im neuen Text zählen vorsichtshalber weiter als fremd.

Eine unabhängige Prüfung im Projektplan erbt von jedem geprüften Lauf, Nacharbeit vom Prüflauf und ihrem eigenen früheren
Ergebnis ([Prüfung](../../packages/brain/test/plan-review-sources.test.ts)).

Ein wartender Lauf, den niemand mit dem nötigen Recht ausgelöst hat, endet als „Cancelled“ mit dem Grund im Ergebnis.

Mail, Kalenderkonten, verbundene Dienste, kDrive, Zugänge, Browser, freigegebene Ordner und Geräte sind Anmeldungen
des Besitzers. Ein Lauf bekommt sie nur, wenn für ihn weder ein anderer Auslöser noch eine andere Herkunft festgehalten
ist. Anweisungen und Skills eines Agenten zählen wie jeder andere Text im Auftrag. Das ist eine Zuordnung zu Konten, kein
Nachweis, dass allein der Besitzer das Verhalten bestimmt: Was ein Agent unterwegs liest, ändert diese
Zuordnung nicht. Dafür gelten die Regeln und Rückfragen des Agenten.

Das gilt für API-Schlüssel und Abo gleich, und der Server prüft es vor jedem Werkzeugaufruf neu. Nur der Besitzer kann
eine Aktion mit diesen Verbindungen erlauben. Seine App führt Läufe anderer Auslöser nicht aus. Läufe mit fremder
Herkunft führt sie mit den Rechten aus, die ihr der Server nennt (`personal`, `computes`). Öffnet sie dafür eine Sitzung
mit einem Abo, nennt sie den Lauf, und der Server bestimmt die Werkzeuge der Sitzung. Läuft die Sitzung auf einem anderen
Server, etwa dem lokalen eines Macs, kennt der den Lauf nicht: Dann gibt die App die genannten Rechte mit. Sie kann damit
nur einschränken. Ein Server, der das nicht kann, führt einen eingeschränkten Lauf nicht aus. Eine ältere App, die es
nicht kann, bekommt solche Läufe nicht; der Grund steht am Lauf. Kennt der Server einen Lauf noch nicht, fragt die App nach dem Abgleich erneut, sobald weitere Konten mitgewirkt haben. Websuche,
GitHub und Based Calendar gehören dem Workspace und bleiben. Ohne weitere Konten, Gäste und Links ändert sich nichts.
[Verbindungen](../../apps/server/test/run-connections.test.ts) · [Auslöser](../../apps/server/test/run-trigger.test.ts) ·
[Herkunft](../../apps/server/test/run-provenance.test.ts) · [Schutzstellen](../../apps/server/test/run-guards.test.ts) ·
[Text](../../apps/server/test/run-text.test.ts) · [Quellen](../../apps/server/test/run-sources.test.ts) ·
[Aufbau der Aufträge](../../packages/brain/test/brief-sources.test.ts) · [Rechte je Modellzugang](../../apps/server/test/run-rights.test.ts) ·
[Nebenbei Gelesenes](../../apps/server/test/run-reads.test.ts) · [Lesen per Werkzeug](../../apps/server/test/tool-reads.test.ts) · [App bis Werkzeug](../../apps/web/src/tasks/runSession.test.ts) · [alle Startwege](../../apps/server/test/run-matrix.test.ts)

Fehlt einem Lauf das Recht zu rechnen, startet Claude Code ohne eigene Befehle, Dateiwerkzeuge, Verbindungen und
Projektordner, auch ohne Unteragenten, Fertigkeiten und MCP-Ressourcen. Es bleiben die Werkzeuge von Based. Das setzt nur
der Adapter `@agentclientprotocol/claude-agent-acp` ab Version 0.82.0 um. Based prüft, womit sich der laufende Adapter meldet.
Bei einem anderen Adapter, auch dem Ersatz über `npx`, oder ohne klare Angabe beginnt ein solcher Lauf nicht, und die
Meldung nennt, was zu installieren ist ([Programme](../agent-programs.md)). Für Codex und andere Programme lässt sich das nicht sicher
einstellen, sie starten dafür nicht. Eine Meldung nennt Claude-Abo, API-Schlüssel oder eine eigene Nachricht im Chat als Weg. Das gilt
auch für Sitzungen, die eine App öffnet. Text ohne Konto ändert daran nichts, und Läufe des Besitzers und der
Solo-Betrieb bleiben, wie sie sind. [Tests](../../packages/brain/test/company-policy.test.ts) · [Adapter](../../packages/brain/test/contained-adapter.test.ts)

Hat ein anderes Konto eine Routine des Besitzers geändert, behält sie diese Grenze. Für den vollen Zugriff legt der
Besitzer sie neu an. Ältere Versionen hielten nicht fest, was geändert wurde; solche Routinen nennt der Server nach dem
Update einmal im Verlauf. Startet eine Routine bei neuer Mail deshalb nicht, steht das höchstens einmal am Tag im Verlauf.
Eine ausdrückliche Delegation einzelner Verbindungen gibt es noch nicht.

## Geprüfte Zugriffsmatrix

Der [Routentest](../../apps/server/test/access-matrix.test.ts) ruft die Besitzer-Routen seines Testservers mit jeder Art
von Zugang auf, auch `/coding` und `/backups`. Öffentliche und geteilte Routen hält er als Liste fest, damit eine neue
auffällt. Für `/collab` und das Terminal prüft er die Anmeldung am WebSocket. Nicht erfasst sind Routen, die erst mit
weiteren Optionen entstehen: Sandbox, Ordner-Sync, Transkription, Modellserver, Geräte und lokale Brücke. Gleiches gilt
für CardDAV mit eigener Anmeldung. Der [Inhaltstest](../../apps/server/test/scope-isolation.test.ts)
prüft zwei Organisationen mit gleichnamigen Seiten, zwei Mitgliedern, Gast und Link.

| Zugang | Inhalte | Verwaltung, Läufe, Suche, Export, MCP | Verbindungen des Besitzers |
| --- | --- | --- | --- |
| Besitzer | alles | ja | ja |
| Admin | alles | ja, ohne Konto des Besitzers und andere Admins | nein |
| Mitglied, Gast, Link | freigegebene Seiten nach Rolle | nein | nein |
| Verbundene App des Besitzers | über MCP nach ihren Befehlen | nur MCP | über MCP nach ihren Befehlen, etwa Mail |
| Verbundene App eines anderen Kontos | über MCP nach ihren Befehlen | nur MCP | nein |

Löschmarken im Sync tragen nur Art und Kennung. Sie räumen Geräte nach einem Entzug auf.

## Anbieter und Modelle auf allen Wegen

Der Besitzer legt erlaubte Anbieter und Modelle sowie das Monatsbudget unter den Regeln für alle Agenten fest. Dieselbe
Prüfung (`checkRunModel`) gilt an jeder Stelle, an der ein Modell startet:

| Weg | Anbieter und Modell | Monatsbudget |
| --- | --- | --- |
| Lauf am Server oder in der App | vor dem Start und vor jedem Modellaufruf | Reservierung vor jedem Aufruf |
| Chat über den Schlüssel des Servers | vor jedem Modellaufruf | mit Budget nur als abgerechneter Lauf |
| Chat und Coding-Sitzung über ein Abo | beim Start und vor jeder Nachricht | keine Kosten je Aufruf |
| Chat mit eigenem Schlüssel oder lokalem Modell | vor jeder Anfrage in der App | nicht angerechnet |

Ohne Modellwahl zählt eine Abo-Sitzung als `claude/auto` oder `chatgpt/auto`. Gibt es eine Modellliste und bietet das
Programm das erlaubte Modell nicht an, startet die Sitzung nicht mit dem Standardmodell. Ändern sich die Regeln, enden
laufende Aufträge und offene Sitzungen am Server. Ein eigener Schlüssel lässt sich außerhalb von Based weiter nutzen,
dort greifen die Regeln nicht. Ohne Regeln bleibt alles unverändert.
[Sitzungen](../../packages/brain/test/company-policy.test.ts) · [Chat](../../apps/web/src/tasks/companyRules.test.ts) ·
[Läufe](../../apps/server/test/agent-policy.test.ts)

## Lokaler Wechsel im Web

Das Workspace-Menü wechselt zwischen drei festen lokalen Speicherplätzen. Der erste öffnet die bisherige Datei.
Dateien, Tabs, Entwürfe und Suchzustand sind pro Platz getrennt. Andere Tabs müssen den Dateipool freigeben.
Ein Speicherplatz ist keine Zugriffsschranke für Personen mit demselben Browserprofil. Die Serverrechte
gelten unabhängig von der Wahl des Platzes. [Wechsel mit gleichnamigen Seiten](../../apps/web/e2e/workspace-slots.spec.ts)

Laufende Downloads prüfen entzogene Freigaben erneut. Der Entzug kann bereits übertragene Daten nicht zurückholen.
Offen bleiben ein Verzeichnis der Organisationen, der native Wechsel, laufende Agentenaufträge, Team- und Feldrechte
sowie der vollständige Abgleich von Suche, Export und Anhängen.
