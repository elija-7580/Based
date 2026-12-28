// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Inhalt des kleinen Fensters von „Write anywhere“ (Mac-App, anywhere.ts): sagen, was geschrieben werden soll (oder
// eine Schnellwahl), Ergebnis ansehen, einfügen. Sieht aus wie ein Hinweis (elements.md, Abschnitt 4). Geschrieben
// wird im Hauptfenster (dort liegen Modell und Gedächtnis); dieses Fenster kennt weder Speicher noch Schlüssel.
import { BasedButton, BasedField, BasedKeys } from "@based/ui/astryx";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACCESS_HINT, ACCESS_RESET_HINT, actionsFor, ANYWHERE_ANSWER, ANYWHERE_ASK, ANYWHERE_CANCEL, ANYWHERE_OPEN, CUT_HINT, EMPTY_CONTEXT, readable, type AnywhereAnswer, type AnywhereAsk, type AnywhereContext, type AnywhereInserted,
} from "./anywhere.js";
import "./anywhere.css";

/** Kommt so lange keine Antwort vom Hauptfenster, wird die Anfrage abgebrochen. Lokale Modelle brauchen auch mal Minuten. */
const ANSWER_MS = 180_000;
const NO_MAIN = "Based's main window isn't running. Open Based and try again.";

type Phase = { name: "ask" } | { name: "writing"; id: string } | { name: "result"; text: string } | { name: "error"; message: string };

/** Was die Hülle anbietet; in Tests ersetzt. */
export interface AnywhereBridge {
  context(): Promise<AnywhereContext>;
  ask(a: AnywhereAsk): Promise<void>;
  cancel(id: string): Promise<void>;
  insert(text: string): Promise<AnywhereInserted>;
  copy(text: string): Promise<void>;
  hide(): Promise<void>;
  /** An die Freigabe „Bedienungshilfen“ führen; `reset` entfernt vorher den alten Eintrag von Based. */
  access(reset: boolean): Promise<void>;
  onOpen(fn: () => void): Promise<() => void>;
  onAnswer(fn: (a: AnywhereAnswer) => void): Promise<() => void>;
}

export const tauriBridge: AnywhereBridge = {
  context: async () => (await import("@tauri-apps/api/core")).invoke<AnywhereContext>("anywhere_context"),
  ask: async (a) => (await import("@tauri-apps/api/event")).emitTo("main", ANYWHERE_ASK, a),
  cancel: async (id) => (await import("@tauri-apps/api/event")).emitTo("main", ANYWHERE_CANCEL, id),
  insert: async (text) => (await import("@tauri-apps/api/core")).invoke<AnywhereInserted>("anywhere_insert", { text }),
  copy: async (text) => (await import("@tauri-apps/plugin-clipboard-manager")).writeText(text),
  hide: async () => (await import("@tauri-apps/api/core")).invoke<void>("anywhere_dismiss"),
  access: async (reset) => {
    await (await import("@tauri-apps/api/core")).invoke<void>("anywhere_request_access", { reset });
    // Das Fenster liegt über allem und würde die Systemeinstellungen verdecken.
    await (await import("@tauri-apps/api/window")).getCurrentWindow().hide();
  },
  onOpen: async (fn) => (await import("@tauri-apps/api/event")).listen(ANYWHERE_OPEN, () => fn()),
  onAnswer: async (fn) => (await import("@tauri-apps/api/event")).listen<AnywhereAnswer>(ANYWHERE_ANSWER, (e) => fn(e.payload)),
};

export function AnywherePanel({ bridge = tauriBridge }: { bridge?: AnywhereBridge }) {
  /** Was über dem Feld steht; `undefined`, solange es gelesen wird. */
  const [ctx, setCtx] = useState<AnywhereContext>();
  const [instruction, setInstruction] = useState("");
  const [phase, setPhase] = useState<Phase>({ name: "ask" });
  /** Was beim Einfügen, Kopieren oder Schließen nicht ging. Das Ergebnis bleibt dabei stehen. */
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState<"insert" | "copy">();
  const working = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLPreElement>(null);
  /** Die laufende Anfrage; alles, was zu einer anderen gehört, zählt nicht mehr. */
  const current = useRef<string | undefined>(undefined);
  /** Zählt mit jedem Öffnen: Eine späte Antwort auf ein früheres ändert nichts. */
  const opening = useRef(0);
  const last = useRef("");
  const connect = useRef<() => Promise<void>>(async () => undefined);

  const show = useCallback((next: Phase) => { setPhase(next); setNote(undefined); }, []);
  /** Alles vom letzten Mal vergessen, auch was gerade noch geschrieben wird. */
  const forget = useCallback(() => {
    opening.current += 1;
    if (current.current) void bridge.cancel(current.current).catch(() => undefined);
    current.current = undefined;
    working.current = false;
    setBusy(undefined);
    setCtx(undefined);
    setInstruction("");
    show({ name: "ask" });
  }, [bridge, show]);

  const reset = useCallback(() => {
    forget();
    const mine = opening.current;
    const seen = (c: AnywhereContext) => { if (mine === opening.current) setCtx(c); };
    void bridge.context().then(seen, () => seen(EMPTY_CONTEXT));
    requestAnimationFrame(() => input.current?.focus());
  }, [bridge, forget]);

  useEffect(() => {
    let gone = false;
    let off: (() => void)[] = [];
    let pending: Promise<void> | undefined;
    const answered = (a: AnywhereAnswer) => {
      if (gone || a.id !== current.current) return;
      current.current = undefined;
      show(a.text ? { name: "result", text: a.text } : { name: "error", message: a.error ?? "Something went wrong." });
    };
    // Beide Wege oder keiner: Ohne sie bliebe eine Anfrage ohne Antwort.
    connect.current = () => pending ??= Promise.allSettled([bridge.onOpen(() => { if (!gone) reset(); }), bridge.onAnswer(answered)]).then((all) => {
      off = all.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
      const complete = off.length === all.length;
      if (gone || !complete) off.splice(0).forEach((f) => f());
      if (complete) return;
      pending = undefined;
      throw new Error("Not connected.");
    });
    reset();
    connect.current().catch(() => { if (!gone) show({ name: "error", message: "Based couldn't connect this window. Try again." }); });
    return () => {
      gone = true;
      off.splice(0).forEach((f) => f());
      if (current.current) void bridge.cancel(current.current).catch(() => undefined);
      current.current = undefined;
    };
  }, [bridge, reset, show]);

  const send = useCallback((text: string) => {
    if (!text.trim() || working.current) return;
    const id = crypto.randomUUID();
    const mine = () => current.current === id;
    const fail = (message: string) => {
      if (!mine()) return;
      current.current = undefined;
      show({ name: "error", message });
    };
    current.current = id;
    last.current = text;
    show({ name: "writing", id });
    void (async () => {
      try { await connect.current(); } catch { fail("Based couldn't connect this window. Try again."); return; }
      // Frisch gelesen, nicht das Angezeigte: Es gehört sicher zu diesem Öffnen.
      let context: AnywhereContext;
      try { context = await bridge.context(); } catch { fail("Based couldn't read what is in the field. Try again."); return; }
      if (!mine()) return;
      if (context.needs_access) {
        current.current = undefined;
        setCtx(context);
        show({ name: "ask" });
        return;
      }
      try { await bridge.ask({ id, instruction: text, context: readable(context) }); } catch { fail(NO_MAIN); }
    })();
  }, [bridge, show]);

  const stop = useCallback(() => {
    const id = current.current;
    current.current = undefined;
    show({ name: "ask" });
    const mine = opening.current;
    if (id) void bridge.cancel(id).catch(() => { if (mine === opening.current && !current.current) setNote("Based couldn't stop the model. Its answer won't be used."); });
  }, [bridge, show]);

  const writing = phase.name === "writing" ? phase.id : undefined;
  useEffect(() => {
    if (!writing) return;
    const timer = setTimeout(() => {
      if (current.current !== writing) return;
      current.current = undefined;
      void bridge.cancel(writing).catch(() => undefined);
      show({ name: "error", message: "No answer after three minutes. Try again." });
    }, ANSWER_MS);
    return () => clearTimeout(timer);
  }, [bridge, writing, show]);

  // Der Fokus folgt dem, was gerade dran ist: das Feld, dann das Ergebnis (↩ fügt es ein).
  useEffect(() => {
    if (phase.name === "result") result.current?.focus();
    else if (phase.name !== "writing") input.current?.focus();
  }, [phase]);

  const hide = useCallback(async (failed: string) => {
    const mine = opening.current;
    try { await bridge.hide(); } catch { if (mine === opening.current) setNote(failed); return; }
    if (mine === opening.current) forget();
  }, [bridge, forget]);

  /** Einfügen oder Kopieren, eins zur Zeit; der Text bleibt, bis es geklappt hat. */
  const take = useCallback((how: "insert" | "copy", text: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(how);
    setNote(undefined);
    const mine = opening.current;
    void (async () => {
      const outcome = await (how === "insert" ? bridge.insert(text) : bridge.copy(text).then(() => "done" as const)).catch(() => "failed" as const);
      if (mine !== opening.current) return;
      working.current = false;
      setBusy(undefined);
      if (outcome === "moved") setNote("Another field or selection is active in the app now, so nothing was pasted. Go back to the one from before and insert again, or use Copy.");
      else if (outcome !== "done") setNote(how === "insert" ? "Couldn't paste into the app. The text is still here: use Copy." : "Couldn't copy. Select the text and copy it yourself.");
      else if (how === "insert") forget();
      else await hide("Copied. The window couldn't be closed.");
    })();
  }, [bridge, forget, hide]);

  const cut = !!ctx && !!readable(ctx).selection_cut;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        // Beim Einfügen ist das Fenster schon weg und kommt mit dem Text zurück, falls es nicht geht.
        if (e.repeat || working.current) return;
        if (phase.name === "writing") stop();
        else void hide("The window couldn't be closed. Try again.");
      } else if (e.key === "Enter" && phase.name === "result" && !(e.target instanceof Element && e.target.closest("button"))) {
        // Auf einem Knopf („Try again“, „Copy“) gehört ↩ dem Knopf.
        e.preventDefault();
        if (!e.repeat) take(cut ? "copy" : "insert", phase.text);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [phase, stop, take, hide, cut]);

  const access = useCallback((reset: boolean) => {
    void bridge.access(reset).catch((e: unknown) => show({ name: "error", message: `Couldn't open System Settings: ${e instanceof Error ? e.message : String(e)}` }));
  }, [bridge, show]);

  const where = [ctx?.app, ctx?.title].filter(Boolean).join(" · ");
  const quick = ctx ? actionsFor(ctx) : [];
  const said = note ?? (phase.name === "error" ? phase.message : undefined);
  const alert = said ? <p className="anywhere-note" role="alert">{said}</p> : null;
  return (
    <section className="anywhere" aria-label="Write with Based" data-testid="anywhere-panel" data-phase={phase.name}>
      <header className="anywhere-head">
        <span className="anywhere-title">Write with Based</span>
        {where ? <span className="anywhere-where" title={where}>{where}</span> : null}
      </header>
      {ctx?.needs_access ? (
        <>
          <p className="anywhere-note">{ACCESS_HINT}</p>
          <p className="anywhere-note">Already on there? {ACCESS_RESET_HINT}</p>
          {alert}
          <footer className="anywhere-actions">
            <BasedButton label="Reset access" variant="ghost" onClick={() => access(true)} />
            <span className="anywhere-actions-end">
              <BasedButton label="Open System Settings" variant="primary" onClick={() => access(false)} />
            </span>
          </footer>
        </>
      ) : phase.name === "result" ? (
        <>
          <pre className="anywhere-result" data-testid="anywhere-result" ref={result} tabIndex={-1}>{phase.text}</pre>
          {alert}
          <footer className="anywhere-actions">
            <BasedButton label="Try again" variant="ghost" disabled={!!busy} onClick={() => send(last.current)} />
            <span className="anywhere-actions-end">
              <BasedButton label="Copy" variant={cut ? "primary" : "secondary"} disabled={busy === "insert"} busy={busy === "copy"} onClick={() => take("copy", phase.text)} />
              {cut ? null : <BasedButton label={ctx?.app ? `Insert into ${ctx.app}` : "Insert"} variant="primary" disabled={busy === "copy"} busy={busy === "insert"} onClick={() => take("insert", phase.text)} />}
            </span>
          </footer>
        </>
      ) : (
        <>
          <BasedField label="What should Based write?" labelHidden placeholder={ctx?.selection ? "What should happen to the selected text?" : "What should Based write?"}
            value={instruction} onChange={setInstruction} onEnter={() => send(instruction)} disabled={phase.name === "writing"} inputRef={input} autoFocus />
          {alert}
          {phase.name === "writing" ? (
            <footer className="anywhere-actions">
              <p className="anywhere-note" role="status">Writing…</p>
              <span className="anywhere-actions-end"><BasedButton label="Stop" variant="ghost" onClick={stop} /></span>
            </footer>
          ) : (
            <footer className="anywhere-actions">
              {quick.map((a) => <BasedButton key={a.id} label={a.label} variant="secondary" onClick={() => send(a.prompt)} />)}
              {ctx && quick.length === 0 ? <p className="anywhere-note">{cut ? CUT_HINT : ctx.secure ? "Password field: Based read nothing." : ctx.own ? "You are in Based. In another app, Based also reads the field you are in." : "Based couldn't read this field. It still writes from your instruction."}</p> : null}
              <span className="anywhere-actions-end">
                <BasedKeys keys="Esc" />
                <BasedButton label="Write" variant="primary" disabled={!instruction.trim()} onClick={() => send(instruction)} />
              </span>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
