// BSD-314: echtes Terminal der Coding-Sitzung (xterm.js, MIT). Verbindet sich per WebSocket mit
// /coding/terminal/<sitzung> auf dem Server; das Token geht als erste Nachricht, nie in der URL. Farben aus den
// Tokens (hell/dunkel), Größe folgt dem Fenster. xterm wird erst geladen, wenn das Terminal aufgeht.

import { useEffect, useRef, useState } from "react";
import type { CodingModel } from "./model.js";

function themeFromTokens(el: HTMLElement) {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim() || undefined;
  return { background: v("--bg"), foreground: v("--ink"), cursor: v("--ink"), selectionBackground: v("--accent-soft") };
}

export function TerminalView({ model, sessionId }: { model: CodingModel; sessionId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css")]);
      if (disposed) return;
      const term = new Terminal({ fontFamily: getComputedStyle(el).getPropertyValue("--font-mono").trim() || "monospace", fontSize: 13, cursorBlink: true, theme: themeFromTokens(el), allowProposedApi: false });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(el);
      fit.fit();
      const { url, token } = model.client.opts;
      const ws = new WebSocket(url.replace(/\/+$/, "").replace(/^http/, "ws") + `/coding/terminal/${encodeURIComponent(sessionId)}`);
      // Vor der Anmeldung Getipptes wartet und geht dann vollständig hinaus. Verworfen bliebe vom Befehl nur das Ende übrig.
      let early: string[] | undefined = [];
      const type = (data: string) => ws.send(JSON.stringify({ type: "input", data }));
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "auth", token, cols: term.cols, rows: term.rows }));
        const typed = early?.join("");
        early = undefined;
        if (typed) type(typed);
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as { type: string; data?: string; code?: number; message?: string };
        if (m.type === "output" && m.data) term.write(m.data);
        else if (m.type === "exit") setEnded(true);
        else if (m.type === "error") setError(m.message ?? "Terminal error");
      };
      // Mac-Test 12.12.2026: Ohne Grund stand bei jedem Fehler nur „Terminal ended“. Der Server schickt ihn als
      // close-reason (4401, 4404, 4500 …); ohne Verbindung (1006) sagen wir das.
      ws.onclose = (e) => {
        if (e.code === 1000 || e.code === 1005 || disposed) return;
        if (e.code >= 4000) setError(e.reason || `The server closed the terminal (${e.code}).`);
        else if (e.code === 1006) setError("Could not reach the terminal on the server. Is the local server running (Settings → Sync & server)?");
        else setEnded(true);
      };
      const input = term.onData((data) => { if (early) early.push(data); else if (ws.readyState === WebSocket.OPEN) type(data); });
      const resize = term.onResize(({ cols, rows }) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols, rows })); });
      const ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* unsichtbar */ } });
      ro.observe(el);
      // Hell/dunkel umgeschaltet: Farben neu aus den Tokens
      const mo = new MutationObserver(() => { term.options.theme = themeFromTokens(el); });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
      // Wer beim Laden schon in ein Feld schreibt, bleibt dort (Astra, E2-014).
      if (!document.activeElement?.matches("input, textarea, [contenteditable]:not([contenteditable=false])")) term.focus();
      cleanup = () => { ro.disconnect(); mo.disconnect(); input.dispose(); resize.dispose(); ws.close(1000); term.dispose(); };
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => { disposed = true; cleanup(); };
  }, [model, sessionId]);

  return (
    <>
      {error ? <p role="alert">{error}</p> : null}
      {ended && !error ? <p role="status">Terminal ended. The shell exited or the session ended.</p> : null}
      <div ref={host} className="coding-terminal" data-testid="coding-terminal" />
    </>
  );
}
