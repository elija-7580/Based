// Composer (v8): graue Fassung, weißes Feld, Pillen Agent · Compute · Permission mit Popover-Menüs.
// BSD-159: mit `onSubmit` wird er zum echten Eingabefeld des Chats (mehrzeilig, Enter sendet, Shift+Enter bricht um,
// Stop-Knopf während einer Antwort); Optionen und Auswahl der Pillen können von außen kommen. Ohne `onSubmit`
// bleibt er die Vorschau auf Home wie bisher.
import { composing } from "../shell/composing.js";
import { BasedIconButton } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { mayRefocus, useDictation } from "./useDictation.js";
import { useComposeMention } from "./useComposeMention.js";
import { useComposeCommands, type ComposeCommand } from "./useComposeCommands.js";
import { composerDraft, draftDelivery } from "../shell/composerDraft.js";
import { editShownMentions, shownMentions } from "../shell/composeMention.js";
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons.js";

export interface ComposerOption { name: string; /** Kurzfassung für den Knopf im schmalen Panel. */ short?: string; desc: string; icon: IconName; meta?: string }
type Option = ComposerOption;
export type ComposerMenuKey = "agent" | "compute" | "permission";
interface Menu { key: "agent" | "compute" | "permission"; title: string; hint: string; foot: string; icon: IconName; options: Option[] }

const MENUS: Menu[] = [
  {
    key: "agent", title: "Agent", hint: "who takes this", icon: "agent", foot: "The main agent can hand work to the others.",
    options: [
      { name: "Main", desc: "Plans, delegates, writes updates", icon: "agent", meta: "always on" },
      { name: "Tutor", desc: "Explains and quizzes you", icon: "tutor" },
      { name: "Researcher", desc: "Reads sources, cites them", icon: "research" },
      { name: "Night shift", desc: "Works through the backlog at night", icon: "night", meta: "02:00" },
    ],
  },
  {
    key: "compute", title: "Compute", hint: "how hard Based thinks", icon: "model", foot: "Advanced: choose a specific model or your own API key.",
    options: [
      { name: "Auto", desc: "Picks per task — recommended", icon: "auto" },
      { name: "Fast", desc: "Quick answers, light tasks", icon: "fast" },
      { name: "Deep", desc: "Long reasoning, big documents", icon: "deep" },
      { name: "Specific model…", desc: "Claude, GPT, Gemini, local", icon: "pick" },
    ],
  },
  {
    key: "permission", title: "Permission", hint: "what Based may do alone", icon: "perm", foot: "Agents never delete pages or share anything without asking.",
    options: [
      { name: "Ask every time", desc: "Confirm each change", icon: "ask" },
      { name: "Ask before edits", desc: "Reads freely, asks before writing", icon: "perm", meta: "default" },
      { name: "Work freely", desc: "Edits and runs in the sandbox", icon: "free" },
    ],
  },
];

export interface ComposerProps {
  client?: StoreClient;
  showDetails: boolean;
  modelPicker?: ReactNode;
  /**
   * Senden (macht das Feld zum echten Chat-Eingabefeld). Gibt `false` zurück, wenn nicht gesendet wurde. Ein Promise
   * hält den Entwurf, bis das Schreiben bestätigt ist; scheitert es, bleibt der Text stehen und der Grund erscheint
   * unter dem Feld (Codex-Review F26).
   */
  onSubmit?: (text: string) => boolean | void | Promise<boolean | void>;
  /** Eine Antwort läuft: Stop-Knopf neben Senden (Senden reiht ein). */
  busy?: boolean;
  onStop?: () => void;
  disabled?: boolean;
  /** The draft stays editable when only delivery is unavailable. */
  sendDisabled?: boolean;
  placeholder?: string;
  /** Eigene Optionen je Pille (z. B. die eingetragenen Modelle unter Compute). */
  options?: Partial<Record<ComposerMenuKey, ComposerOption[]>>;
  /** Fußzeile eines Menüs (z. B. Link zu den Einstellungen). */
  foot?: Partial<Record<ComposerMenuKey, ReactNode>>;
  picked?: Partial<Record<ComposerMenuKey, string>>;
  onPick?: (key: ComposerMenuKey, name: string) => void;
  /** Pillen, die nicht gezeigt werden. */
  hide?: ComposerMenuKey[];
  /** Text in der Details-Zeile (sonst die Vorschau). */
  details?: ReactNode;
  autoFocus?: boolean;
  /** ID des Eingabefelds (Label). */
  inputID?: string;
  /** Der Entwurf hat sich geändert (Agent Brain: Skill-Chips, sensible Stellen). */
  draftKey?: string;
  onDraftChange?: (text: string) => void;
  /** Unsichtbares Label des Felds (Standard „Ask Based“). */
  label?: string;
  /** BSD-184: ändert sich der Wert, sendet das Feld seinen Text (nach einer Wahl im Privacy-Hinweis). */
  submitRequest?: number;
  /** Hinweis im Feld über dem Text (z. B. kein Modell eingerichtet). */
  notice?: ReactNode;
  /** Was „/“ am Anfang des Felds anbietet. Der Chat lässt es weg: er hat eigene Befehle und sein eigenes Menü. */
  commands?: readonly ComposeCommand[];
  /** Weitere Symbol-Knöpfe in der Werkzeugzeile, gleich nach „@“. */
  tools?: ReactNode;
  /** Anhängen (Knopf „+“ erscheint nur damit). */
  onAttach?: () => void;
}

/** Je Entwurf ein eigenes Feld: ein anderer `draftKey` (anderes Gespräch) übernimmt weder Text noch Sendezustand des vorigen. */
export function Composer(props: ComposerProps) {
  return <ComposerField key={props.draftKey ?? ""} {...props} />;
}

function ComposerField({ client, modelPicker, showDetails, onSubmit, busy = false, onStop, disabled = false, sendDisabled = false, placeholder, options, foot, picked: pickedProp, onPick, hide = [], details, autoFocus, inputID = "ask", draftKey, onDraftChange, label = "Ask Based", submitRequest, notice, commands, tools, onAttach }: ComposerProps) {
  const [open, setOpen] = useState<Menu["key"] | null>(null);
  const [pickedState, setPicked] = useState<Record<Menu["key"], string>>({ agent: "Main", compute: "Auto", permission: "Ask before edits" });
  const picked = { ...pickedState, ...pickedProp };
  const draft = composerDraft(draftKey);
  /** Zählt jede Änderung am Feld; `sentAt` ist der Stand beim Senden (ein neu geöffnetes Feld kennt keinen und beginnt bei null). */
  const typed = useRef(0), sentAt = useRef(0);
  const [text, setTextState] = useState(draft.read);
  useEffect(() => { if (draftKey) onDraftChange?.(text); }, [draftKey]);
  const setText = (t: string) => {
    draft.write(t);
    if (t !== source.current || t !== text) typed.current++;
    setTextState(t);
    onDraftChange?.(t);
  };
  // Das Feld zeigt eine Erwähnung als „@Titel“; Entwurf und Nachricht behalten den Link.
  const source = useRef(text);
  source.current = text;
  const shown = shownMentions(text);
  const caret = useRef<number>(undefined);
  const setShown = (value: string, at?: number) => {
    const next = editShownMentions(source.current, value, at);
    source.current = next.text;
    if (shownMentions(next.text) !== value) caret.current = next.cursor;
    setText(next.text);
    return caret.current;
  };
  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });
  const ref = useRef<HTMLDivElement>(null);
  const menuID = useId();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const closeMenu = () => {
    setOpen(null);
    trigger.current?.focus({ preventScroll: true });
  };
  const mention = useComposeMention(client, (value) => setShown(value), "inline");
  const slash = useComposeCommands(shown, commands, setShown, disabled);
  const field = useRef<HTMLTextAreaElement>(null);
  const live = onSubmit !== undefined;
  // Codex-Review F25: im echten Eingabefeld nur Pillen mit echten Wahlen (von außen); die Vorschau-Optionen
  // änderten sonst nur das Label und gingen nie mit.
  const menus = MENUS.filter((m) => !hide.includes(m.key) && (!live || (options?.[m.key]?.length ?? 0) > 0)).map((m) => ({ ...m, ...(live && m.key === "compute" ? { title: "Model", hint: "Choose how Based answers" } : {}), options: options?.[m.key] ?? m.options, foot: foot?.[m.key] ?? m.foot }));

  const delivery = useMemo(() => draftDelivery(client ?? {}, draftKey || inputID), [client, draftKey, inputID]);
  const [sending, setSending] = useState(delivery.busy);
  useEffect(() => {
    setSending(delivery.busy());
    return delivery.subscribe(accepted => {
      setSending(delivery.busy());
      // „Weiter“ senden, ändern und wieder „Weiter“ schreiben ist die nächste Nachricht: Sie bleibt (Astra, E15-005).
      if (accepted !== undefined && sentAt.current === typed.current) setTextState(now => now === accepted ? "" : now);
    });
  }, [delivery]);
  const dictation = useDictation(field, setShown, !live || disabled || sending, draftKey);
  const [failed, setFailed] = useState<string>();
  const submit = () => {
    if (!onSubmit || disabled || sendDisabled || sending || dictation.active || !text.trim()) return;
    setFailed(undefined);
    const sent = text, at = draft.revision();
    sentAt.current = typed.current;
    const done = (ok: boolean | void) => {
      if (ok === false) { delivery.finish(); return; }
      draft.acknowledge(sent, at);
      // Nur leeren, wenn inzwischen nichts Neues getippt wurde
      setTextState((now) => { if (now === sent && sentAt.current === typed.current) { onDraftChange?.(""); return ""; } return now; });
      delivery.finish(sent);
      if (mayRefocus(field.current)) field.current?.focus();
    };
    if (!delivery.begin()) return;
    const fail = (e: unknown) => {
      delivery.finish();
      setFailed(`Not sent. ${e instanceof Error ? e.message : String(e)}`);
    };
    let result;
    try { result = onSubmit(sent); } catch (e) { fail(e); return; }
    if (!(result instanceof Promise)) { done(result); return; }
    result.then(done, fail);
  };

  const lastRequest = useRef(submitRequest);
  useEffect(() => {
    if (submitRequest === undefined || submitRequest === lastRequest.current) return;
    lastRequest.current = submitRequest;
    submit();
  }, [submitRequest]);

  // Beim Tippen am Telefon ändern sowohl die Tastatur als auch Zeilenumbrüche den verfügbaren Platz.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const reveal = () => {
      if (!document.documentElement.hasAttribute("data-phone") || document.activeElement !== el) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement === el && (!viewport || viewport.scale === 1)) {
          const form = ref.current;
          if (!form) return;
          const target = viewport && form.offsetHeight > viewport.height ? form.querySelector(".send") : form;
          target?.scrollIntoView({ block: "nearest" });
        }
      });
    };
    el.addEventListener("focus", reveal);
    viewport?.addEventListener("resize", reveal);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : undefined;
    observer?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("focus", reveal);
      viewport?.removeEventListener("resize", reveal);
      observer?.disconnect();
    };
  }, [live]);

  // Feld wächst mit dem Text (bis zu einer Höhe, dann scrollt es). Wird es schmaler oder breiter (Chat daneben, Griff,
  // Fenster), bricht der Text anders um: dann gilt die neue Höhe, sonst ist die letzte Zeile abgeschnitten.
  const fitted = useRef<{ el: HTMLElement; text: string; placeholder: string | undefined; width: number; height: number; single: boolean } | undefined>(undefined);
  const fit = (el: HTMLTextAreaElement) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    const css = getComputedStyle(el), lines = (el.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight);
    fitted.current = { el, text: el.value, placeholder, width: el.clientWidth, height: el.scrollHeight, single: lines < 1.5 };
  };
  useLayoutEffect(() => {
    const el = field.current, was = fitted.current;
    if (!el) return;
    // Weitergeschriebener Text braucht nie weniger Zeilen, eine einzelne Zeile kann nicht kürzer werden. Passt der Text dann
    // noch, bleibt die Höhe unberührt: Jedes Zurücksetzen ließe den Browser das ganze Gespräch darüber neu anordnen (26.12.2026).
    const kept = was?.el === el && was.text && shown && was.placeholder === placeholder && (was.single || shown.startsWith(was.text));
    if (kept && el.clientWidth === was.width && el.scrollHeight <= was.height) was.text = shown;
    else fit(el);
  }, [shown, placeholder]);
  const refit = useRef(fit);
  refit.current = fit;
  useEffect(() => {
    const el = field.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth, frame = 0;
    // Erst im nächsten Bild messen: die Höhe im Beobachter selbst zu ändern, meldet Safari als Fehler („ResizeObserver loop“).
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => refit.current(el));
    });
    observer.observe(el);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [live]);

  useEffect(() => {
    if (!open) return;
    const list = ref.current?.querySelector<HTMLElement>(".popover");
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]');
    selected?.focus({ preventScroll: true });
    if (list && selected) list.scrollTop = Math.max(0, selected.offsetTop + selected.offsetHeight - list.clientHeight);
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!list?.contains(target) && !trigger.current?.contains(target)) setOpen(null);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const short = (m: Pick<Menu, "key" | "options">) => m.options.find((o) => o.name === picked[m.key])?.short;
  const menu = menus.find((m) => m.key === open);
  return (
    <div className="composer" ref={ref}>
      {mention.dialog}
      {mention.list}
      {slash.list}
      {dictation.status}
      <form className="composer-field" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label htmlFor={inputID} className="sr-only">{label}</label>
        {notice}
        {live ? (
          <textarea
            id={inputID}
            ref={field}
            rows={1}
            className="composer-input"
            placeholder={placeholder ?? "Ask your notes, or tell Based what to do"}
            value={shown}
            disabled={disabled}
            autoFocus={autoFocus}
            data-autofocus={autoFocus || undefined}
            onChange={(e) => {
              dictation.cancel();
              setShown(e.target.value, e.target.selectionEnd);
              mention.onInput(e);
            }}
            {...(slash.controls ? { "aria-controls": slash.controls } : {})}
            onFocus={slash.onFocus}
            onBlur={() => { mention.dismiss(); slash.onBlur(); }}
            onKeyDown={(e) => {
              if (mention.onKeyDown(e) || slash.onKeyDown(e)) return;
              if (modelPicker && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "m") {
                e.preventDefault();
                e.stopPropagation();
                ref.current?.querySelector<HTMLButtonElement>(".based-quick-trigger")?.click();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && !composing(e)) {
                e.preventDefault();
                submit();
              }
            }}
          />
        ) : (
          <input id={inputID} placeholder="Ask your notes, or tell Based what to do" />
        )}
        <div className="composer-bar">
          {/* Ein Zeichen als Text-Knopf wurde bei 900 px auf „…“ gekürzt: das @ ist ein Icon, der Name „Mention“ (Tooltip). */}
          {client && live && <BasedIconButton label="Mention" icon={<span aria-hidden="true">@</span>} disabled={disabled || dictation.active}
            onClick={() => { if (field.current) mention.open(field.current); }} />}
          {tools}
          {/* BSD-300: Anhängen gibt es erst mit einem Ziel dafür – vorher kein toter Knopf. */}
          {onAttach ? (
            <button type="button" className="icon-btn" aria-label="Attach" onClick={onAttach}>
              <Icon name="plus" size={18} />
            </button>
          ) : null}
          {modelPicker}
          {menus.map((m) => (
            <button key={m.key} type="button" className="pill" data-option={m.key} aria-haspopup="listbox" aria-expanded={open === m.key}
              aria-controls={open === m.key ? menuID : undefined}
              title={m.title + ": " + picked[m.key]}
              aria-label={m.title + ": " + picked[m.key]}
              onClick={(e) => { trigger.current = e.currentTarget; setOpen(open === m.key ? null : m.key); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  trigger.current = e.currentTarget;
                  setOpen(m.key);
                }
              }}>
              <span className="pill-icon"><Icon name={m.icon} size={16} /></span>
              <span className="pill-label">{picked[m.key]}</span>
              {short(m) ? <span className="pill-short">{short(m)}</span> : null}
              <Icon name="chevron" size={14} />
            </button>
          ))}
          {showDetails ? <span className="details">{details ?? "model auto · ask before edits"}</span> : null}
          <span className="composer-end">
          {live && dictation.button}
          {busy && onStop ? (
            <button type="button" className="icon-btn stop" aria-label="Stop" title="Stop the answer" onClick={onStop}>
              <Icon name="stop" size={14} />
            </button>
          ) : null}
          <button type="submit" className="icon-btn primary send" aria-label={busy ? "Queue message" : "Send"} aria-busy={sending || undefined} disabled={live && (disabled || sendDisabled || sending || dictation.active || !text.trim())}>
            <Icon name="send" size={16} />
          </button>
          </span>
        </div>
      </form>
      {failed ? <p className="t-desc composer-error" role="alert" data-testid="composer-error">{failed}</p> : null}
      {menu ? (
        <div className="popover" role="listbox" id={menuID} aria-label={menu.title}
          style={live ? undefined : { left: `calc(var(--space-8) * ${menus.indexOf(menu) * 2 + 1})` }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeMenu();
              return;
            }
            if (e.key === "Tab") { closeMenu(); return; }
            const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
            if (!items.length) return;
            const current = items.indexOf(document.activeElement as HTMLElement);
            const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
              : e.key === "ArrowDown" ? (current + 1) % items.length
                : e.key === "ArrowUp" ? (current + items.length - 1) % items.length : undefined;
            if (next !== undefined) { e.preventDefault(); items[next]?.focus(); }
          }}>
          <div className="popover-head">
            <strong>{menu.title}</strong>
            <span className="t-desc">{menu.hint}</span>
          </div>
          {menu.options.map((o) => (
            <button
              key={o.name}
              type="button"
              role="option"
              className="option"
              tabIndex={-1}
              aria-selected={picked[menu.key] === o.name}
              onClick={() => {
                setPicked({ ...pickedState, [menu.key]: o.name });
                onPick?.(menu.key, o.name);
                closeMenu();
              }}
            >
              <span className="tile"><Icon name={o.icon} /></span>
              <span className="grow" style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ display: "block" }}>{o.name}</strong>
                <span className="t-desc" style={{ display: "block" }}>{o.desc}</span>
              </span>
              {o.meta ? <span className="t-meta">{o.meta}</span> : null}
              <span className="check"><Icon name="check" size={18} /></span>
            </button>
          ))}
          <div className="popover-foot t-desc">{menu.foot}</div>
        </div>
      ) : null}
    </div>
  );
}
