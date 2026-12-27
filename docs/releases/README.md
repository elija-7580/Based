# Eine Version von Based Notes veröffentlichen

„Based Notes“ ist die App für alle: eine Version für die Mac-App und das Server-Image zugleich, geprüft und nur von Hand
veröffentlicht. „Based Next“ entsteht weiter bei jedem Push auf `main` und hat damit nichts zu tun.

## Ablauf

1. In [`RELEASE_NOTES.md`](RELEASE_NOTES.md) oben einen Abschnitt `## <Version>` schreiben (höchstens 8 Zeilen, englisch) und
   auf `main` bringen. Dieser Text steht im Update-Dialog und auf der Release-Seite.
2. Den Commit wählen: der Lauf „Merge-Check“ muss dort grün sein, sonst bricht `release.yml` ab (`ci/release-check.mjs`).
3. **Probelauf:** GitHub → Actions → **Release** → Run workflow, `version` eintragen, `publish` aus. Das baut, signiert,
   notarisiert und prüft alles; nichts geht hinaus. Die DMG liegt 14 Tage als Artefakt `mac` am Lauf: installieren, ansehen.
4. **Veröffentlichen:** derselbe Lauf mit `publish`. Ab dem letzten Schritt bieten installierte Kopien das Update an.
5. Prüfen: DMG von der Release-Seite öffnen, Settings → About zeigt die Version, das Server-Paket auf einem leeren Rechner
   starten.

Versionen steigen immer. **Zurück geht es nur nach vorn:** ein Fehler wird mit einer höheren Version behoben, weil der
Updater keine kleinere nimmt. Bis dahin lässt sich das Update anhalten, indem `latest.json` aus dem Release
`stable-latest` gelöscht wird. Server gehen mit `./upgrade.sh <ältere Version>` zurück, solange die Datenbank dazwischen nicht
umgestellt wurde; sonst mit der Kopie, die `upgrade.sh` vorher angelegt hat.

## Was entsteht

| Wo | Was |
|---|---|
| Release `stable-v<Version>` | `Based-Notes.dmg`, Update-Paket mit Signatur, `based-server-<Version>.tar.gz` mit Prüfsumme |
| Release `stable-latest` | `latest.json` für den Updater, `Based-Notes.dmg` unter festem Namen |
| `ghcr.io/elija-7580/based-server:<Version>` | Server-Image für amd64 und arm64 |

Das Server-Image enthält keine Programme von KI-Anbietern (Claude Code, Codex und andere): sie gehören den Anbietern, jeder
holt sie sich mit `based-clis` selbst. Geprüft wird das Image vor dem Veröffentlichen mit `deploy/smoke-test.sh` (Start, eine
Seite anlegen, sichern, zurückspielen, aktualisieren); bei Änderungen an `deploy/` läuft das auch im Pull Request
(`server-image.yml`).

**Claude-Abo (Entscheidung Elijá, 27.12.2026):** Based Notes bietet keine Claude-Anmeldung an und nimmt keinen Claude-Abo-Token
entgegen, weder in der App noch im Server-Paket (Kanal `stable`, `claudeSignInFor` in `apps/server/src/plan-backend.ts`). Jeder
meldet sein eigenes Claude Code im Terminal an oder trägt einen API-Key ein. Grund: [Anthropics Regeln](https://code.claude.com/docs/en/legal-and-compliance)
für andere Apps. Based Next und selbst gebaute Server sind unverändert.

## Einmal einrichten

- Die Secrets für Signatur und Notarisierung sind dieselben wie bei Based Next ([`docs/desktop.md`](../desktop.md)). Ohne sie bricht
  der Lauf ab, statt eine unsignierte App auszugeben.
- **Nach dem ersten Veröffentlichen das Server-Image öffentlich schalten:** GitHub → Profil → Packages → `based-server` →
  Package settings → Change visibility → Public. Neue Pakete sind dort privat; ohne diesen Schritt kann niemand das Image
  laden. Öffentlich lässt es sich nicht mehr auf privat stellen.
