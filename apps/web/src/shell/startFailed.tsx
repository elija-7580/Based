// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { BasedButton } from "@based/ui/astryx";

/**
 * Der Schirm für den ersten Start ließ sich nicht laden (kein Netz, alte Dateien im Zwischenspeicher). Es entsteht
 * nichts, bis er da ist. Neu laden statt noch einmal importieren: WebKit merkt sich einen gescheiterten Import.
 */
export function StartFailed({ retry }: { retry: () => void }) {
  return (
    <section className="view-error is-start" role="alert" data-testid="start-failed">
      <h1 className="t-section">Based couldn’t load</h1>
      <p className="t-desc">Check your connection, then try again. Nothing was created or changed.</p>
      <div className="view-error-actions"><BasedButton label="Try again" variant="primary" onClick={retry} /></div>
    </section>
  );
}
