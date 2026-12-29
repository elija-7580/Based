# Anmeldungen, Freigaben und Importe

## Beim Server-Update

- Browser für Live-Text und Terminal benötigen ihre genaue Origin (Schema, Host und gegebenenfalls Port). Der Server verwendet dieselbe Liste wie für HTTP. Für eine eigene Web-App `BASED_WEB_URL` oder `BASED_ALLOWED_ORIGINS` setzen. Die mitgelieferten Apps stehen in `serverOrigins`. Bei nativen Verbindungen ohne Origin bleibt die Anmeldung Pflicht.
- `BASED_TRUSTED_PROXIES` enthält einzelne IP-Adressen der direkten Proxys, durch Kommas getrennt. Voreinstellung außerhalb von Compose ist `127.0.0.1,::1` für lokale Proxys. Ohne Proxy die Variable leer setzen. Ein privates Netz gilt nicht pauschal als Proxy.
- Compose trägt zusätzlich `BASED_TRUSTED_PROXY_SERVICE=caddy` ein. Nur einen Namen aus einem vertrauenswürdigen internen Netz verwenden. Die Auflösung wird nach 30 Sekunden erneuert. Bis zur ersten Antwort und bei DNS-Fehlern zählen nur die festen IPs. Ohne Caddy beide Variablen passend zur eigenen Installation setzen. Bei einem externen Proxy muss dieser die Client-Adresse selbst setzen. Ein vorgeschaltetes CDN ist in der Beispielkonfiguration nicht vorgesehen.
- HTTP/2 endet bei Caddy. Das aktuelle, gepflegte Caddy-Image vor dem Rollout beziehen und seine Version dokumentieren. Die Zeit- und Headergrenzen ersetzen keine HTTP/2-Sicherheitsupdates. Die Verbindung zu Node nutzt HTTP/1.1 mit striktem Parser. Den regulären Datei-Upload, Sync und Live-Text nach einem Proxy-Wechsel zusammen prüfen.
- Neue vertrauliche Antworten und Abrufe von Sync-Anhängen werden nicht im HTTP-Cache gespeichert. Vorhandene Offline-Kopien werden durch Widerruf nicht vom Endgerät gelöscht.

## Regressionen

Die Tests in `apps/server/test` und `packages/core/test` laufen in den vorhandenen Unit-Jobs. Nur synthetische Konten und lokale Testanbieter verwenden.

| Bereich | Nachweis |
| --- | --- |
| HTTP und Proxy | `http-policy.test.ts`, `auth-guard.test.ts`, `carddav.test.ts` und `share-assets.test.ts` prüfen Origins, Header, Adresszuordnung und die öffentliche Freigabe. |
| Einmalcodes und OAuth | `two-factor.test.ts` prüft gleichzeitige Bestätigung, Neustart und Verlust des Schlüssels. `mcp-oauth.test.ts`, `pairing.test.ts` und `company-login.test.ts` decken Widerruf, Kopplung und OIDC ab. Den echten Firmenanbieter bei seiner Einrichtung separat testen. |
| Rechte und Identität | `collab-guests.test.ts` prüft unabhängige IDs trotz gleich aussehender Namen, Rechteentzug und Wiederverbindung. `sync-visibility.test.ts` und `share-assets.test.ts` ergänzen die Sichtbarkeit in SQLite und bei Anhängen. |
| Geheimnisse | ESLint hält Math.random aus der Ausgabe von Codes und Tokens heraus. Bei neuen Ausgabestellen die Dateiliste ergänzen. Für neue Geheimnisse node:crypto, authentifizierte Verschlüsselung und die vorhandenen Vergleichsfunktionen verwenden. |
| Importe und Ausgabe | `xml-reader.test.ts`, `docx.test.ts` und `opml.test.ts` prüfen den gemeinsamen Leser. Pro XML-Teil gelten 32 Mi UTF-16-Codeeinheiten, höchstens eine Million Tokens und 256 Ebenen. Attribute haben keinen Prototyp. Veröffentlichte Seiten weiter mit den kontextbezogenen Escape-Funktionen und der CSP aus `publish.ts` erzeugen. |
| Native Apps | `NativeTests.swift` und `PairingOriginTest.kt` halten den lokalen Ursprung und die Einmal-Kopplung fest. Vor einer Auslieferung Kontowechsel und Offline-Daten auf den Zielgeräten prüfen. |

SAML, ein eigener GraphQL-Dienst und PostgreSQL-Views gehören nicht zu diesen Serverpfaden. Bei Einführung die jeweilige Berechtigungs- und Ressourcenprüfung ergänzen.
