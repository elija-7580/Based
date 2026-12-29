// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dem Browser eines Agenten zusehen und ihn übernehmen, etwa zum Anmelden (docs/agent-browser.md). Übernommen gehen
// Klicks, Tasten und Rollen auf dem Bild direkt an die Seite; der Agent wartet und sieht nicht, was getippt wird.
import { BROWSER_HANDOFF, BROWSER_VIEW, showsBrowser, type BrowserSession, type DeskAction } from "@based/brain/agent-browser";
import { BasedButton, BasedDialog, BasedField } from "@based/ui/astryx";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { agentBrowserAct, loadAgentBrowser } from "../shell/agentBrowser.js";
import "./agentBrowser.css";

const KEYS = new Set(["Tab", "Enter", "Backspace", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const POLL_MS = 1200;
const say = (e: unknown) => (e instanceof Error ? e.message : "The browser is not answering.");
export const siteName = (site: string) => site.replace(/^https:\/\//, "") || "a new page";

export function AgentBrowserPanel({ agent, name, handoff, onClose }: { agent: string; name: string; /** Der Agent wartet auf diese Übergabe: Weiter geht es mit „Allow“, nicht hier. */ handoff?: boolean; onClose: () => void }) {
  const [session, setSession] = useState<BrowserSession | null>();
  const [frame, setFrame] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [turn, setTurn] = useState(0);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const now = (await loadAgentBrowser())?.sessions.find((s) => s.agent === agent) ?? null;
        const jpeg = now ? (await agentBrowserAct(agent, { op: "preview" }, stop.signal)).jpeg ?? "" : "";
        if (stop.signal.aborted) return;
        setSession(now);
        setFrame(jpeg);
      } catch (e) { if (!stop.signal.aborted) setError(say(e)); }
      if (!stop.signal.aborted) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => { stop.abort(); clearTimeout(timer); };
  }, [agent, turn]);

  // Tasten kommen schneller als Antworten: eine nach der anderen, in der Reihenfolge, in der sie fielen.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const act = (action: DeskAction) => {
    setError("");
    const done = queue.current.then(() => agentBrowserAct(agent, action)).then(() => true, (e: unknown) => { setError(say(e)); return false; });
    queue.current = done;
    return done;
  };
  const switchTo = async (op: "takeOver" | "handback") => {
    setBusy(true);
    await act({ op });
    setBusy(false);
    setTurn((n) => n + 1);
    if (op === "takeOver") page.current?.focus();
  };
  const manual = session?.manual === true;
  const wheel = useRef({ sum: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  // React hört passiv auf das Rad; die Fläche dahinter soll dabei stehen bleiben.
  useEffect(() => {
    const el = page.current;
    if (!el || !manual) return;
    const w = wheel.current;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      w.sum += e.deltaY;
      w.timer ??= setTimeout(() => { const delta = Math.round(Math.max(-4000, Math.min(4000, w.sum))); w.sum = 0; w.timer = undefined; if (delta) void act({ op: "manualScroll", delta }); }, 120);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(w.timer); w.timer = undefined; w.sum = 0; };
  });
  const onKeyDown = (e: KeyboardEvent) => {
    if (!manual || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    // Umschalt+Tab verlässt das Bild, sonst käme man mit der Tastatur nicht mehr heraus.
    if (KEYS.has(e.key) && !(e.key === "Tab" && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); void act({ op: "manualKey", key: e.key }); }
    else if ([...e.key].length === 1) { e.preventDefault(); e.stopPropagation(); void act({ op: "manualText", text: e.key }); }
  };

  return (
    <BasedDialog open onClose={onClose} title={`${name}’s browser`} width={860} testID="agent-browser"
      subtitle={session ? siteName(session.site) : "Runs on your Based server"}
      actions={<>
        {session && manual && !handoff ? <BasedButton label="Hand back" variant="primary" busy={busy} onClick={() => void switchTo("handback")} /> : null}
        {session && !manual ? <BasedButton label="Take over" busy={busy} onClick={() => void switchTo("takeOver")} /> : null}
        <BasedButton label="Close" variant="ghost" onClick={onClose} />
      </>}>
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      {session === undefined ? (error ? null : <p role="status" className="t-desc">Loading…</p>)
        : session === null ? <p role="status">No page is open. The browser opens when {name} needs it.</p> : <>
          <p className="t-desc" role="status">{!manual ? `${name} is in control. You are watching.`
            : `You are in control. Click the page and type. ${name} waits and doesn’t see what you type.${handoff ? " When you are done, close this and allow the request." : ""}`}</p>
          <div ref={page} className="agent-browser-page" data-manual={manual || undefined} role={manual ? "application" : undefined} aria-label={manual ? "Page. Shift+Tab leaves it." : undefined}
            tabIndex={manual ? 0 : -1} onKeyDown={onKeyDown}
            onPaste={(e) => { const t = e.clipboardData.getData("text/plain"); if (manual && t) { e.preventDefault(); void act({ op: "manualText", text: t }); } }}>
            {frame ? <img alt={`Live view of ${siteName(session.site)}`} draggable={false} src={`data:image/jpeg;base64,${frame}`} onClick={(e) => {
              if (!manual) return;
              const box = e.currentTarget.getBoundingClientRect();
              void act({ op: "manualClick", x: Math.min(BROWSER_VIEW.width - 1, Math.floor(BROWSER_VIEW.width * (e.clientX - box.left) / box.width)), y: Math.min(BROWSER_VIEW.height - 1, Math.floor(BROWSER_VIEW.height * (e.clientY - box.top) / box.height)) });
            }} /> : null}
          </div>
          {manual ? <div className="agent-browser-type">
            <BasedField label="Type into the selected field" type="password" autoComplete="off" value={text} onChange={setText} hint="For phones and password managers. Click the field on the page first." />
            <BasedButton label="Insert" disabled={!text} onClick={() => void act({ op: "manualText", text }).then((ok) => { if (ok) setText(""); })} />
          </div> : null}
        </>}
    </BasedDialog>
  );
}

/** An Rückfragen des Browsers: die Seite ansehen, bevor man antwortet; beim Übergeben ist es der erste Schritt. */
export function ShowBrowser({ tool, input, name = "The agent" }: { tool: string; input: unknown; name?: string }) {
  const [open, setOpen] = useState(false);
  const agent = (input as { agent?: unknown } | null | undefined)?.agent;
  if (!showsBrowser(tool) || typeof agent !== "string") return null;
  const handoff = tool.endsWith(BROWSER_HANDOFF);
  return <div className="agent-browser-open">
    <BasedButton label={handoff ? "Open browser" : "Show page"} onClick={() => setOpen(true)} />
    {open ? <AgentBrowserPanel agent={agent} name={name} handoff={handoff} onClose={() => setOpen(false)} /> : null}
  </div>;
}
