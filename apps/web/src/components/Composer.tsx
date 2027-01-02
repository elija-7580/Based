// Eingabefeld an Based auf Home, Projektseite und im Chat (docs/design/elements.md, „Eingabefeld an Based“).
// BSD-159: mehrzeilig, Enter sendet, Shift+Enter bricht um, Stop-Knopf während einer Antwort. Auswahlen (Modell, Rechte)
// kommen als fertige Bausteine von außen; das Feld zeichnet keine eigenen Menüs (28.12.2026).
import { isPicture, PictureStrip, transferFiles, usePictures, type PictureDraft } from "./PictureDraft.js";
import { DocumentNotice, DocumentPicker, useDocumentDraft } from "./DocumentDraft.js";
import type { AttachmentOpener } from "./AttachmentPicker.js";
import { ComposerAdd } from "./ComposerAdd.js";
import "./attachments.css";
import { composing } from "../shell/composing.js";
import { BasedIconButton } from "@based/ui/astryx";
import type { MenuEntry } from "@based/ui/native";
import type { StoreClient } from "../worker/client.js";
import { mayRefocus, useDictation } from "./useDictation.js";
import { DraftPages } from "./DraftPages.js";
import { useComposeMention } from "./useComposeMention.js";
import { useComposeCommands, type ComposeCommand } from "./useComposeCommands.js";
import { composerDraft, draftDelivery } from "../shell/composerDraft.js";
import { editShownMentions, shownMentions } from "../shell/composeMention.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../icons.js";

export interface ComposerProps {
  pictures?: PictureDraft | undefined;
  pictureRecipient?: string | undefined;
  /** Keep typing available while the agent snapshot resolves the destination. */
  recipientPending?: boolean;
  pictureIssue?: string | undefined;
  client?: StoreClient;
  showDetails: boolean;
  modelPicker?: ReactNode;
  /** Was Based allein darf (Chat), hinter der Modellwahl. */
  permission?: ReactNode;
  /** Eigene Liste am Feld (Befehle des Chats), steht wie „@“ direkt darüber. */
  list?: ReactNode;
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
  /**
   * Im schmalen Feld rücken Erwähnen, Anhängen und `tools` in ein Menü „+“, damit eine Zeile Knöpfe reicht. Hier stehen
   * die Einträge für `tools` und für Auswahlen, die dort keinen Platz haben (Klasse `composer-wide`).
   */
  addMenu?: (at: Element) => readonly MenuEntry[];
  /** Anhängen (Knopf „+“ erscheint nur damit). */
  onAttach?: () => void;
}

/** Je Entwurf ein eigenes Feld: ein anderer `draftKey` (anderes Gespräch) übernimmt weder Text noch Sendezustand des vorigen. */
export function Composer(props: ComposerProps) {
  return <ComposerField key={props.draftKey ?? ""} {...props} />;
}

function ComposerField({ client, pictures, pictureRecipient, recipientPending, pictureIssue, modelPicker, permission, list, showDetails, onSubmit, busy = false, onStop, disabled = false, sendDisabled = false, placeholder, details, autoFocus, inputID = "ask", draftKey, onDraftChange, label = "Ask Based", submitRequest, notice, commands, tools, addMenu, onAttach }: ComposerProps) {
  const draft = composerDraft(draftKey);
  const attached = usePictures(pictures);
  const { draft: documents, state: docs } = useDocumentDraft(pictures);
  const pictureProblem = attached.images.length && !pictures?.matches(pictureRecipient)
    ? "Recipient or model changed. Switch back or reattach the pictures." : pictureIssue;
  const hasAttachments = !!(attached.images.length || docs.files.length);
  /** Zählt jede Änderung am Feld; `sentAt` ist der Stand beim Senden (ein neu geöffnetes Feld kennt keinen und beginnt bei null). */
  const typed = useRef(0), sentAt = useRef(0);
  const [text, setTextState] = useState(() => draft.read() || (!attached.busy && attached.caption) || "");
  useEffect(() => { if (draftKey) onDraftChange?.(text); }, [draftKey]);
  const setText = (t: string, restore = false) => {
    if (!restore) pictures?.edited();
    draft.write(t);
    if (t !== source.current || t !== text) typed.current++;
    setTextState(t);
    onDraftChange?.(t);
    if (draftKey) delivery.changed(source, t);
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
  const mention = useComposeMention(client, (value) => setShown(value), "inline");
  const slash = useComposeCommands(shown, commands, setShown, disabled);
  const field = useRef<HTMLTextAreaElement>(null);
  const live = onSubmit !== undefined;

  const delivery = useMemo(() => draftDelivery(client ?? {}, draftKey || inputID), [client, draftKey, inputID]);
  const [sending, setSending] = useState(delivery.busy);
  const reportDraft = useRef(onDraftChange);
  reportDraft.current = onDraftChange;
  useEffect(() => {
    setSending(delivery.busy());
    return delivery.subscribe((accepted, edit) => {
      if (edit) {
        if (edit.from === source || !draftKey || edit.text === source.current) return;
        source.current = edit.text;
        typed.current++;
        setTextState(edit.text);
        reportDraft.current?.(edit.text);
        return;
      }
      setSending(delivery.busy());
      if (delivery.busy()) sentAt.current = typed.current;
      // „Weiter“ senden, ändern und wieder „Weiter“ schreiben ist die nächste Nachricht: Sie bleibt (Astra, E15-005).
      if (accepted !== undefined && sentAt.current === typed.current && source.current === accepted) {
        source.current = "";
        setTextState("");
        reportDraft.current?.("");
      }
    });
  }, [delivery, draftKey]);
  const dictation = useDictation(field, setShown, !live || disabled || sending || !!recipientPending, draftKey, client, pictureRecipient);
  // The first send assigns a new chat ID and remounts this field during delivery.
  useEffect(() => {
    if (!attached.busy && attached.caption && !typed.current && !draft.read()) setText(attached.caption, true);
  }, [attached.busy, attached.caption]);
  const [failed, setFailed] = useState<string>();
  const add = (files: File[] | null) => {
    if (!pictures || disabled) return;
    if (delivery.busy() || documents.snapshot().sending) return pictures.rejectDuringSend();
    if (!files) { void pictures.addFiles(null, pictureRecipient); return; }
    const images = files.filter(isPicture);
    if (images.length) void pictures.addFiles(images, pictureRecipient);
    for (const file of files) if (!isPicture(file)) void documents.add(file, pictureRecipient);
  };
  const submit = () => {
    // Paste can start in another view before this field renders the update.
    const current = pictures?.snapshot() ?? attached;
    if (!onSubmit || disabled || sendDisabled || sending || current.busy || current.rejected || dictation.active || dictation.pending()) return;
    if (current !== attached || docs !== documents.snapshot() || docs.busy || docs.error || !documents.matches(pictureRecipient)) return;
    if ((!text.trim() && !hasAttachments) || (current.images.length && pictureProblem)) return;
    setFailed(undefined);
    const sent = text, at = draft.revision();
    sentAt.current = typed.current;
    const batch = hasAttachments ? pictures : undefined;
    const done = (ok: boolean | void) => {
      batch?.finish(ok !== false);
      if (ok === false) { delivery.finish(); return; }
      // A field opened during delivery has no local edit history. The shared revision also covers retyped identical words.
      if (draft.revision() !== at) { delivery.finish(); return; }
      draft.acknowledge(sent, at);
      delivery.finish(sent);
      if (mayRefocus(field.current)) field.current?.focus();
    };
    if (!delivery.begin()) return;
    const fail = (e: unknown) => {
      if (batch) { batch.finish(false, e instanceof Error ? e.message : "Check your attachments and try again."); delivery.finish(); return; }
      delivery.finish();
      setFailed(`Not sent. ${e instanceof Error ? e.message : String(e)}`);
    };
    let result;
    batch?.begin(sent);
    try { result = docs.files.length ? documents.send(sent, pictureRecipient, onSubmit) : onSubmit(sent); } catch (e) { fail(e); return; }
    if (!(result instanceof Promise)) { done(result); return; }
    result.then(done, fail);
  };

  const cannotMention = disabled || dictation.active;
  const cannotAttach = disabled || sending || docs.sending || attached.busy || !!recipientPending;
  const openMention = () => { if (field.current) mention.open(field.current); };
  const chooser = useRef<AttachmentOpener>(null);
  const gathered = (at: Element): MenuEntry[] => [
    ...(client && live ? [{ label: "Mention…", icon: "page", disabled: cannotMention, run: openMention }] : []),
    ...(pictures && live ? [{ label: "Attach files…", icon: "attach", disabled: cannotAttach, run: () => chooser.current?.open() }] : []),
    ...(addMenu?.(at) ?? []),
    ...(dictation.configure ? [{ label: "Dictation settings…", icon: "mic", run: dictation.configure }] : []),
  ];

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
    const form = el.form;
    let width = el.clientWidth, frame = 0;
    // Erst im nächsten Bild messen: die Höhe im Beobachter selbst zu ändern, meldet Safari als Fehler („ResizeObserver loop“).
    const observer = new ResizeObserver(() => {
      // When project, model or access wraps, reserve the measured controls and hints
      // before rounding the available writing space down to whole lines in CSS.
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (form && !document.documentElement.hasAttribute("data-phone")) {
          const rest = Math.ceil(form.getBoundingClientRect().height - el.getBoundingClientRect().height) + "px";
          if (form.style.getPropertyValue("--composer-rest") !== rest) form.style.setProperty("--composer-rest", rest);
        }
        if (el.clientWidth === width) return;
        width = el.clientWidth;
        refit.current(el);
      });
    });
    observer.observe(el);
    if (form) observer.observe(form);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [live]);

  return (
    <div className="composer" ref={ref}>
      {mention.dialog}
      {mention.list}
      {slash.list}
      {list}
      {dictation.status}
      {live && client && text.includes("based://page/") ? <DraftPages client={client} text={text} field={field} /> : null}
      <form className="composer-field" onSubmit={(e) => { e.preventDefault(); submit(); }}
        onDragOver={pictures ? e => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = disabled ? "none" : "copy";
        } : undefined}
        onDrop={pictures ? e => {
          const files = transferFiles(e.dataTransfer);
          if (files?.length === 0) return;
          e.preventDefault();
          e.stopPropagation();
          add(files);
        } : undefined}>
        <label htmlFor={inputID} className="sr-only">{label}</label>
        {notice}
        {pictures && (hasAttachments || attached.busy || attached.rejected || attached.error) && <div className="composer-attachments">
          <DocumentNotice draft={documents} state={docs} recipient={pictureRecipient} disabled={disabled || sending || docs.sending} />
          <PictureStrip draft={pictures} recipient={pictureRecipient} disabled={disabled || sending} issue={pictureProblem} />
        </div>}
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
            onPaste={pictures ? e => {
              const files = transferFiles(e.clipboardData);
              if (files?.length === 0) return;
              e.preventDefault();
              add(files);
            } : undefined}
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
                ref.current?.querySelector<HTMLButtonElement>(".based-quick-trigger, [data-testid=\"model-setup\"]")?.click();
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
        <div className="composer-bar" data-add={addMenu ? "" : undefined} role="group" aria-label="Message controls">
          {/* Ein Zeichen als Text-Knopf wurde bei 900 px auf „…“ gekürzt: das @ ist ein Icon, der Name „Mention“ (Tooltip). */}
          {addMenu && <ComposerAdd disabled={disabled} entries={gathered} />}
          <span className={addMenu ? "composer-tools composer-wide" : "composer-tools"}>
            {client && live && <BasedIconButton label="Mention" icon={<span aria-hidden="true">@</span>} disabled={cannotMention} onClick={openMention} />}
            {pictures && live && <DocumentPicker opener={chooser} draft={documents} recipient={pictureRecipient} disabled={cannotAttach} add={add} />}
            {tools}
          </span>
          {/* BSD-300: Anhängen gibt es erst mit einem Ziel dafür – vorher kein toter Knopf. */}
          {onAttach && !pictures ? (
            <button type="button" className="icon-btn" aria-label="Attach" onClick={onAttach}>
              <Icon name="plus" size={18} />
            </button>
          ) : null}
          {modelPicker || permission ? <div className="composer-context" role="group" aria-label="Message context">
            {modelPicker}
            {permission ? <span className="composer-permission">{permission}</span> : null}
          </div> : null}
          {showDetails ? <span className="details">{details ?? "model auto · ask before edits"}</span> : null}
          <span className="composer-end">
          {live && dictation.button}
          {busy && onStop ? (
            <button type="button" className="icon-btn stop" aria-label="Stop" title="Stop the answer" onClick={onStop}>
              <Icon name="stop" size={14} />
            </button>
          ) : null}
          <button type="submit" className="icon-btn primary send" aria-label={busy ? "Queue message" : "Send"} title={busy ? "Queue message · Enter" : "Send · Enter"} aria-busy={sending || undefined} disabled={live && (disabled || sendDisabled || sending || !!(attached.images.length && pictureProblem) || attached.busy || attached.rejected || docs.busy || !!docs.error || !documents.matches(pictureRecipient) || dictation.active || (!text.trim() && !hasAttachments))}>
            <Icon name="send" size={16} />
          </button>
          </span>
        </div>
      </form>
      {failed ? <p className="t-desc composer-error" role="alert" data-testid="composer-error">{failed}</p> : null}
    </div>
  );
}
