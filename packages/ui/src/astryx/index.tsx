// Dünne Based-Wrapper um Astryx (docs/design/astryx.md): Button, Dialog, Bestätigung, Menü, Popover, Formularfeld.
// Sie legen die Based-Gewohnheiten fest (eine primäre Aktion = Tinte, Aktionen rechts unten, Fehler als Feldstatus)
// und halten die Astryx-Props aus den Views heraus. Aussehen kommt allein aus dem Theme „Based Default“
// (@based/design-tokens/astryx) – hier stehen keine Farben. Voraussetzung: die App liegt in `<Theme>`.
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { useReturnCaret } from "../native/returnFocus.js";
import { BasedDialogFooter } from "./work.js";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Popover } from "@astryxdesign/core/Popover";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { CSSProperties, KeyboardEvent, ReactNode, Ref } from "react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { systemUI } from "../native/systemUI.js";
import { SystemMenuButton } from "./systemMenu.js";
export { SystemMenuButton, SystemMenuSource } from "./systemMenu.js";
import { BasedHints } from "./hints.js";
import { SearchGlyph } from "./mediaIcons.js";
import { buttonVariant, dialogPurpose, fieldStatus, menuEntries, menuItems, type BasedButtonVariant, type BasedMenuItem } from "./variants.js";

export { buttonVariant, dialogPurpose, fieldStatus, menuItems, pickerText } from "./variants.js";
export type { BasedButtonVariant, BasedMenuItem, BasedPickerOption } from "./variants.js";
export { BasedAgentMark, agentDuration, type AgentShape } from "./agentMark.js";
export { BasedChip, type BasedChipProps } from "./chip.js";
export { BasedNavRow, type BasedNavRowDrop, type BasedNavRowProps } from "./navrow.js";
export { BasedOfferCard, BasedOfferGrid, BasedShapePicture, type BasedDeskTone, type BasedOfferCardProps, type BasedShape } from "./offer.js";
export { BasedLinkRow, type BasedLinkRowProps } from "./linkrow.js";
export { BasedEmbed, BasedFaces, faceTone, BasedMoment, BasedPresence, type BasedPresencePeer, BasedStepMark, BasedWorkBar, BasedWorkRow, STEP_LABEL, type BasedStepState, type BasedWorkRowProps } from "./steps.js";
export { BasedListRow, type BasedListRowProps } from "./listrow.js";
export { BasedAskField, BasedJumpCard, BasedPhoneRow, BasedRecordingBar, BasedReviewCard, BasedRing, type BasedPhoneRowProps, type BasedReviewCardProps } from "./phone.js";
export { BasedChoiceRow, BasedGroupHead, type BasedChoiceRowProps, type BasedGroupHeadProps } from "./workspace.js";
export { BasedMediaPlayer, formatMediaTime, mediaKeyAction, MEDIA_SEEK_STEP, type BasedMediaPlayerProps } from "./media.js";
export { BasedButton, type BasedButtonProps } from "./button.js";
export { ASK_SETTLE_MS, BasedAsk, useAskGuard, type BasedAskProps } from "./ask.js";
export { BasedMenuOption, BasedDetailOverlay, BasedDetailPanel, BasedDialogFooter, BasedPageHeader, BasedRestingTool, BasedRowToggle, BasedTableCell, BasedTableGrid, BasedTableRow, BasedToolbar } from "./work.js";
export { BasedSelectionPanel, useFocusBack, type BasedSelectionPanelProps } from "./selectionPanel.js";
import { ariaKeys, BasedKeys, ButtonKeys } from "./keys.js";
export { ariaKeys, BasedKeys, kbdKeys, visibleKeys } from "./keys.js";
export { BasedTabs, type BasedTab, type BasedTabsProps } from "./tabs.js";
export { BasedSwitcher, createPanGesture, type BasedSwitcherItem, type BasedSwitcherProps } from "./switcher.js";
export { BasedSwitch, type BasedSwitchProps } from "./switch.js";
export { BasedPicker, type BasedPickerProps } from "./picker.js";
export { BasedFieldList, type BasedFieldListItem, type BasedFieldListProps } from "./fieldlist.js";
export { BasedTokenField, type BasedTokenItem, type BasedTokenFieldProps } from "./tokenField.js";
export { BasedSheet, type BasedSheetProps } from "./sheet.js";
export { FormDrafts, type FormDraft, BasedFormDialog, BasedInlineForm, BasedInlineName, type BasedInlineFormProps, type BasedInlineNameProps } from "./inline.js";
export { BasedToast, TOAST_MS, TOAST_TOUCH_MS, type BasedToastProps } from "./toast.js";
export { BasedEditableText, BasedPropertyRow, type BasedPropertyRowProps } from "./property.js";
export { BasedCheck, BasedTextArea, type BasedCheckProps, type BasedTextAreaProps } from "./form.js";
import "./elements.css";
export { BasedHints, type BasedHint, type BasedHintsProps } from "./hints.js";
export { BasedEmpty, type BasedEmptyAction, type BasedEmptyProps } from "./empty.js";
export { BasedShowMore, useBasedShowMore, type BasedShowMoreState } from "./more.js";
export { approvalKey, BasedApproval, BasedApprovalText, ownsKeys, resetApprovalKeys, useChecked, type BasedApprovalChoice, type BasedApprovalProps } from "./approval.js";
export { BasedToken, tokenColor, type BasedTokenColor, type BasedTokenProps } from "./token.js";

export interface BasedIconButtonProps {
  /** Name für Screenreader (Pflicht – der Knopf zeigt nur ein Icon). */
  label: string;
  icon: ReactNode;
  /** Tooltip, Standard: das Label; mit Tastenkürzel, z. B. „Back (⌘[)“. */
  tooltip?: string;
  variant?: "ghost" | "secondary";
  size?: "sm" | "md";
  disabled?: boolean;
  /** Umschalter (z. B. Favorit): aria-pressed. */
  pressed?: boolean;
  /** Öffnet ein Menü: aria-haspopup, aria-expanded und data-menu-trigger (Klick daneben schließt nicht doppelt). */
  menu?: { expanded: boolean };
  /** Taste der Aktion, wie bei `BasedButton`: erscheint beim Halten von ⌘ am Knopf. */
  keys?: string | undefined;
  /** Bekommt den Knopf (z. B. als Anker für ein Menü). */
  onClick?: (el: HTMLElement) => void;
  testID?: string;
}

/** Icon-Knopf (Kopfzeile, Schließen-×, Werkzeugleisten) – BSD-350. Klickfläche ≥ 24 px, Name und Tooltip immer gesetzt. */
export function BasedIconButton({ label, icon, tooltip, variant = "ghost", size = "md", disabled = false, pressed, menu, keys, onClick, testID }: BasedIconButtonProps) {
  return (
    <IconButton label={label} tooltip={tooltip ?? label} variant={variant} size={size} icon={keys ? <>{icon}<ButtonKeys keys={keys} /></> : icon} isDisabled={disabled} {...(keys ? { "aria-keyshortcuts": ariaKeys(keys) } : {})}
      {...(pressed !== undefined ? { "aria-pressed": pressed } : {})} {...(testID ? { "data-testid": testID } : {})}
      {...(menu ? { "aria-haspopup": "menu" as const, "aria-expanded": menu.expanded, "data-menu-trigger": "" } : {})}
      {...(onClick ? { onClick: (e: { currentTarget: HTMLElement }) => onClick(e.currentTarget) } : {})} />
  );
}

export interface BasedDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  /** Aktionen, rechtsbündig unter dem Inhalt (primäre Aktion zuletzt). */
  actions?: ReactNode;
  width?: number;
  /** Solange etwas läuft, lässt sich der Dialog nicht schließen. */
  busy?: boolean;
  /** Schließt nur über seine Aktionen: kein ×, kein Escape, kein Klick daneben (einmalig Gezeigtes wie Wiederherstellungs-Codes). */
  required?: boolean;
  /** Formular-Dialog: ein Klick daneben schließt nach einer Eingabe nicht mehr. */
  form?: boolean;
  /** ⌘↩ (Strg+↩) schickt ab, auch aus einem mehrzeiligen Feld, in dem ↩ eine neue Zeile ist (11.12.2026: tastaturbasiert). */
  onSubmit?: () => void;
  testID?: string;
}

export function BasedDialog({ open, onClose, title, subtitle, children, actions, width = 440, busy, required, form, onSubmit, testID }: BasedDialogProps) {
  const change = (isOpen: boolean) => {
    if (!isOpen && !busy && !required) onClose();
  };
  useReturnCaret(open);
  const submit = useRef({ onSubmit, busy });
  submit.current = { onSubmit, busy };
  const root = useRef<HTMLDialogElement>(null);
  // Dialoge, die schon offen waren: was danach aufging, liegt darüber.
  const below = useRef<ReadonlySet<Element>>(new Set());
  useEffect(() => { if (open) below.current = new Set(document.querySelectorAll("dialog[open]")); }, [open]);
  useEffect(() => {
    if (!open || !onSubmit) return;
    // Nur der oberste Dialog antwortet: erst der, in dem die Taste fiel, sonst der zuletzt geöffnete (auch eine Rückfrage).
    const mine = (e: globalThis.KeyboardEvent) => {
      const at = e.target instanceof Element ? e.target.closest("dialog") : null;
      return at ? at === root.current : [...document.querySelectorAll("dialog[open]")].every((d) => d === root.current || (below.current.has(d) && !root.current?.contains(d)));
    };
    // Läuft schon etwas oder wird die Taste gehalten, ist sie verbraucht, schickt aber nicht noch einmal ab.
    const send = (e: globalThis.KeyboardEvent) => { if (!e.repeat && !submit.current.busy) submit.current.onSubmit?.(); };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.defaultPrevented || e.isComposing || !mine(e)) return;
      e.preventDefault();
      send(e);
    };
    // Auf einem Knopf gehört ⌘↩ trotzdem dem Dialog: Knöpfe verbrauchen Enter selbst (preventDefault beim Drücken),
    // dann käme die Taste oben nie an (Teilen: nach der Wahl „Anyone with the link“ kopierte ⌘↩ nichts, 12.12.2026).
    const onButton = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.isComposing || !mine(e)) return;
      // Ankreuzfelder und Umschalter verbrauchen Enter ebenso (Codex-Review F17: ⌘↵ nach dem Ankreuzen speicherte nicht)
      const t = e.target;
      if (!(t instanceof HTMLButtonElement || (t instanceof HTMLInputElement && (t.type === "checkbox" || t.type === "radio")))) return;
      e.preventDefault();
      e.stopPropagation();
      send(e);
    };
    window.addEventListener("keydown", onButton, true);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onButton, true); window.removeEventListener("keydown", onKey); };
  }, [open, !onSubmit]);
  return (
    <Dialog ref={root} className="based-side-dialog" isOpen={open} onOpenChange={change} width={width} purpose={dialogPurpose({ busy, form, required })} {...(testID ? { "data-testid": testID } : {})}>
      <DialogHeader title={title} {...(subtitle ? { subtitle } : {})} hasDivider={false} {...(busy || required ? {} : { onOpenChange: change })} />
      {/* Mac-Test 12.12.2026: Der Dialog ist höchstens 75dvh hoch und schneidet ab, was darüber hinausgeht. Zog man ein
          Textfeld groß (New squad, Routine), verschwanden „Cancel“ und „Create“. Deshalb scrollt nur der Inhalt, die
          Aktionen stehen als feste Fußzeile darunter – für jeden Dialog an dieser einen Stelle. */}
      <VStack gap={4} style={{ paddingInline: "var(--spacing-4)", paddingBlock: "var(--spacing-1)", flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain" }}>
        {children}
      </VStack>
      {actions ? <BasedDialogFooter>{actions}</BasedDialogFooter> : null}
    </Dialog>
  );
}

export interface BasedConfirmProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Was passiert – in einem Satz, mit der Folge. */
  description: string;
  actionLabel: string;
  onConfirm: () => void | Promise<void>;
  /** Standard: zerstörend (danger). */
  danger?: boolean;
  busy?: boolean;
}

/** Rückfrage vor einer Aktion, die sich nicht zurücknehmen lässt. Schließt nach `onConfirm` selbst. */
export function BasedConfirm(props: BasedConfirmProps) {
  return systemUI() ? <SystemConfirmHost {...props} /> : <DrawnConfirm {...props} />;
}

/** In der iPhone-App fragt das System selbst (`UIAlertController`); hier ist dann nichts zu zeichnen. */
function SystemConfirmHost({ open, onClose, title, description, actionLabel, onConfirm, danger = true }: BasedConfirmProps) {
  const ask = useEffectEvent(async (live: () => boolean) => {
    const yes = await systemUI()!.confirm({ title, message: description, action: actionLabel, danger }).catch(() => false);
    if (!live()) return;
    if (yes) await onConfirm();
    onClose();
  });
  useEffect(() => {
    if (!open) return;
    let live = true;
    void ask(() => live);
    return () => { live = false; };
  }, [open]);
  return null;
}

/** Der letzte Klick: aus einem Menü heraus steht der Fokus beim Öffnen noch nirgends. */
let pressed: { x: number; y: number; at: number } | undefined;
if (typeof window !== "undefined") window.addEventListener("pointerdown", (e) => { pressed = { x: e.clientX, y: e.clientY, at: e.timeStamp }; }, { capture: true, passive: true });

const CONFIRM_WIDTH = 320;
/** Neben dem Knopf, der fragt: darunter, oder darüber, wenn unten kein Platz ist. Ohne Knopf bleibt sie in der Mitte. */
function besideTrigger(): CSSProperties | undefined {
  const el = document.activeElement;
  const box = el instanceof HTMLElement && el !== document.body && !el.matches("dialog, input, textarea, [contenteditable=true], [tabindex='-1']") ? el.getBoundingClientRect() : undefined;
  const near = box && box.width > 0 && box.width < 480 && box.height < 80 ? box : undefined;
  const click = pressed && performance.now() - pressed.at < 1500 ? pressed : undefined;
  const at = near ?? (click && { left: click.x, right: click.x, top: click.y, bottom: click.y });
  if (!at) return undefined;
  const gap = 8, left = Math.min(Math.max(gap, at.right - CONFIRM_WIDTH), window.innerWidth - CONFIRM_WIDTH - gap);
  const under = at.bottom + gap + 200 <= window.innerHeight;
  return { "--ask-left": `${left}px`, "--ask-top": under ? `${at.bottom + gap}px` : "auto", "--ask-bottom": under ? "auto" : `${window.innerHeight - at.top + gap}px` } as CSSProperties;
}

function DrawnConfirm({ open, onClose, title, description, actionLabel, onConfirm, danger = true, busy = false }: BasedConfirmProps) {
  const [place, setPlace] = useState<CSSProperties>();
  useLayoutEffect(() => { if (open) setPlace(besideTrigger()); }, [open]);
  return (
    <AlertDialog
      {...(place ? { className: "based-confirm-near", style: place, width: CONFIRM_WIDTH } : {})}
      isOpen={open}
      onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}
      title={title}
      description={description}
      actionLabel={actionLabel}
      actionVariant={danger ? "destructive" : "primary"}
      isActionLoading={busy}
      onAction={async () => {
        await onConfirm();
        onClose();
      }}
    />
  );
}

export interface BasedMenuProps {
  /** Beschriftung des Auslösers (Button). */
  label: string;
  /** Voller Name für Vorlesehilfen, wenn dieselbe Beschriftung je Zeile wiederkehrt („Manage Gmail“); beginnt mit `label`. */
  ariaLabel?: string;
  items: readonly BasedMenuItem[];
  /** Optionaler sichtbarer Titel mit Pfeil. Das Label enthält den vollständigen Namen. */
  title?: ReactNode;
  /** Nur ein Icon statt der Beschriftung (Kopfzeile); das Label bleibt Name und Tooltip. */
  icon?: ReactNode;
  variant?: BasedButtonVariant;
  size?: "sm" | "md" | "lg";
  align?: "start" | "end";
  /** Taste, die das Menü öffnet; erscheint am Knopf wie bei `BasedButton`. */
  keys?: string;
}

/** Astryx schneidet Menüs bei 300 px ab: Der letzte Eintrag („Delete“) lag dann ungesehen unter dem Rand. Das Fenster begrenzt weiter. */
const MENU_MAX_H = 480;

/** Kappe rechts im Menüeintrag, wie am Knopf erst beim Halten von ⌘ sichtbar; für Vorlesehilfen bleibt der Name des Eintrags der Name der Aktion. */
const menuCap = (keys: string) => <span className="based-menu-keys" aria-hidden="true"><BasedKeys keys={keys} /></span>;

/** Menü an einem Button: Einträge mit optionaler Beschreibung, Trennlinien (`{}`), zerstörende Einträge in danger. */
export function BasedMenu(props: BasedMenuProps) {
  if (!systemUI()) return <DrawnMenu {...props} />;
  const { label, ariaLabel, items, title, icon, variant = "secondary", size = "md" } = props;
  return <SystemMenuButton label={ariaLabel ?? label} entries={() => menuEntries(items)} variant={variant} size={size} wide={!!title} {...(icon ? { icon } : {})}>
    {title ? <span className="based-menu-title">{title}</span> : ariaLabel ? label : null}
  </SystemMenuButton>;
}

function DrawnMenu({ label, ariaLabel, items, title, icon, variant = "secondary", size = "md", align = "start", keys }: BasedMenuProps) {
  const cap = keys ? <ButtonKeys keys={keys} /> : null;
  const content = icon ? { icon: cap ? <>{icon}{cap}</> : icon, isIconOnly: true, tooltip: label } : title ? { width: "100%" as const, children: <span className="based-menu-title">{title}{cap}</span> } : cap || ariaLabel ? { children: <>{label}{cap}</> } : {};
  return <DropdownMenu button={{ label: ariaLabel ?? label, variant: buttonVariant(variant), size, ...content, ...(keys ? { "aria-keyshortcuts": ariaKeys(keys) } : {}) }} items={menuItems(items, menuCap)} alignment={align} menuMaxHeight={MENU_MAX_H} />;
}

export interface BasedPopoverProps {
  /** Name für Screenreader. */
  label: string;
  /** Auslöser: muss ein Button sein (z. B. BasedButton). */
  trigger: ReactNode;
  children: ReactNode;
  width?: number;
  align?: "start" | "center" | "end";
}

export function BasedPopover({ label, trigger, children, width, align = "start" }: BasedPopoverProps) {
  return (
    <Popover label={label} content={children} alignment={align} padding={4} {...(width ? { width } : {})}>
      {trigger}
    </Popover>
  );
}

/** Eingabe in der letzten Tabellenzeile. Erst ein bestätigter Name legt einen Datensatz an. */
export function BasedRowEntry({ onAdd, onFinish, inputRef }: {
  onAdd: (title: string) => void;
  onFinish?: (returnFocus: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [name, setName] = useState("");
  const closing = useRef(false);
  const submit = (value: string) => {
    if (value.trim()) onAdd(value);
    setName("");
  };
  return (
    <div className="based-row-entry" onBlur={(e) => {
      if (closing.current) return;
      submit((e.target as HTMLInputElement).value);
      onFinish?.(false);
    }}>
      <BasedField label="New row name" labelHidden placeholder="Type a name…" value={name} onChange={setName}
        {...(inputRef ? { inputRef } : {})} onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Enter") submit(e.currentTarget.value);
          else {
            setName("");
            if (onFinish) { closing.current = true; onFinish(true); }
          }
        }} />
      <BasedHints hints={[{ keys: "Enter", label: "add" }, { keys: "Escape", label: "finish" }]} />
    </div>
  );
}

export interface BasedFieldProps {
  label: string;
  value: string;
  /** Fehlt nur bei `readOnly`. */
  onChange?: (value: string) => void;
  /** Nur zum Lesen, Markieren und Kopieren (z. B. Zugangsdaten zum Abtippen). */
  readOnly?: boolean;
  type?: "text" | "password" | "email" | "url" | "search";
  hint?: string;
  placeholder?: string;
  /** Fehlertext; leer/undefined = kein Fehler. */
  error?: string;
  disabled?: boolean;
  required?: boolean;
  autoComplete?: string;
  onEnter?: () => void;
  /** Label nur für Screenreader (z. B. Zelleneditor in einer Tabelle, BSD-375). */
  labelHidden?: boolean;
  /** Zugriff aufs Eingabefeld (Fokus, Cursor setzen). */
  inputRef?: Ref<HTMLInputElement>;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  inputMode?: "text" | "decimal" | "numeric" | "email" | "url" | "tel" | "search";
  autoFocus?: boolean;
}

/**
 * Einzeiliges Formularfeld mit sichtbarem Label; nimmt die volle Breite seines Containers.
 * `type="search"` ist das Suchfeld aus elements.md: links die Lupe, rechts „leeren“, sobald etwas drinsteht.
 */
export function BasedField({ label, value, onChange, readOnly = false, type = "text", hint, placeholder, error, disabled = false, required = false, autoComplete, onEnter, labelHidden, inputRef, onKeyDown, inputMode, autoFocus }: BasedFieldProps) {
  const status = fieldStatus(error);
  return (
    <TextInput
      label={label}
      value={value}
      onChange={(v) => onChange?.(v)}
      isReadOnly={readOnly}
      type={type}
      width="100%"
      isDisabled={disabled}
      isRequired={required}
      statusVariant="detached"
      {...(hint ? { description: hint } : {})}
      {...(placeholder ? { placeholder } : {})}
      {...(status ? { status } : {})}
      {...(autoComplete ? { autoComplete } : {})}
      {...(type === "url" ? { inputMode: "url" as const, hasSpellCheck: false } : {})}
      {...(inputMode ? { inputMode } : {})}
      {...(onEnter ? { onEnter } : {})}
      {...(labelHidden ? { isLabelHidden: true } : {})}
      {...(inputRef ? { ref: inputRef } : {})}
      {...(onKeyDown ? { onKeyDown } : {})}
      {...(autoFocus ? { hasAutoFocus: true } : {})}
      {...(type === "search" ? { startIcon: SearchGlyph, hasClear: true } : {})}
    />
  );
}

/** Keep the next action beside the status while there is room for both. */
export function BasedInlineStatus({ title, message, action, testID }: {
  title?: string; message: string; action: ReactNode; testID?: string | undefined;
}) {
  return (
    <HStack className="based-inline-status" data-testid={testID} wrap="wrap" gap={2} vAlign="center">
      {title && <strong className="t-section" role="heading" aria-level={2}>{title}</strong>}
      {message && <span className="t-desc" role="status">{message}</span>}
      {action}
    </HStack>
  );
}

/** Interne Ziele im Fließtext behalten die Schrift der umgebenden Zeile und die native Tastaturbedienung. */
export function BasedObjectLink({ href, label, onOpen }: { href: `#${string}`; label: string; onOpen?: (() => void) | undefined }) {
  return <a href={href} className="based-object-link" onClick={e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    onOpen?.();
  }}>{label}</a>;
}

/** Eine Zeile gleichrangiger Ziele. Die native Tabfolge hält den fokussierten Knopf im sichtbaren Teil. */
export function BasedActionStrip({ label, children, testID }: { label: string; children: ReactNode; testID?: string }) {
  return <div className="based-action-strip" role="group" aria-label={label} data-testid={testID}>
    <span className="t-meta">{label}</span>{children}
  </div>;
}
export { BasedQuickPicker, type QuickChoice } from "./quickPicker.js";
