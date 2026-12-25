// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Stellbare Uhr für den echten Server in den Browser-Tests, geladen vor src/main.ts (`node --import tsx --import
// ./test/server-clock.ts src/main.ts`, gestartet über apps/web/e2e/server-clock.ts). Die Uhr läuft normal; der Test darf
// sie über IPC vorstellen, damit er nicht 30 Sekunden auf den nächsten Code der Authenticator-App warten muss. Der Server
// selbst kennt keinen Schalter dafür.
const RealDate = Date;
let ahead = 0;

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args: unknown[], newTarget) => Reflect.construct(target, args.length > 0 ? args : [target.now() + ahead], newTarget) as object,
  apply: (target) => new target(target.now() + ahead).toString(),
  get: (target, key, receiver) => (key === "now" ? () => target.now() + ahead : Reflect.get(target, key, receiver) as unknown),
});

process.on("message", (m: { advanceMs?: number }) => {
  if (typeof m?.advanceMs !== "number") return;
  ahead += m.advanceMs;
  process.send?.({ now: Date.now() });
});
// Die Leitung zum Test hält den Server nicht am Leben.
process.channel?.unref();
