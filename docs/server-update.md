# Eigenen Server aus der Mac-App aktualisieren

Gibt es für den verbundenen Server einen neueren, voll geprüften Stand, bietet die Mac-App ihn an: nach ihrer eigenen
Suche nach Updates, unter Settings → **Sync & server** und unter About → **Updates**. Ein Klick, eine Bestätigung mit alter
und neuer Version, den Rest macht der Server. Auf dem Mac braucht es dafür weder Repo noch Node oder pnpm.

![Angebot unter Sync & server](design/screens/server-update/offer-light.png)

## Einmalig einrichten

1. **Pakete freigeben** (wer das Repo verwaltet): In GitHub unter Settings → Secrets and variables → Actions → Variables
   `BASED_SERVER_PACKAGES` mit dem Wert `true` anlegen. Erst dann entstehen Pakete. Quelle und gebaute Web-App sind damit
   für alle ladbar (Vorabversion `server-latest`). Ein neues Geheimnis braucht es nicht, signiert wird mit
   `TAURI_SIGNING_PRIVATE_KEY`, dem Schlüssel des App-Updaters.
2. **Ziel eintragen** in `~/.config/based/update.env`, dieselbe Datei wie für `scripts/update.sh`
   ([Anleitung](../deploy/README.md#updating)):

   ```bash
   BASED_UPDATE_HOST=my-server          # ssh-Ziel: root oder ein Nutzer mit sudo ohne Passwort
   BASED_UPDATE_DIR=/opt/based-server   # Ordner mit docker-compose.yml, .env und src/
   ```

   Die Datei muss dem eigenen Nutzer gehören und darf für andere nicht beschreibbar sein (`chmod 600`).
3. **Zugang prüfen:** `ssh my-server true` läuft im Terminal ohne Rückfrage durch. Damit ist auch der Schlüssel des Servers bekannt.

## Was geschieht

| Schritt in der App | Auf dem Server (`deploy/update-server.sh`) |
|---|---|
| Sending the new version (Based so lange offen lassen) | Paket kommt an, Prüfsummen und laufender Stand werden noch einmal verglichen |
| Saving your data | geprüfte Sicherung nach `/root/based-pre-update-…` |
| Preparing / Building the new version | neue Quelle neben der alten, Image wird gebaut, der alte Server läuft weiter |
| Restarting and checking | Neustart, Prüfung von Health, MCP und Daten, Tausch der Web-App, sonst alles zurück auf den alten Stand |
| Finishing up | Aufräumen |

**Beim Senden muss Based offen bleiben.** Endet die App vorher oder reißt die Verbindung ab, hört die Übertragung auf, und auf
dem Server ändert sich nichts: Das Update beginnt dort erst, wenn das ganze Paket angekommen und geprüft ist. Beim nächsten
Öffnen sagt die App, dass nichts begonnen hat, und bietet das Update wieder an. „Install and Restart“ für die App wartet,
solange wirklich übertragen wird. Bevor die App „nichts begonnen“ meldet, fragt sie ein zweites Mal: Der Server prüft ein angekommenes
Paket vielleicht noch.

Danach läuft der Auftrag losgelöst von der Verbindung. Die App darf schließen, der Mac schlafen, das Netz wegfallen: Beim nächsten
Öffnen fragt sie den Server nach dem wahren Stand. Während des Neustarts steht am Sync „Server updating“ statt „Offline“.
Bricht der Server selbst mitten im Update ab, zeigt die App „Interrupted“. Ein neuer Versuch stellt zuerst den alten Stand her; Zeile und Rückfrage sagen das.
Das gilt auch, wenn nach einem Fehler der alte Server wieder läuft, sich seine Web-App aber nicht zurücklegen ließ: Die Sicherung
bleibt liegen, und der nächste Versuch holt es nach. Zurück kommt genau das, was vorher im Web-Ordner lag, auch wenn er leer war
oder nur andere Dateien hielt. Passt die Sicherung nicht zur Inhaltsliste von vor dem Tausch, ändert das Update dort nichts und
bleibt unterbrochen. Den Weg von Hand nennt `update.log`.
Zurück auf die vorige Version geht es weiter mit `scripts/update.sh rollback-server`.

## Warum so

- **Quelle:** ein Paket aus der CI (`.github/workflows/server-package.yml`), nur von Ständen auf main mit vollem grünem Lauf
  (`ci/next-check.mjs`) und nie älter als das letzte. Der Schritt, der signiert, packt die Quelle selbst aus dem Commit und
  führt dabei keinen Code aus Paketen aus. Die Beschreibung nennt alle Vorfahren: Nur ein Server, dessen Commit
  darunter ist, gilt als älter. Ein neuerer Stand oder ein eigener Bau bekommt kein Angebot.
- **Echtheit:** Die App prüft die Signatur gegen ihren eingebauten Schlüssel und die SHA-256 beider Archive, bevor etwas den
  Mac verlässt. Der Server prüft die Summen noch einmal, in einem Ordner, der root gehört.
- **Der richtige Server:** Angeboten wird nur, wenn der Server hinter ssh denselben letzten Start kennt wie der, mit dem die
  App verbunden ist.
- **Zugang:** der vorhandene ssh-Zugang. Kein neuer Endpunkt am Server, kein Docker-Socket und kein root für einen Container.
  ssh fragt nie nach einem Passwort und nimmt keinen unbekannten Host-Schlüssel an. Der Befehl ist ein fester Text; Ordner, Commit
  und Summen reisen als Datei und werden auf beiden Seiten geprüft.
- **Auslöser:** nur die Bestätigung in der Mac-App. Server, MCP, Kommandozeile und Agentenwerkzeuge kennen die Funktion nicht. Wer auf
  dem Mac Programme als derselbe Nutzer starten darf, kommt über dessen ssh-Zugang auch ohne Based an den Server.
- **Eins zur Zeit:** `update-server.sh` sperrt den Ordner. Ein zweites Update, auch von `scripts/update.sh`, wird abgewiesen.

## Grenzen

- Nur die Mac-App. Web, iPhone und Android zeigen nichts an. Ohne `update.env` bleibt auch die Mac-App still.
- Nur Server, die aus der Quelle gebaut werden (Ordner mit `src/`). Eine Installation aus dem fertigen Paket aktualisiert
  `./upgrade.sh` ([Anleitung](../deploy/release/README.md)); die App sagt das.
- Ein ssh-Alias mit `RemoteCommand` geht nicht: ssh nimmt dann keinen eigenen Befehl an. Für das Update einen Alias ohne eintragen.
- Kennt die App das Sync-Protokoll der neuen Version nicht, verlangt sie zuerst ihr eigenes Update.
- Die stille Suche verbindet sich nur, wenn es ein anderes Paket gibt als den zuletzt gesehenen Stand, und fragt nach „Later“ einen Tag nicht.

Tests: `apps/desktop/test/server-update.test.mjs` und `server-update-script.test.mjs` (ssh und docker nachgestellt),
`ci/server-package.test.mjs`, `apps/web/src/desktop/serverUpdate.test.ts`, `apps/web/e2e/server-update.spec.ts`.
