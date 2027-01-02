// BSD-163: Hinweise aus dem Worker (z. B. „bleibt: der Agent Brain ist geschützt“). Verschwindet nach 8 s oder per
// „Dismiss“; ein neuer Hinweis ersetzt den alten. `lasting` (es wird gerade nicht gespeichert) bleibt stehen. Nennt er eine
// Seite (`page`), steht daneben „Open“.
import { BasedButton } from "@based/ui/astryx";
import { useEffect } from "react";
import type { ShellNotice } from "../worker/client.js";
import "./notice.css";

export function Notice({ notice, onDismiss, onOpen }: { notice: ShellNotice | undefined; onDismiss: () => void; onOpen: (page: string) => void }) {
  useEffect(() => {
    if (!notice || notice.lasting) return;
    const t = setTimeout(onDismiss, 8000);
    return () => clearTimeout(t);
  }, [notice, onDismiss]);
  if (!notice) return null;
  const { page } = notice;
  return (
    <div key={notice.id} className={page ? "app-notice with-page" : "app-notice"} role="status" aria-live="polite" data-testid="app-notice">
      <span>{notice.message}</span>
      <div className="app-notice-actions">
        <BasedButton label="Dismiss" variant="ghost" onClick={onDismiss} />
        {page ? <BasedButton label="Open" variant="secondary" onClick={() => { onDismiss(); onOpen(page); }} /> : null}
      </div>
    </div>
  );
}
