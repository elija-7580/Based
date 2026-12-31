# Abnahme des Chatverlaufs

Für #802 und #859 wird derselbe Weg vor und nach jeder Integration mit einem leeren Testprofil geprüft.
Der Ausgangsstand ist `859dd6c2fbab32bf3c149a0b9179b11b9cc8e520`.
Der [vollständige Lauf](https://github.com/elija-7580/Based/actions/runs/52596175653) und
[Based Next 0.1.751](https://github.com/elija-7580/Based/releases/tag/next-0.1.751) gehören zu diesem Stand.
Die neue Spec ist in diesem Lauf noch nicht enthalten.

## Webvergleich

```sh
BASED_E2E_PORT=48492 ci/typecheck/run-ts.sh --fast --e2e-area chat-journey
BASED_SCREENSHOTS=1 BASED_E2E_PORT=48492 pnpm --filter @based/web exec playwright test chat-journey --trace off --output="test-results/$(git rev-parse --short HEAD)"
```

Der [Vorher-Lauf](https://github.com/elija-7580/Based/actions/runs/52612220959) auf `43084c6b`
prüft denselben Weg mit denselben Beispieldaten ohne die neue Erwartung an den Kontextchip aus #861.
Ab `a91a1b0e` muss der offene Chat in der Projektübersicht „Projects“ als aktiven Kontext anzeigen.
Die Bilder aus dem ersten Lauf vor dem nächsten Lauf außerhalb des Checkouts sichern. Gleiche Fenstergröße, Zoom, Fokus, Scrollposition und Darstellung
vergleichen. Bilder entstehen nur auf Wunsch in Chromium. Vor dem Teilen einzeln auf fremde Inhalte prüfen.

| Webansicht | Eingabe | Prüfpunkte |
| --- | --- | --- |
| 900 × 600, 1119 × 820, 1120 × 820, 1280 × 820, 1728 × 1000 | Tastatur, reduzierte Bewegung | Home, Hauptgespräch, Panel, Projects, Projektchat, Ergebnis und Zurück |
| 390 × 844 | Touch und Tastatur, reduzierte Bewegung | Home, Hauptgespräch im Vollbild, Projects, Projektchat, Ergebnis und Zurück |

Im PR läuft der Weg hell in Chromium und dunkel in WebKit. Der vollständige Lauf prüft beide Darstellungen
je Browser. Der schmale Webtest belegt weder eine Simulatorprüfung noch einen Test auf einem Telefon.

Das Skript beantwortet die Frage nach dem Termin mit Freitag. Der ungesendete Text bleibt beim Hauptgespräch.
„Studio review“ muss mit leerer Eingabe beginnen. Nur die Frage nach dem Cover darf einen Auftrag auslösen.
Geprüft werden das sichtbare Ergebnis, die Rückkehr zur Projektliste und genau ein abgeschlossener Auftrag
mit der ID von „Studio review“. „Studio archive“ darf keinen Auftrag erhalten.

## Integrationsreihenfolge und ergänzende Prüfungen

| Schritt | Abnahmekriterium | Befund am Ausgangsstand und Nachtest |
| --- | --- | --- |
| A · Navigation | Titel, Auswahl, Kontextchip und Modellhinweis stimmen auch nach Zurück und Vorwärts überein. | `#team-projects` liefert „Agents“ und `list_team`. Mit offenem Panel Projects → Agents → Projekt → Zurück prüfen. Bestehende Pins und Suche ohne KI separat prüfen. |
| B und C · Zuordnung | Vor dem Senden stimmen Projekt-ID, Empfänger und gegebenenfalls Zielauftrag überein. Eine Rückfrage setzt genau diesen Auftrag fort. | Zwei gleichnamige Projekte mit verschiedenen IDs anlegen. Je einen Auftrag starten, nur im ersten „Und warum?“ fragen. Status und Ergebnis müssen beim richtigen Projekt bleiben. |
| C · Ergebnis und Wiederanlauf | Die Ansicht zeigt Frage, Fortschritt, Rückfrage und Ergebnis auch bei eigener Projektleitung ohne zugeordnete Aufgabe. | Am Ausgangsstand zeigt dieser Lauf nur einen Statuslink. Mit und ohne Leitung prüfen. Einen Lauf abbrechen, verspätete Antwort zustellen und neu starten. Eine Freigabe mit Testanbieter darf genau eine Wirkung haben. |
| B · Eingabe | Nur ein aktives Feld für dasselbe Gespräch. Vergrößern und Andocken behalten Entwurf, Fokus, Quellen, Modell, Rechte und Anhänge. | Home und Panel können am Ausgangsstand beide Eingaben zeigen. Bild und Dokument mit Beispieldaten, laufende Antwort, Wechsel per Tastatur und inkompatibles Modell prüfen. Bei Fehler bleibt der Entwurf erhalten. |
| Übergabe | Wiederanlauf führt weder zu erneutem Versand noch zu doppelter Zustimmung. | Zwei isolierte Clients mit Testkonten verwenden. Verbindungsabbruch nach Annahme simulieren und nach dem Wiederverbinden dieselbe ID und Anzahl prüfen. |

A zuerst prüfen. Den gemeinsamen Vertrag vor der Integration von B und C abgleichen.
Wenn die Eingabe die neue Laufzeit benötigt, C vor B integrieren. Nach jedem Schritt den gemeinsamen Weg
wiederholen. Status und Auftragslogik getrennt prüfen. Der Weg mit dem regelbasierten Planer allein deckt
keine eigenständige Projektleitung, externe Wirkung oder echte Geräteübergabe ab.

## Sprache und Auslieferung

- Diktat mit bestehendem Entwurf starten, A stoppen, Verarbeitung abbrechen, B starten.
  Ein verspätetes Ergebnis von A darf nichts ändern. Nur B erscheint einmal, nichts wird gesendet.
- Meeting-Erkennung mit einer einzelnen Sprachnotiz, einem Browser mit Mikrofonzugriff und einem
  bestätigten Gespräch getrennt prüfen. Kein doppelter Hinweis während einer Aufnahme.
- Aufnahmeleiste auf Start, Pause, Abbruch, Ende und Wiederkehr prüfen. Bei Abbruch bleibt der Entwurf erhalten.
- Je Prüfstand PR-Head, Browserjobs, Merge-Commit, vollständigen Lauf auf `main`
  (`ci-logs`, `ts/status.txt`, „Umfang: voll“) und veröffentlichtes Mac-Artefakt mit Zielcommit festhalten.
  Simulator, echte Geräte, Mikrofon und Meeting jeweils mit eigenem Ergebnis ausweisen.

## Gemeinsame Wiederholungsprüfung für #802

Für Ausgangsstand und Kandidat denselben Befehlssatz, leere Profile, dieselben Gerätegrößen und
denselben Rechner verwenden. Commit und lokale Änderungen vor jedem Durchgang protokollieren.

```sh
git rev-parse HEAD
git status --short
pnpm --filter @based/server exec vitest run test/workday-handoff.test.ts
pnpm --filter @based/web exec vitest run src/screens/homeReview.test.tsx src/components/workdayComposer.test.tsx
node --test --test-name-pattern Dauertest ci/release.test.mjs
BASED_E2E_PORT=48806 ci/typecheck/run-ts.sh --fast --e2e-area 'chat-journey|daily-home|home-assign-approve|composer-draft|chat-mail-approval'
BASED_E2E_PORT=48806 ci/typecheck/run-ts.sh --e2e
node ci/deps-audit.mjs
```

Der Servertest unterbricht die Planung nach einer gespeicherten Antwort und verwirft die
Bestätigung einer bereits übernommenen Freigabe. Zwei gleichnamige Projekte müssen auf beiden
SQLite-Clients und dem Server getrennt bleiben. Beide Datenformate durchlaufen die echten
Sync-Routen im Prozess. Nur der Testpostausgang darf eine Nachricht enthalten.

Auf Daily Home müssen die heutige Aufgabe, eine beantwortbare Rückfrage und der Fortschritt
im Projekt zusammen mit dem Hinweis auf die ausgefallene Mailquelle sichtbar bleiben.
Der Komponententest prüft getrennte Eingaben mit simuliertem Diktat und Testdateien.
Für die gemeinsame Abnahme zusätzlich einen Auftrag mit Foto und PDF vom Panel bis zum
Projektergebnis verfolgen. Auf Home Prioritäten, Entscheidung, Projektfortschritt und die
ausgefallene Quelle prüfen. Die Antwort vom zweiten Gerät, den Netzabbruch und den Neustart des Workers
auf zwei verbundenen Testclients wiederholen. Getrennte Teilprüfungen reichen dafür nicht aus.

### Dauertest im isolierten Container

Einen unveränderlichen Export des zu prüfenden Commits ohne private Dateien vorbereiten.
Im Export die zum Linux-Container passenden Abhängigkeiten aus dem Lockfile installieren.
Den vollständigen Commit aus dem Quell-Checkout als `REV` setzen und vor dem Start mit dem
Export abgleichen. Im Export mit Bash ausführen. Die Belege bleiben außerhalb des Mounts.

```bash
set -euo pipefail
export BASED_SOAK_REVISION="${REV:?full commit required}"
out=$(mktemp -d)
echo "$out"
check_day() {
  local name=$1 id
  shift
  id=$(scripts/automation-day.sh "$@")
  printf '%s\n' "$id" > "$out/$name.id"
  node ci/automation-day.mjs "$REV" "$id" "$@" > "$out/$name.json"
}
check_day simulation --simulate
check_day pilot --pilot
check_day day
```

`docker logs -f <ID>` zeigt den Fortschritt. Der Prüfer wartet auf das Ende des Containers.
Bei unterbrochener Beobachtung denselben Prüfer mit der gespeicherten ID und demselben Modus
erneut aufrufen. Das JSON enthält auch bei fehlgeschlagener Prüfung den Container-Exitcode,
Start, Ende und die ursprünglichen Prüfpunkte, sofern Docker sie liefern konnte.
Nur ein erfolgreicher Prüferlauf ohne Option zählt als Tag. Er verlangt 24 vollständige
Runden in mindestens 86.400.000 ms, je 24 Auslösungen aus allen sieben Quellen, 168 Ergebnisse,
Aufrufe und MCP-Nachweise und keinen Versand. Die Zuordnung zu eindeutigen IDs prüft
`apps/server/test/automation-day.ts` während des Laufs. Bei Änderungen am geprüften Code
den Nachweis am neuen Stand wiederholen. Teilläufe werden nie addiert.
