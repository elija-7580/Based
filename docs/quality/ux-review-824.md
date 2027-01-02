# Google Drive und Docs mit einer Anmeldung verbinden

Verglichen mit `a822881ba` am 1. Januar 2027. In beiden Fällen läuft ein lokaler Testserver mit Beispieldaten. In **Settings → Connections → Google Workspace tools** sind nur Drive und Docs ausgewählt. **Use on all my devices** ist eingeschaltet. Die Bilder zeigen den Zustand vor dem Öffnen von Google.

| Chromium | Vorher | Nachher |
| --- | --- | --- |
| 1280 × 820, hell | [Manuelle Registrierung](../design/screens/archive/ux-824/before-light-1280.png) | [Anmeldung](../design/screens/archive/ux-824/after-light-1280.png) |
| 375 × 812, dunkel | [Manuelle Registrierung](../design/screens/archive/ux-824/before-dark-375.png) | [Anmeldung](../design/screens/archive/ux-824/after-dark-375.png) |

**P1 · Behoben.** Bei zwei ausgewählten Diensten fragte der Dialog nach einem eigenen Google-Client. Der alternative Serverweg führte über ein Gmail-Postfach. Mit der Registrierung am Server reicht jetzt ein Klick auf **Sign in with Google**. Der Hinweis über dem Knopf erklärt, dass kein Postfach verbunden wird. Die Zugriffsrechte stehen bei den Diensten. Agenten bleiben ausgeschaltet.

Der [Browser-Test](../../apps/web/e2e/google-kalender.spec.ts) prüft mit simuliertem Google, dass bei unvollständiger Zustimmung keine Verbindung entsteht. Beim zweiten Versuch bleibt die Auswahl erhalten. Nach vollständiger Zustimmung gibt es zwei Verbindungen und kein Postfach. Der [Server-Test](../../apps/server/test/google-workspace-login.test.ts) prüft unter anderem die Trennung von Gmail und Workspace.

## Feinschliff · Kopfzeile beim Scrollen in Connections

**P2 · Offen.** Bei 375 × 812 die geöffnete Auswahl mittig ins Fenster scrollen. Unter dem Titel sind in beiden Ständen Teile des vorigen Texts sichtbar. Im neuen Stand fällt die Beschreibung genau hinter den Titel. Die Auswahl und die Anmeldeschaltfläche bleiben bedienbar. Den Hintergrund der mobilen Kopfzeile beim Scrollen in beiden Themes separat prüfen.

**Checkliste** · Geprüft wurden 900 × 600, 1280 × 820, 1728 × 1000 und 375 × 812 in beiden Themes. Die technische Eingabe beim gemeinsamen Anmelden entfällt. Offen bleiben die Kopfzeile, die echte Google-Freigabe und native Mobilgeräte.
