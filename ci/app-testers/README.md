# KI-Tester für die Apps

Claude-Agenten bedienen je ein Android- oder iOS-Gerät auf GitHub Actions, spielen dabei eine Person (`personas.json`) und
schreiben auf, wo es hakt, mit Bildschirmfotos. Sie ergänzen die festen Bedientests (`apps/android/ui-test.sh`,
`apps/mobile/ios/ui-test.sh`): Diese prüfen, was wir kennen, die Agenten suchen, woran niemand gedacht hat.

Die Werkzeuge kommen aus [mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) (MIT, Pierre Raffalli).
Der Workflow holt sie zur Laufzeit an genau dem Commit, der dort als `TOOLS` steht. Hier liegen nur unsere Rollen und
der Auftrag. Wer den Commit ändert, liest vorher den Unterschied: Dieser Code läuft neben dem Claude-Zugang.

## Starten

Actions → app-testers → Run workflow. Die Felder `android` und `ios` nehmen Rollen mit Komma, `none` lässt die Plattform aus.
Der Lauf startet nur von Hand, weil er das Claude-Kontingent und für iOS die knappen Mac-Rechner braucht.

Ohne das Secret `CLAUDE_CODE_OAUTH_TOKEN` läuft eine Probe ohne Modell: Android bedient ein Roboter, iOS prüft Bild und Tippen.

## Zugang

`claude setup-token` am eigenen Rechner gibt einen Zugang für ein Jahr aus. Er gehört als Secret `CLAUDE_CODE_OAUTH_TOKEN` in
Settings → Secrets and variables → Actions, nirgends sonst hin. Er zählt auf das Abo dessen, der ihn anlegt.

## Was öffentlich wird

Das Repository ist öffentlich, also auch die Berichte und Bilder: am Lauf und auf dem Branch `ci-logs` unter
`app-testers/<rolle>` (andere Branches: `branch-<name>/app-testers/<rolle>`). Deshalb nur die frisch installierte App ohne
Server, ohne Konto, mit erfundenen Inhalten. Den Zugang sieht nur der Schritt mit dem Agenten; dessen Befehle bekommen ihn
nicht (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`), und steht er doch in einer Datei, wird nichts hochgeladen.

## Befunde

Ein Bericht ist ein Hinweis, kein Beweis. Vor dem Beheben das Bild ansehen und den Schritt nachstellen.
