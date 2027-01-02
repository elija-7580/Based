# Das Gespräch mit dem Hauptagenten

Stand 28. 12. 2026. Elijá: „Eigentlich möchte ich, dass der Main Agent funktioniert wie ein GPT-Dot oder Claude Duet.
Aber halt Open Source und mit den eigenen Agents und mit dem eigenen privaten Kontext.“ Schritt 1 davon: **ein**
Gespräch, das auf jedem Gerät weitergeht, und Arbeit, die daneben läuft. Ansicht: Chat → „Main agent“ (`#chat/main`), auch
im Panel (⌘J).

- **Direkt in der Ansicht** (`apps/web/src/chat/AgentButton.tsx`, 02.01.2027). Auf Home geht das Zeichen in der Eingabe am Fuß auf.
  Dort bekommt das Gespräch seine eigene Zeile. Projekte und Termine bleiben erreichbar. In anderen Bereichen sitzt es
  am unteren Rand der aktiven Spalte. „Ask“ öffnet das Gespräch. Eine angebotene zweite Aktion startet direkt,
  z. B. „Draft reply“ für die offene Mail. Über die Kopfzeile geht es ins Seitenpanel oder in die Vollansicht.
  Rechtsklick oder „More“ → „Hide main agent“ blendet das Zeichen auf diesem Gerät aus. Settings → Agents zeigt es wieder.
  Die [Sprachtaste](voice-call.md) funktioniert auch bei ausgeblendetem Zeichen. Was der Agent sehen darf,
  steht am Textfeld oder auf Home neben dem Namen im Kopf des Gesprächs. Der Kontext lässt sich abwählen
  und geht sonst mit der Nachricht mit (`chat/viewContext.ts`). Die eigenen
  Felder unter Tasks → Requests und auf der Projektseite (am Rechner) sind dafür weg; Requests bleibt als Liste. Ein Auftrag aus
  einem offenen Projekt trägt dessen Kennung (`project_id`) und steht damit auch auf der Projektseite. Am Telefon führen Chat →
  „Main agent“ und „Ask Based“ dorthin, wo sie es vorher taten.
- **Er kommt von sich aus zurück.** Auch ohne laufendes Gespräch weist das Zeichen auf Rückfragen, anstehende Termine,
  fällige Aufgaben, Antworten und fehlgeschlagene Läufe im Eingang hin. Es nennt nur den Anlass. Der Klick zeigt Details
  mit dem Weg zum Eintrag. Nach acht Sekunden bleibt das Zeichen. Bei Maus- oder Tastaturfokus erscheint
  der Hinweis erneut. „Later“ verschiebt den Hinweis im aktuellen Fenster um fünf Minuten bei Terminen und sonst
  um 15 Minuten. Der Eintrag bleibt offen. Der Hinweis respektiert stumme Kategorien und Agenten und braucht weder
  einen neuen Modellaufruf noch Zugriff aufs Mikrofon. „Show reminders on the agent“ lässt sich in Settings → Agents
  unabhängig von „Check in on its own“ ausschalten. Bei aktiven Check-ins gilt ihr Zeitfenster auch für die Hinweise.
- **Eine Sicht über Läufe, kein eigenes Transkript.** Jede Nachricht ist ein Lauf (`kind: "chat"`,
  `conversation: "main"`, angelegt mit `AgentStore.say`). Zwei Geräte schreiben so nie in denselben Verlauf, und eine
  Nachricht ohne Netz geht nicht verloren. Ausgeführt wird sie wie jeder Lauf: am Server, wenn einer verbunden ist, sonst
  in der App. Modell, Budget, Regeln und Kontext sind die des Hauptagenten.
- **Der Reihe nach.** Je Gespräch entsteht eine Antwort zur Zeit; die nächste Nachricht wartet, weil sie die Antwort davor
  braucht. Eine Nachricht wartet nie auf Hintergrundarbeit (eigener Platz im `AgentRunner`).
- **Was er weiß.** `conversationHistory` gibt das Neueste bis 40 000 Zeichen mit: die letzten zwei Antworten mit ihren
  Schritten, davor Frage und Antwort, dazu die Ergebnisse der Hintergrundaufträge und Aufträge von Home ohne Projekt.
- **Was er sich merkt.** Entscheidet der Nutzer in einer Nachricht etwas, merkt es sich Based nach der Antwort wie im Chat: Eindeutiges von
  selbst mit „Undo“ unter der Antwort, Unklares als Karte mit „Save“ und „Dismiss“ (`AgentRunner.remember`, `memory/reading.ts`). Das
  geschieht dort, wo die Antwort entsteht, und hält die nächste Nachricht nicht auf. Es zählt nur, was er geschrieben hat, nicht was offen war. Hängt
  eine Antwort (oder die davor) von fremdem Text ab, liest das Modell sie nicht mit; ein bloßes „Ja“ darauf wird dann nicht
  gemerkt. Der Schalter „Remember what I decide“ gilt je Gerät und reist als `keepDecisions` mit der Nachricht.
- **Hintergrund.** Das Werkzeug `start_background_task` legt einen gewöhnlichen Lauf an (Hauptagent, eigener Agent oder
  Squad), höchstens acht je Nachricht. Seine Karte bleibt am Beginn des Auftrags. Sie zeigt den zuständigen Agenten, das Projekt, den Stand
  und das Ergebnis. „Task history“ klappt den Verlauf auf. `cardOrder` ändert nur die Reihenfolge der Anzeige. Außerhalb einer Antwort
  lehnt das Werkzeug ab; andere MCP-Apps sehen es nicht.
- **Rückfragen.** Es gelten die Regeln des Hauptagenten. Senden und Löschen brauchen immer ein Ja. Hängt die Antwort von
  fremdem Text ab (Mail, Web, GitHub, auch weiter oben im Gespräch), fragt jede Änderung, auch bei „Work freely“. Die
  Freigabe steht unter der Antwort.
- **Er meldet sich.** Eingeschaltet (im Gespräch oder Settings → Agents → „Check in on its own“, ab Werk aus) sieht er alle
  paar Stunden nach Mail, Terminen, Aufgaben und Läufen und schreibt nur, wenn etwas jemanden braucht (`checkIn.ts`). Er liest
  dabei nur, fragt nichts und ändert nichts; über ein Abo sperrt der Server das Schreiben (`RunRules.lookOnly`). Kam seit dem
  letzten Mal nichts dazu, fragt er kein Modell. Das Zeichen meldet dann „Main agent wrote to you“, im Eingang steht es einmal.
  Das Morning Briefing (Routinen) geht ebenfalls ins Gespräch; je Routine wählbar unter „Result“.
- **Per Mail** (Settings → Agents → „Email your main agent“, ab Werk aus). Er bekommt eine Adresse eines verbundenen Kontos, gewöhnlich
  mit Zusatz: `name+agent@…`. Was du von einem verbundenen Konto dorthin schickst oder weiterleitest, steht als deine Nachricht im
  Gespräch, mit „By mail“. Er antwortet dort, nie von selbst per Mail. Zustellen tut Based, was neu in „Sent“ dieses Kontos liegt;
  ein gefälschter Absender kommt so nicht durch, und Post von anderen an die Adresse bleibt einfach im Posteingang. Der Text gilt
  als fremd: jede Änderung fragt nach, auch mit einem Zugang, der sonst ohne Rückfrage läuft. Wer sich dasselbe Konto teilt, kann ihm also schreiben, aber ohne dein Ja nichts ändern. Das Mailprogramm muss Gesendetes am Server ablegen (tun Mail von Apple, Gmail und Based), und
  der Anbieter Adressen mit „+“ annehmen (Gmail, iCloud, Fastmail; sonst ein eigenes Postfach verbinden). Code:
  `apps/server/src/mail/agent-address.ts`, Tests `apps/server/test/agent-address.test.ts`, `apps/web/e2e/agent-mail.spec.ts`.
- **Mitlesen.** Während er antwortet, wird die Mitschrift etwa jede Sekunde gespeichert; „Stop“ behält, was schon dasteht.
- **Zusammen aktualisieren.** Ältere Apps zeigen die Mitschriften als einzelne Chats, ein älterer Server beantwortet
  Nachrichten nicht.

Code: `packages/brain/src/agents/conversation.ts`, `checkIn.ts`, `apps/web/src/chat/MainConversation.tsx`. Tests:
`packages/brain/test/conversation.test.ts`, `apps/server/test/main-conversation.test.ts`, `apps/web/e2e/main-conversation.spec.ts`,
`apps/web/e2e/agent-button.spec.ts`, `packages/brain/test/check-in.test.ts`, `apps/web/e2e/check-in.spec.ts`.

Webseiten bedient er mit dem Browser am Server, wenn der eingeschaltet ist: [Agent browser](agent-browser.md).

## Tagesbriefing und Zusagen

Home zeigt unter „Daily briefing“ die jüngste sichtbare Zusammenfassung des Tages. Ein Klick öffnet
das Hauptgespräch. Fragen wie „Was ist heute wichtig?“ oder „Was vernachlässige ich?“ verwenden dieselbe
Aufgabenauswahl wie Home. Eine Aufgabe bleibt auch mit mehreren Belegen eine Zeile. Bei gleichem Titel
ohne gemeinsamen Aufgabenbezug wird nichts automatisch zusammengeführt. Aktive Ziele ohne Aktivität
seit sieben Kalendertagen werden gesondert hervorgehoben. Pausierte Projekte bleiben außen vor.

Die Geräte und der Server liefern bereits erlaubte Kalender- und Maildaten an `readBriefing`.
Der Worker verknüpft die Ergebnisse mit den Originalaufgaben. Liegt nur ein GitHub-Spiegel oder ein
Notion-Verweis vor, bleibt die vollständige Abdeckung offen. Nicht lesbare Kalender belegen keine freie
Zeit. Nicht erreichbare Mailordner behalten ihr offenes Zeitfenster. Eine verspätete Lieferung kann
auch bei unverändertem Posteingang auftauchen. Der Lesestand steht am erfolgreichen Lauf, siehe
[Datenformat](data-format.md#lesestand-des-tagesbriefings--31122026).

Bei widersprüchlichen Terminen enthält die Rückfrage beide Belege. Erst die bestätigte Wahl im
Hauptgespräch darf über `manage_commitment` die bestehende Frist ändern. Das Werkzeug prüft
Aufgabe, Schlüssel, Leserechte und einmalige Zustimmung erneut. Auch Nachfassen, Pausieren,
Zurückstellen, Abschließen und Rücknahme einer Fristentscheidung laufen darüber. Das Nachfassen
gilt jeweils für eine Aufgabe. Bei unvollständigem Zugriff bleibt der Antwortstatus unbekannt.
Ein passender Eingang beendet das Warten. Wer nur um eine vorbereitete Antwort bittet, erhält
einen Entwurf. Der freiwillige Check-in selbst darf weder speichern noch versenden.

Unter „Memory“ lassen sich Titel und einfacher Text ändern. „Open“ öffnet formatierte Inhalte.
„Forget“ verschiebt die Erinnerung in den Papierkorb, „Undo“ stellt sie wieder her. Sobald das
Leserecht für einen Beleg entfällt, darf die Erinnerung nicht in den automatischen Kontext gelangen.

## Teilaufträge im Hauptgespräch

Ein Hintergrundauftrag an ein Squad bleibt der gemeinsame Bezugspunkt. Die Leitung kann mit
`delegate_task` mehrere Mitglieder auf unabhängige Aufgaben ansetzen. Nur direkte, ausdrücklich
als Teilauftrag markierte Läufe desselben Squads, Projekts und Geräts werden beim Auftrag gezeigt.
Eine Rückfrage im Verlauf hat ebenfalls eine Eltern-ID und gehört deshalb nicht automatisch dazu.
Die Anzeige wird aus den gespeicherten Läufen aufgebaut. So braucht es weder eine zweite Warteschlange
noch eine neue Bibliothek oder eine weitere Modellanfrage für das Zusammenführen.

Die Freigabe bleibt am einzelnen Lauf. Solange sie aussteht, bleibt das Ergebnis anderer Mitglieder
sichtbar. Die nächste Nachricht erhält begrenzte Auszüge als Daten. Die Kennzeichnung fremder Inhalte
bleibt erhalten. Eine identische Übergabe an dasselbe Mitglied unter demselben Auftrag verwendet
den bereits bekannten Lauf. Das garantiert keine einmalige Ausführung auf zwei getrennten Geräten.

Abhängigkeiten erfordern weiterhin einen Plan. Die gebündelte Anzeige ist eine Ebene tief.
Sie erteilt keine neuen Zugriffsrechte und startet keine automatische Rückfrage in einem anderen Team.
Verhalten bei Freigabe, erneutem Zustellen und längerem Verlauf siehe `packages/brain/test/conversation.test.ts`.
