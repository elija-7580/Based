<!-- SPDX-License-Identifier: AGPL-3.0-or-later
SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich -->
# Hinweise an Task A

- D1, Basis 5b60cbfa, Cloud. In `apps/server/test/mail-imap.test.ts:220` kam für die .invalid-Adresse im frischen Checkout im Fehlerfall „imap:timeout“ statt „imap:host“. Mit `RES_OPTIONS="timeout:1 attempts:1"` waren alle fünf Tests grün. Bitte erwägen, den DNS-Fehler im Test deterministisch auszulösen.
- Ebenfalls Basis. `apps/server/test/chatgpt.test.ts:68` findet trotz Fall „missing“ das Codex-Programm aus dem Pfad. `apps/server/test/plan-usage.test.ts:57,85` reagiert auf das geerbte CODEX_HOME. Testlauf mit reinem Node-/Systempfad und ohne geerbtes CODEX_HOME grün. Bitte die Testumgebung von der Anmeldung des Benutzers trennen. Keine Tests, Serverdateien oder Budgets geändert.
- D3 · `packages/brain/src/home/model.ts` liefert über `ArcCard.detail` den Text aus `RunData.result`, `apps/web/src/worker/agents.ts` kennt `retryRun`. Bitte in der Automation-Übergabe den verlässlichen Fehlergrund, Wiederholbarkeit und vor allem den Zustand für „Schließen bestätigen“ samt Befehl zum Bestätigen nennen, falls verfügbar. Auf Home ist „Done“ aktuell eine lokale Ablage und keine Bestätigung eines Laufabschlusses.
