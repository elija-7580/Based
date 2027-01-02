// BSD-163: Hinweise aus dem Worker (z. B. „bleibt: der Agent Brain ist geschützt“). Verschwindet nach 8 s oder per
// „Dismiss“; ein neuer Hinweis ersetzt den alten. `lasting` (es wird gerade nicht gespeichert) bleibt stehen. Nennt er eine
// Seite (`page`), steht daneben „Open“.
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { ShellNotice } from "../worker/client.js";
import "./notice.css";

/** Wie hoch der Hinweis gerade ist: Am Telefon steht eine Meldung mit „Undo“ um so viel höher (notice.css). */
function useRoomAbove(ref: RefObject<HTMLElement | null>, notice: ShellNotice | undefined) {
  useLayoutEffect(() => {
    const el = ref.current, { style } = document.documentElement;
    if (!el) return;
    const measure = () => style.setProperty("--notice-room", `${el.offsetHeight}px`);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => {
      seen.disconnect();
      style.removeProperty("--notice-room");
    };
  }, [ref, notice]);
}

export function Notice({ notice, onDismiss, onOpen }: { notice: ShellNotice | undefined; onDismiss: () => void; onOpen: (page: string) => void }) {
  useEffect(() => {
    if (!notice || notice.lasting) return;
    const t = setTimeout(onDismiss, 8000);
    return () => clearTimeout(t);
  }, [notice, onDismiss]);
  const ref = useRef<HTMLDivElement>(null);
  useRoomAbove(ref, notice);
  if (!notice) return null;
  const { page } = notice;
  return (
    <div key={notice.id} ref={ref} className={page ? "app-notice with-page" : "app-notice"} role="status" aria-live="polite" data-testid="app-notice">
      <span>{notice.message}</span>
      <div className="app-notice-actions">
        <BasedButton label="Dismiss" variant="ghost" onClick={onDismiss} />
        {page ? <BasedButton label="Open" variant="secondary" onClick={() => { onDismiss(); onOpen(page); }} /> : null}
      </div>
    </div>
  );
}
