<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->

# Based · Architektur im Überblick

Stand: 22. 12. 2026. Diese Seite sagt, welcher Teil wofür zuständig ist, was bei Störungen passiert und wo die Regeln im
Einzelnen stehen. Wer etwas ändert, liest zuerst hier und dann das verlinkte Dokument.

## Teile

| Teil | Aufgabe |
|---|---|
| `packages/core` | Datenmodell und `WorkspaceStore`: Seiten, Blöcke, Datenbanken, Ansichten. Kennt weder Netz noch Oberfläche |
| `packages/sync` | Abgleich, Freigaben, SQLite-Treiber, Erholung nach Schreibfehlern |
| `packages/brain` | Agenten, Läufe, Routinen, Aufgaben, Eingang, Werkzeuge. Läuft unverändert in App und Server |
| `packages/editor`, `database-ui`, `ui`, `design-tokens` | Oberfläche, Bausteine, Werte |
| `apps/web` | die App. Der Store lebt in einem Worker; Fenster und Tabs sprechen mit ihm über `StoreClient` |
| `apps/desktop`, `apps/mobile`, `apps/watch` | Hüllen um dieselbe Web-App und die Uhr |
| `apps/server` | Abgleich für alle Geräte, Mail, Kalender, Routinen und Läufe ohne offene App, MCP |

Abhängigkeiten zeigen nur nach unten: `apps` → `brain`, `sync`, `editor`, `database-ui` → `core`. `core` hängt von keinem
anderen Paket ab, `brain` und `sync` kennen einander nicht.

## Speichern

1. Eine Änderung geht als Transaktion in Speicher und SQLite-Datei zugleich. Erst danach gilt sie als gespeichert.
2. Scheitert das Schreiben (Platte voll, Datei gesperrt), wird der Store schreibgeschützt, damit Speicher und Datei
   gleich bleiben. `recoverWrites` (`packages/sync/src/writes.ts`) prüft nach 1, 2, 5, 15 und dann alle 30 Sekunden, ob
   die Datei wieder annimmt. Ein Neustart ist nicht nötig. Eine beschädigte Datei wird nicht weiter beschrieben.
3. **App:** Tippen geht weiter; die Eingaben warten im Worker und werden gespeichert, sobald es geht. Ein Hinweis steht
   auf dem Bildschirm. Wird die App vorher geschlossen, fehlen diese wartenden Eingaben.
4. **Server:** Schreiben wird mit 507 abgelehnt, Lesen geht weiter, `/health` meldet `readOnly: true`. Die Geräte
   behalten ihre Änderungen und reichen sie nach.

Das Format ist nur erweiterbar, nie umzudeuten: [data-format.md](../data-format.md).

## Abgleich

Jeder Record trägt einen Zeitstempel; der jüngste gewinnt, Löschungen sind ebenfalls gestempelt. Jedes Gerät hat alles
Eigene lokal und arbeitet offline weiter. Text in offenen Seiten geht zusätzlich in Echtzeit über `/collab`.
Regeln: [sync-protocol.md](../sync-protocol.md), Befunde und Grenzen: [sync-integrity.md](../sync-integrity.md).

Geprüft am 22. 12. 2026 mit zwei Browsern, 2.000 Seiten und einem echten Server: ein Gerät offline, dann der Server mit
`kill -9` beendet, auf beiden Geräten weitergeschrieben, Server neu gestartet. Danach hatten beide denselben Stand.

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
- Neuer Bereich: `shell/sidebarNav.ts`, Regeln in [ADR 0019](../adr/0019-workspace-navigation.md).

Objekte und ihre Verbindungen: [object-relations.md](object-relations.md).

## Bekannte Grenzen

- Offene Risiken der Automationen stehen in [automation-reliability.md](automation-reliability.md#offene-risiken).
- Seitenkommentare gehören zur ganzen Seite, nicht zu einer Textstelle. Bearbeiten, Löschen und Erledigen fehlen.
- Kommentare von Gästen erscheinen an der Seite, aber noch nicht im Eingang.

## Weitere Dokumente

[target-structure.md](target-structure.md) (Bereiche), [task-project-migration.md](task-project-migration.md),
[device-runtime.md](device-runtime.md), Entscheidungen in [docs/adr](../adr/README.md).
