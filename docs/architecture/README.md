<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Based · Architektur im Überblick

Die [Einrichtung](../../README.md#develop) und die [Arbeitsregeln](../../AGENTS.md) gelten für das ganze Repository.
Diese Übersicht führt von der Aufgabe zur Implementierung. Die Fachtexte unten beschreiben die jeweiligen Verträge.

## Einstiegspunkte

| Aufgabe | Wo anfangen |
|---|---|
| Records, Seiten, Datenbanken | `packages/core/src/store/store.ts` (`WorkspaceStore`), `database-ops.ts`. Import und Export unter `packages/core/src/interop/` |
| Abgleich und Speicherung | `packages/sync/src/client.ts` (`SyncClient`), `writes.ts` für Schreibfehler. Zusammenführung unter `packages/core/src/store/merge-*.ts` |
| Editor und Oberfläche | `packages/editor/src/blocks/BlockEditor.tsx`, `packages/editor/src/yjs/` für gemeinsamen Text, `packages/database-ui` für Ansichten. Gemeinsame Komponenten in `packages/ui`, Werte in `packages/design-tokens`. Es gilt das [Element-System](../design/elements.md) |
| Web-App | `apps/web/src/App.tsx` und `shell/`. Unter `worker/` sendet `client.ts` Anfragen, `leader.ts` koordiniert Tabs und `host.ts` führt die Befehle auf dem Store aus |
| Kommentare | `apps/web/src/components/PageDiscussion.tsx` für Seiten und markierte Textstellen. Berechtigungen bestimmen, wer bearbeiten, löschen und erledigen darf |
| Geräte | [Mac](../desktop.md) unter `apps/desktop`. [iPhone und iPad](../mobile.md) in `apps/mobile/ios`, [Android](../../apps/android/README.md) in `apps/android`. Die nativen Ansichten nutzen die Brücke in `apps/web/src/mobile`. [Watch](../watch.md) in `apps/watch` |
| Aufgaben, Läufe und Werkzeuge | `packages/brain/src/domain/`, `agents/`, `tools/`. Gemeinsame Logik für App und Server |
| Server und Kommandozeile | `apps/server/src/main.ts` startet den Dienst, `app.ts` verbindet Routen, Sync und Dienste. `apps/cli/src/main.ts` ist der CLI-Einstieg |

`packages/*` importiert keine App. `brain` und `sync` verwenden `core` unabhängig voneinander.
Tests zu Core, Sync, Brain und Editor liegen jeweils unter `test/` im Paket, Web-Tests neben dem Code und Browserfälle
in `apps/web/e2e/`. Für die Wahl des Prüflaufs siehe [AGENTS.md](../../AGENTS.md).

## Speichern

1. Eine Änderung geht als Transaktion in Speicher und SQLite-Datei zugleich. Erst danach gilt sie als gespeichert.
2. Scheitert das Schreiben (Platte voll, Datei gesperrt), wird der Store schreibgeschützt, damit Speicher und Datei
   gleich bleiben. `recoverWrites` (`packages/sync/src/writes.ts`) prüft nach 1, 2, 5, 15 und dann alle 30 Sekunden, ob
   die Datei wieder annimmt. Ein Neustart ist nicht nötig. Eine beschädigte Datei wird nicht weiter beschrieben.
3. **App:** Tippen geht weiter; die Eingaben warten im Worker und werden gespeichert, sobald es geht. Ein Hinweis steht
   auf dem Bildschirm. Wird die App vorher geschlossen, fehlen diese wartenden Eingaben. Solange etwas wartet, geht
   kein Echtzeit-Text neu auf: Der ältere Stand des Servers ersetzte sonst das Getippte. Was der Server in dieser Zeit
   über eine schon offene Verbindung bestätigt, wird in derselben Reihenfolge nachgetragen und gilt danach als
   gemeinsame Ausgangsversion.
4. **Server:** Schreiben wird mit 507 abgelehnt, Lesen geht weiter, `/health` meldet `readOnly: true`. Die Geräte
   behalten ihre Änderungen und reichen sie nach.

Das Format ist nur erweiterbar, nie umzudeuten: [data-format.md](../data-format.md).

## Abgleich

Auf dem Server entscheidet der Stempel pro Record, auch bei Löschungen. Hat ein Gerät noch lokale Änderungen,
kann der Client vor dem Senden beide Stände mit der gemeinsamen Ausgangsversion vergleichen. Er führt unter anderem
Text, Blockeigenschaften und Einträge mehrwertiger Felder zusammen. Für offene Seiten gibt es zusätzlich `/collab`.
Die genauen Regeln und Ausnahmen stehen im [Sync-Protokoll](../sync-protocol.md). [Sync-Integrität](../sync-integrity.md)
dokumentiert Prüfungen und Grenzen.

Beim Test am 22. Dezember 2026 mit zwei Browsern und 2.000 Seiten hatten beide Geräte nach Offline-Änderungen,
einem erzwungenen Serverstopp (`kill -9`) und dem Neustart wieder denselben Stand.

## Läufe von Agenten

Ein Auftrag wird ein Lauf (Record), den genau ein Gerät mit einer Frist übernimmt. Vor dem ersten schreibenden Werkzeug
steht ein Nachweis im Record. Daran entscheidet sich, was nach einer Störung geschieht:

| Störung | Folge |
|---|---|
| Neustart, Netz, Überlast, Limit, **noch nichts geschrieben** | wird von selbst wiederholt, mit Pausen |
| dasselbe, aber **schon geschrieben** | bleibt stehen und meldet sich, damit nichts doppelt passiert |
| Anmeldung abgelaufen | Routinen: ein zweiter Versuch; Aufträge: sofort eine Meldung |
| unbekannter Fehler | meldet sich, wiederholt nicht |

Was nach außen wirkt oder löscht, braucht eine Freigabe. Einzelheiten:
[automation-reliability.md](automation-reliability.md), [inbox-contract.md](inbox-contract.md),
[domain-commands.md](domain-commands.md).

## Server starten und beenden

SIGTERM beendet geordnet (`apps/server/src/lifecycle.ts`, höchstens 8 s): laufende Arbeit abgeben, Datei schließen.
Ein unerwarteter Fehler wird protokolliert und beendet den Prozess geordnet, Docker startet ihn neu. Das Protokoll liegt
neben der Datenbank und übersteht Updates. Betrieb: [server.md](../server.md).

## Funktionen finden

Eine neue Funktion ist erst fertig, wenn man sie an ihrem Ort **und** mit ⌘K findet:

- Etwas anlegen: Eintrag in `commands` (`App.tsx`). Er erscheint unter „Create“ und in ⌘K.
- Neuer Reiter in einem Bereich: Zeile in `PLACES` (`apps/web/src/shell/quickCommands.ts`).
- Neue Einstellung: `keywords` beim Abschnitt; was nur mit KI sichtbar ist, in `aiKeywords`.
- Neuer Bereich: `shell/sidebarNav.ts`, Hintergrund im Vorschlag [ADR 0019](../adr/0019-workspace-navigation.md).

## Bekannte Grenzen

- Offene Risiken der Automationen stehen in [automation-reliability.md](automation-reliability.md#offene-risiken).
- Bei einem Wechsel des Store-Tabs kann eine bereits ausgeführte Aktion erneut ankommen, falls ihre Antwort
  verloren ging. `leader.ts` beschreibt den Unterschied zwischen wiederholbaren Editor-Updates und Befehlen wie dem Anlegen einer Seite.

## Betrieb, Entscheidungen und Planung

- [Objekte und Verbindungen](object-relations.md) und [Ausführung auf Geräten](device-runtime.md) ergänzen die Implementierungsübersicht.
- [ADRs](../adr/README.md) halten Entscheidungen und deren Status fest. Frühere Prüfberichte liegen in `docs/reviews/`.
- [Zielstruktur](target-structure.md) und [Migrationsvorschlag](task-project-migration.md) enthalten auch geplante Schritte.
- [Teams, Feldrechte, Verbindungen und Organisationswechsel](team-access-design.md) ist ein Entwurf mit offenen Entscheidungen.
