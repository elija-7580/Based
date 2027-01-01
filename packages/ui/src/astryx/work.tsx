// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Drawer, DrawerHeader } from "@astryxdesign/core/Drawer";
import { HStack, Layout, LayoutContent } from "@astryxdesign/core/Layout";
import type { ComponentPropsWithRef, ReactNode, ToggleEvent } from "react";
import { BasedKeys } from "./keys.js";
import { BasedButton, type BasedButtonProps } from "./button.js";

export function BasedToolbar({ label, children, className, testID }: {
  label: string; children: ReactNode; className?: string; testID?: string;
}) {
  // Native Tabfolge, auch wenn die Gruppe Eingabefelder enthält.
  return <section data-testid={testID} className={className ?? "based-tools"} role="group" aria-label={label}>{children}</section>;
}

export function BasedPageHeader({ title, current, path, history, primary, children, className, testID }: {
  title: string; current?: ReactNode; path?: ReactNode; history?: ReactNode; children?: ReactNode;
  primary?: Omit<BasedButtonProps, "variant">; className?: string; testID?: string;
}) {
  return (
    <header className={className ?? "based-tools"} data-testid={testID}>
      {history && <BasedToolbar label="History" className="history-buttons">{history}</BasedToolbar>}
      <nav aria-label="Breadcrumb" className="breadcrumb">
        {path}
        <span className="crumb-current" aria-current="page" title={title}>{current ?? title}</span>
      </nav>
      {children}
      {primary && <BasedButton {...primary} variant="primary" />}
    </header>
  );
}

/** Die Felder gehören zum Titel, auch wenn die Vollseite den Editor separat lädt. */
export function BasedDetailPanel({ title, fields, children }: {
  title: ReactNode; fields: ReactNode; children?: ReactNode;
}) {
  return <section className="based-detail">{title}{fields}{children}</section>;
}

/** `tree`: Zeilen stehen untereinander verschachtelt; Ebene (`aria-level`) und auf/zu (`aria-expanded`) gehören dann an die Zeile. */
export function BasedTableGrid({ staticTable, tree, ...props }: Omit<ComponentPropsWithRef<"div">, "role"> & { staticTable?: boolean; tree?: boolean }) {
  return <div {...props} data-based-table="" role={staticTable ? "table" : tree ? "treegrid" : "grid"} />;
}

type GridPart = Omit<ComponentPropsWithRef<"div">, "role" | "aria-selected"> & { selected?: boolean | undefined };

export function BasedTableRow({ selected, ...props }: GridPart) {
  return <div {...props} role="row" aria-selected={selected} />;
}

export function BasedTableCell({ selected, staticTable, ...props }: GridPart & { staticTable?: boolean }) {
  return <div {...props} role={staticTable ? "cell" : "gridcell"} aria-selected={selected} />;
}

/** Stellvertreter für `BasedIconButton size="sm"` in ruhenden Zeilen: gleich groß, gleicher Name, gleiche Wirkung, ohne Tooltip und dessen Elemente. */
export function BasedRestingTool({ label, tooltip, icon, onClick, className }: { label: string; tooltip: string; icon: ReactNode; onClick: () => void; className: string }) {
  return <button type="button" className={className} aria-label={label} aria-description={tooltip} onClick={onClick}>{icon}</button>;
}

/** Pfeil in einer Tabellenzeile, der die Zeilen darunter zeigt oder verbirgt. Leicht wie `BasedRestingTool`; die Tastatur bedient ihn über das Raster. */
export function BasedRowToggle({ open, label, tooltip, icon, onToggle, className }: { open: boolean; label: string; tooltip: string; icon: ReactNode; onToggle: () => void; className: string }) {
  return <button type="button" className={className} tabIndex={-1} aria-expanded={open} aria-label={label} data-tip={tooltip} onClick={(e) => { e.stopPropagation(); onToggle(); }}>{icon}</button>;
}

export function BasedDialogFooter({ children }: { children: ReactNode }) {
  return <HStack className="based-dialog-footer" gap={2} wrap="wrap" hAlign="end">{children}</HStack>;
}

/**
 * Das Ziel des ersten Fokus (`[data-autofocus]`) schon dem Browser nennen, bevor `showModal()` ihn vergibt. Sonst nimmt
 * er kurz den ersten Knopf der Kopfzeile: Dessen Tooltip ging mitten im Öffnen auf, und WebKit blieb beim Platzieren
 * (`position-try-fallbacks`) manchmal in einer Endlosschleife, die ganze Seite stand (25.12.2026).
 */
const firstFocus = (e: ToggleEvent<HTMLDialogElement>) => {
  if (e.newState !== "open") return;
  const target = [...e.currentTarget.querySelectorAll("[data-autofocus]")].find((el) => !el.closest("[hidden], [inert], [aria-hidden=true]"));
  target?.setAttribute("autofocus", "");
};

export function BasedDetailOverlay({ open, onOpenChange, title, subtitle, navigation, expand, side, page, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; subtitle: ReactNode;
  navigation: ReactNode; expand: ReactNode; children: ReactNode;
  side: { width: number; handle: ReactNode } | undefined;
  /** Die Zeile ist da: die Hülle trägt `data-row-peek`, daran hängen ihre Farben (apps/web, rowPeek.css). */
  page?: boolean;
}) {
  const header = { title, subtitle, startContent: navigation, endContent: expand, onOpenChange };
  const mark = page ? { "data-row-peek": "" } : {};
  const content = <LayoutContent>{side?.handle}{children}</LayoutContent>;
  return side ? (
    <Drawer isOpen={open} onOpenChange={onOpenChange} label={title + ": page"} hasScrim={false} width={side.width} {...mark}>
      <Layout header={<DrawerHeader {...header} />} content={content} />
    </Drawer>
  ) : (
    <Dialog onBeforeToggle={firstFocus} isOpen={open} onOpenChange={onOpenChange} width="min(60rem, 92vw)" maxHeight="88dvh" {...mark}>
      <Layout header={<DialogHeader {...header} />} content={content} />
    </Dialog>
  );
}

/** Variante des Menüs für / und @. Der Eingabefokus bleibt im Text, die Auswahl gehört dem Editor. */
export function BasedMenuOption({ index, selected, onHover, onClick, title, link, children, className, id }: {
  index: number; selected: boolean; onHover: (i: number) => void; onClick: () => void;
  id?: string; title?: string; link?: string; children: ReactNode; className: string;
}) {
  return <div role="option" aria-selected={selected} data-index={index} data-link={link} id={id} data-tip={title} className={className}
    onPointerMove={e => { if (!selected && (e.movementX || e.movementY)) onHover(index); }} onClick={onClick}>
    {children}
    <span aria-hidden="true" className="based-option-key"><BasedKeys keys="Enter" /></span>
  </div>;
}
