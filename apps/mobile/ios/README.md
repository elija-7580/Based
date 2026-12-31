# Based für iPhone und Apple Watch

Im **Quellarchiv** sind `Based.xcodeproj` und die gebaute Web-App in `dist` enthalten. Im **Repository** erzeugst du beides mit installiertem XcodeGen aus dem Stammverzeichnis.

```sh
pnpm --filter @based/web build
apps/mobile/ios/generate.sh
```

Öffne `Based.xcodeproj` im entpackten Archiv oder unter `apps/mobile/ios` und wähle das Schema **Based**. Die nativen Ansichten liegen unter `App/Screens`. Nach Änderungen in `apps/web` den Web-Build wiederholen.

## Vor dem ersten Update von TestFlight 0.1.0 (12)

Der alte Tauri-Build speichert den Workspace unter `tauri://localhost`. Die neue WebKit-App verwendet `http://127.0.0.1:54781`. WebKit trennt die Speicher dieser beiden Adressen, auch mit derselben App-Kennung.

1. Öffne zuerst die bisherige App und synchronisiere alle Änderungen. Prüfe auf einem zweiten Gerät, ob auch die neuesten Seiten, Anhänge und Aufnahmen verfügbar sind. Sichere Inhalte, die du nur auf dem iPhone hast, vor dem Update separat.
2. Aktualisiere die installierte App direkt. Eine Deinstallation kann den bisherigen lokalen Speicher löschen.
3. Öffne die neue App. War der frühere Workspace lesbar, prüfe die übernommenen Seiten und Dateien. Kopple den Server mit einem frischen Einmal-Link unter Einstellungen. Gerätebezogene Schlüssel und Einstellungen müssen gegebenenfalls neu eingerichtet werden.

Bereits empfangene, noch offene Watch-Aufnahmen im früheren nativen Eingang werden unter ihrer ursprünglichen Kennung übernommen. Die App kopiert lesbare SQLite-Dateien und Anhänge des früheren WebKit-Speichers nur in einen leeren Workspace. Sie vergleicht alle übertragenen Bytes und lässt die Originale unverändert. Ist der frühere Speicher für WebKit nicht lesbar, verwende die zuvor gesicherten Daten. Anmeldung, Tokens und lokal geladene Modelle werden nicht übertragen.

## Auf dem iPhone installieren

1. Wähle dein verbundenes iPhone als Ziel. Based benötigt mindestens iOS 17, die optionale Watch-App mindestens watchOS 10.
2. Wähle im Projekt unter **Signing & Capabilities** dein Apple-Entwicklungsteam für Based, BasedShare, BasedActivity, BasedWatch und BasedWatchComplication. Für die App Group brauchst du ein Team mit der entsprechenden Berechtigung.
3. Prüfe in den Build Settings den Wert `BASED_BUNDLE_ID`. Falls du die eingetragene Kennung nicht verwenden kannst, trage auf Projektebene eine eigene eindeutige Kennung ein. Die Erweiterungen und die Watch-App leiten ihre Kennungen daraus ab.
4. Aktiviere für **Based** und **BasedShare** dieselbe App Group. Ihr Name muss dem aufgelösten Wert von `BASED_APP_GROUP` entsprechen, standardmäßig `group.com.friedrich-ulrich.based.next`. Prüfe die Kennung auch bei eigenen Provisioning Profiles.
5. Drücke **Run**. Für den Einsatz auf einem Gerät braucht die App eine gültige Signatur. Das Archiv enthält keine Zertifikate oder Provisioning Profiles.

## Funktionen prüfen

- Öffne Based und kopple in den Synchronisierungseinstellungen deinen Server. Ein frischer Einmal-Link vom Mac kann per Kamera geöffnet werden. Prüfe die Serveradresse in Based und bestätige die Verbindung. Der Server muss vom Gerät erreichbar sein. Aktuelle Based-Server erlauben die App-Herkunft `http://127.0.0.1:54781`. Bei früheren Versionen kannst du genau diese Herkunft zu `BASED_ALLOWED_ORIGINS` hinzufügen.
- Wähle in Fotos einen Screenshot und dann **Teilen → Based → Save to Inbox**. Öffne Based und prüfe den Eingang. Dasselbe funktioniert mit Text oder einem Weblink. Bis zu acht Anhänge pro Vorgang und bis zu 32 MB je Datei werden angenommen.
- Installiere die eingebettete Begleit-App auf der gekoppelten Watch. Über **Dictate or type** erfasst du Text. Die Mikrofontaste zeichnet eine Sprachnotiz auf. Die Übertragung erfolgt über WatchConnectivity, sobald iPhone und Watch die Datei austauschen können. Eine Transkription benötigt einen verfügbaren Transkriptionsdienst.
- Tippe auf das Mikrofon in der Leiste. Über der Leiste erscheint eine Kapsel mit Zeit und **Stop**, kein Dialog; wechsle währenddessen den Bereich oder schreibe in einer Seite. Sperre das iPhone oder wechsle in eine andere App und komm zurück: die Zeit ist weitergelaufen (Hintergrundmodus `audio`). Nimmt iOS das Mikrofon doch weg, steht dort **Paused**, und die Aufnahme geht beim Zurückkommen weiter. **Stop** sichert von selbst in den Eingang.
- Sperre das iPhone während der Aufnahme: am Sperrbildschirm steht „Recording“ mit laufender Zeit und **Stop**, auf Geräten mit Dynamic Island auch dort (Ziel `BasedActivity`, Kennung `<Bundle-ID>.activity`). **Stop** dort beendet und sichert die Notiz, ohne Based zu öffnen; die Anzeige verschwindet. Sind Live Activities in den iOS-Einstellungen für Based aus, läuft die Aufnahme ohne Anzeige weiter.
- Eine Freigabe oder Watch-Aufnahme wird erst aus der lokalen Warteschlange entfernt, wenn Based sie im dauerhaften Workspace gesichert hat. Wird ein Eintrag nicht übernommen, prüfe zuerst die App Group und den verfügbaren Gerätespeicher.

## Transkripte

In der Vorschau der Sprachnotiz kannst du **Transcribe** wählen und für diese Aufnahme bestätigen. Unter **Meetings → More** lassen sich Transkripte als TXT, SRT, WebVTT und JSON austauschen. Die mitgelieferte Datei `Transkripte.md` beschreibt die Formate, den Umgang mit Aufnahmen und die separaten Einstellungen für KI-Vorschläge.

## Lokaler Build

Mit einem vollständigen Xcode einschließlich iOS- und watchOS-SDK kannst du ohne Signatur kompilieren.

```sh
xcodebuild -project Based.xcodeproj -scheme Based -configuration Release -destination 'generic/platform=iOS' -derivedDataPath .build CODE_SIGNING_ALLOWED=NO build
```

Das Web-Frontend wird lokal aus dem App-Bundle geladen. Der interne HTTP-Listener bindet ausschließlich an die Loopback-Adresse dieses Geräts und liefert nur die mitgelieferten Ressourcen aus. Der lokale Workspace gehört zu genau dieser Herkunft. Bei einem Wechsel der Portnummer oder App-Kennung steht er nicht automatisch zur Verfügung. Sichere lokale Daten vor einem solchen Wechsel.

Im vollständigen Repository erzeugen `pnpm --filter @based/mobile ios:build` und `pnpm --filter @based/mobile ios:source /absoluter/Pfad/Based-iOS.zip` den unsignierten Build und das Xcode-Archiv. Die Erzeugung im Repository setzt XcodeGen voraus. Der Swift-Test der lokalen Übertragung läuft mit `pnpm --filter @based/mobile ios:test`.

## Für internes TestFlight signieren

Nutze ein aktuelles Xcode mit den iOS- und watchOS-Plattformen. In **Xcode → Settings → Accounts** muss das Apple-Developer-Team von **Based Notes** angemeldet sein. Verwende für Updates die ursprüngliche Kennung `com.friedrich-ulrich.based.next`. Prüfe im Entwicklerkonto die vier zugehörigen Kennungen mit den Endungen `.share`, `.activity`, `.watchkitapp` und `.watchkitapp.widget` sowie die oben genannte App Group. Wenn Xcode mehrere Teams findet oder das Team nicht bestimmen kann, setze `APPLE_DEVELOPMENT_TEAM` auf die ID des richtigen Teams.

Aus dem entpackten Ordner mit `Based.xcodeproj` kannst du eine der folgenden Aktionen ausführen.

| Befehl | Ergebnis |
| --- | --- |
| `python3 release.py unsigned` | Lokales Gerätearchiv ohne Signatur und ohne Kontakt zum Entwicklerkonto |
| `python3 release.py export` | Signiertes Archiv und lokale IPA mit Prüfung der fünf Profile, Signaturen und Web-Dateien |
| `python3 release.py testflight` | Neuer signierter Build mit lokaler IPA-Prüfung und anschließendem Upload für interne TestFlight-Tests |

Die signierten Aktionen erlauben Xcode, Kennungen, Zertifikate und Profile automatisch einzurichten. Ein fehlender Zugriff auf die App Group muss im Entwicklerkonto behoben werden. Die Ergebnisse und lokalen Diagnoseprotokolle liegen in `.build/release/`. Teile die Protokolle nur nach Entfernen persönlicher Daten. Jeder Aufruf erstellt ein neues Archiv. Die Buildnummer wird pro UTC-Minute gebildet und kann über `BASED_IOS_BUILD` festgelegt werden.

Kontrolliere nach erfolgreichem Upload in **App Store Connect → Based Notes → TestFlight** die Verarbeitung und gegebenenfalls offene Fragen zur Exportkonformität. Eine bestehende interne Gruppe kann neue Builds automatisch erhalten. Das Skript ändert die Testergruppen nicht und reicht keine Version zur Prüfung ein.
