# Sprechen mit dem Hauptagenten

## Am Rechner seit 02.01.2027

Bei aktiver KI und eingerichtetem Modell öffnet ⌘⇧Leertaste bzw. Strg+Umschalt+Leertaste das Hauptgespräch in Based.
Die Spracherkennung folgt derselben Wahl wie „Dictate“. Beim ersten Mal erklärt Based, wo die Aufnahme verarbeitet wird.
„Start talking“ startet das Mikrofon. Erneutes Drücken der Taste oder „Send voice message“ sendet nur den bestätigten Text.
Der Entwurf und seine Anhänge bleiben separat. Esc, Schließen und ein verborgener Tab verwerfen die laufende Aufnahme.

Von der fertigen Antwort auf genau diese Nachricht liest Based die Kurzfassung mit einer lokalen Stimme vor.
Fehlt eine solche Stimme für die gewählte Sprache, bleibt die Antwort im Gespräch lesbar. Esc oder die Taste beendet die Ausgabe.
Die Nachricht bleibt im Verlauf. Die Taste funktioniert innerhalb von Based. Freisprechen, Hineinreden und die Uhr sind offen.
[Oberfläche](../apps/web/src/chat/useAgentVoice.tsx) · [Browsertests mit simulierter Sprache](../apps/web/e2e/agent-button.spec.ts)

![Entwurf: Anruf starten, Based hört zu, Based spricht](design/screens/voice-call-draft.png)

## Was entstehen soll

- Reden wie am Telefon, im gewöhnlichen Chat: Gesagtes und Antworten stehen als Nachrichten im selben Gespräch, Tippen
  geht daneben weiter. Unten eine Leiste mit Einstellungen, großem Knopf, Lautsprecher und Schließen.
- Hineinreden oder ein Tipp auf den großen Knopf unterbricht die Antwort.
- Auch auf der Apple Watch.
- Ein kleiner, selbst gehosteter Server muss reichen (wenig Speicher, wenig Rechenzeit).

## Entschieden

- iPhone, Android und Mac hören und sprechen selbst. Der Server hört nur für die Uhr zu; sprechen soll die Uhr selbst.
- Die Erkennung am Server lädt nur während eines Anrufs.
- Die Uhr schickt jeden Satz einzeln per HTTPS und holt die Antwort ab. Eine Dauerverbindung hält watchOS nach Berichten
  im Entwicklerforum nicht zuverlässig.
- Kein eigener Verlauf: Der Anruf nutzt das durchgehende Gespräch mit dem Main Agent (PR 540).

## Gemessen

Kleiner Server mit 2 Kernen, ohne Grafikkarte, Satz von 4,3 Sekunden mit künstlicher Stimme:

| Teil | Dauer | Speicher |
| --- | --- | --- |
| Zuhören, Parakeet v3 int8 (1 Kern) | 0,31 s, Laden 2 s | 0,93 GB |
| Zuhören, Whisper base | 1,62 s | 0,28 GB |
| Sprechen, Piper | 0,20 s | 0,34 GB |

Der erste Satz einer Antwort kam bei laufendem Prozess nach 0,9 s (Haiku) und 1,2 s (Sonnet), bei neuem Prozess rund
0,5 s später. Die Pause liegt damit bei ungefähr 2 Sekunden, ohne Netz und ohne Werkzeuge des Agenten.

## Was `call.ts` kann

`VoiceCall` weiß, wer dran ist (`listening`, `thinking`, `speaking`, `ended`). Es spricht Satz für Satz, während die
Antwort noch entsteht, lässt Datum, Zahl und Abkürzung im Satz, überhört Husten und die eigene Stimme aus dem
Lautsprecher und hält beim Unterbrechen die laufende Antwort an. Gerät und Netz kommen über `CallPorts` hinein.

## Offen

1. PR 531 (Diktieren) und PR 540 (durchgehendes Gespräch) auf main.
2. Leiste unter dem Schreibfeld, danach iPhone, Android und Mac mit Hören und Sprechen.
3. Zuhören am Server für die Uhr und der Anruf in der Watch-App.
4. Vermerken, wo die Stimme aufgehört hat, wenn jemand unterbricht.
5. Prüfen mit echter Stimme an jedem Gerät, vor allem Echo über den Lautsprecher.
