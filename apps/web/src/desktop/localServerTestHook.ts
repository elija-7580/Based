// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { LocalServerState } from "./localServer.js";

type TestPatch = Partial<LocalServerState> & { token?: string };
type Apply = (patch: TestPatch) => void;

let apply: Apply | undefined;
const queued: TestPatch[] = [];

// Nur für E2E im Browser. Die Tests setzen den Zustand synchron, auch bevor eine Ansicht den lokalen Server lädt.
// Ohne Test-Aufruf wird weder der Server geladen noch sein Zustand geändert.
(globalThis as { __basedLocalServerTest?: Apply }).__basedLocalServerTest = (patch) => {
  if (apply) apply(patch);
  else queued.push({ ...patch });
};

/** Vor dem ersten Zugriff auf den nachgeladenen Server die bereits gesetzten Testwerte übernehmen. */
export function attachLocalServerTest(ready: Apply) {
  apply = ready;
  for (const patch of queued.splice(0)) ready(patch);
}
