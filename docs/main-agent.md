# Das Gespräch mit dem Hauptagenten

Stand 28. 12. 2026. Elijá: „Eigentlich möchte ich, dass der Main Agent funktioniert wie ein GPT-Dot oder Claude Duet.
Aber halt Open Source und mit den eigenen Agents und mit dem eigenen privaten Kontext.“ Schritt 1 davon: **ein**
Gespräch, das auf jedem Gerät weitergeht, und Arbeit, die daneben läuft. Ansicht: Chat → „Main agent“ (`#chat/main`), auch
im Panel (⌘J).

- **Überall unten rechts** (`apps/web/src/chat/AgentButton.tsx`). Der Reiter sagt, worum es geht (`chat/askAbout.ts`), und öffnet das Gespräch neben dem, was offen ist. Was
  das ist, steht im Feld über dem Text („Looking at …“, abwählbar) und geht mit der Nachricht mit (`chat/viewContext.ts`). Die eigenen
  Felder unter Tasks → Requests und auf der Projektseite (am Rechner) sind dafür weg; Requests bleibt als Liste. Ein Auftrag aus
  einem offenen Projekt trägt dessen Kennung (`project_id`) und steht damit auch auf der Projektseite. Am Telefon führen Chat →
  „Main agent“ und „Ask Based“ dorthin, wo sie es vorher taten.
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
  Squad), höchstens acht je Nachricht. Er steht im Gespräch und bringt dort sein Ergebnis zurück. Außerhalb einer Antwort
  lehnt das Werkzeug ab; andere MCP-Apps sehen es nicht.
- **Rückfragen.** Es gelten die Regeln des Hauptagenten. Senden und Löschen brauchen immer ein Ja. Hängt die Antwort von
  fremdem Text ab (Mail, Web, GitHub, auch weiter oben im Gespräch), fragt jede Änderung, auch bei „Work freely“. Die
  Freigabe steht unter der Antwort.
- **Mitlesen.** Während er antwortet, wird die Mitschrift etwa jede Sekunde gespeichert; „Stop“ behält, was schon dasteht.
- **Zusammen aktualisieren.** Ältere Apps zeigen die Mitschriften als einzelne Chats, ein älterer Server beantwortet
  Nachrichten nicht.

Code: `packages/brain/src/agents/conversation.ts`, `apps/web/src/chat/MainConversation.tsx`. Tests:
`packages/brain/test/conversation.test.ts`, `apps/server/test/main-conversation.test.ts`, `apps/web/e2e/main-conversation.spec.ts`,
`apps/web/e2e/agent-button.spec.ts`.
