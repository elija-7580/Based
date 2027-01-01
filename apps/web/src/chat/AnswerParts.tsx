// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Inhalt einer Chat-Antwort (docs/design/elements.md, Abschnitt 4, „Inhalt einer Chat-Antwort“): was im Markdown
// einer Antwort steht und mehr ist als Text – Links, Erwähnungen von Dingen in Based, Diagramme, Formeln, Bilder
// und Grafiken. Zerlegt wird in answerText.ts; hier wird nur gezeichnet. Nichts hier lädt ungefragt von fremden
// Servern, und nichts führt fremden Code aus (Diagramme und SVG nur als Bild über eine blob:-Adresse).
import { ASSET_URL_PREFIX, IconView, ImageViewer, mermaidErrorText, renderMermaid, watchAppearance, type ImageView } from "@based/editor";
import { BasedButton, BasedIconButton, BasedLinkRow } from "@based/ui/astryx";
import { Children, createContext, isValidElement, useContext, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { assets } from "../assetBridge.js";
import { objectSearch, pageDirectory } from "../editorSlot.js";
import { Equation } from "../equation.js";
import { Icon, type IconName } from "../icons.js";
import { copyText } from "../shell/copyText.js";
import { objectNoun } from "../shell/objectDirectory.js";
import { ancestors, markElements } from "../shell/markAncestors.js";
import { linkOf, routeOfObject, type ObjectRef } from "../shell/objects.js";
import { routeToHash } from "../shell/router.js";
import { fenceClosed, imageSource, isBareAddress, objectOfHref, ROW_SCHEME, shortAddress, splitFences, svgForImage } from "./answerText.js";
import { formatLabel, type Artifact } from "./artifacts.js";
import { ArtifactThumb } from "./ArtifactThumb.js";
import { parseAnswerBlock } from "./answerBlockFormat.js";
import { AnswerBlock } from "./AnswerBlock.js";
import "./answer-parts.css";

/** Der Text, aus dem gerade gezeichnet wird, und ob er noch wächst (Diagramme warten auf das Ende ihres Blocks). */
export const AnswerSource = createContext<{ text: string; streaming: boolean }>({ text: "", streaming: false });

const textOf = (node: ReactNode): string => Children.toArray(node)
  .map((c) => typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : "").join("");

// MARK: Links und Erwähnungen

const TYPE_ICON: Record<string, IconName> = {
  page: "page", task: "tasks", project: "teamspace", person: "person", company: "buildings", call: "phone", mail: "mail",
  event: "calendar", file: "attach", folder: "folder", agent: "agent", squad: "agent", run: "agent", routine: "sync",
  plan: "board", chat: "chat", request: "bell",
};

const idle = () => () => undefined;

interface ObjectInfo {
  /** Aktueller Titel; `undefined`, solange (oder weil) der Client das Ding nicht kennt. */
  title: string | undefined;
  /** Eigenes Zeichen einer Seite (Emoji oder Symbol). */
  icon: string | undefined;
  typeIcon: IconName;
  noun: string;
  /** Im Papierkorb oder gelöscht: ruhig, in `muted`. */
  gone: "trashed" | "missing" | undefined;
}

/** Titel, Zeichen und Art eines Dings aus den Verzeichnissen, die auch der Editor für Erwähnungen benutzt. */
function useObjectInfo(ref: ObjectRef): ObjectInfo {
  const isPage = ref.type === "page" || ref.type === "task";
  const pages = isPage ? pageDirectory() : undefined;
  const objects = isPage ? undefined : objectSearch();
  const page = useSyncExternalStore(pages?.subscribe ?? idle, () => pages?.get(ref.id));
  const link = linkOf({ type: ref.type, id: ref.id });
  const known = useSyncExternalStore(objects?.subscribe ?? idle, () => objects?.get(link));
  if (isPage) {
    const database = page?.kind === "database";
    return {
      title: page && !page.missing ? page.title || "Untitled" : undefined, icon: page?.icon,
      typeIcon: database ? "database" : TYPE_ICON[ref.type]!, noun: database ? "Database" : objectNoun(ref.type),
      gone: page?.missing ? "missing" : page?.trashed ? "trashed" : undefined,
    };
  }
  return { title: known?.title || undefined, icon: undefined, typeIcon: TYPE_ICON[ref.type] ?? "link", noun: objectNoun(ref.type), gone: undefined };
}

/** Was als Name dasteht: der aktuelle Titel, sonst der Linktext; eine nackte Adresse wird zur Art („Page“). */
function shownTitle(info: ObjectInfo, label: string): string {
  if (info.title) return info.title;
  return !label.trim() || /^(?:based:\/\/|#)/.test(label.trim()) ? info.noun : label;
}

function ObjectMention({ target, label }: { target: ObjectRef; label: string }) {
  const info = useObjectInfo(target);
  const route = routeOfObject(target)!;
  const title = shownTitle(info, label);
  // Das Zeichen bleibt beim ersten Wort: nie allein am Zeilenende.
  const cut = title.search(/\s/);
  const head = cut < 0 ? title : title.slice(0, cut);
  return (
    <a className="answer-mention" href={`#${routeToHash(route)}`} data-testid="answer-mention" data-kind={target.type} {...(info.gone ? { "data-gone": info.gone } : {})}>
      <span className="answer-mention-head">
        <span className="answer-mention-icon" aria-hidden="true"><IconView icon={info.icon} fallback={<Icon name={info.typeIcon} size={16} />} /></span>
        <span className="answer-mention-title">{head}</span>
      </span>
      {cut < 0 ? null : <span className="answer-mention-title">{title.slice(cut)}</span>}
      {info.gone === "trashed" ? <span className="answer-mention-flag">in Trash</span> : null}
    </a>
  );
}

/** Der eigene Absatz und jeder Listenpunkt darüber richten sich nach der Zeile (answer-parts.css). */
function markRow(row: HTMLSpanElement) {
  const own = row.parentElement;
  return markElements([...(own?.matches("[role=paragraph]") ? [own] : []), ...ancestors(row, "li")], "data-object-row");
}

/** Ein Ding allein in seinem Absatz oder Listenpunkt: die Objektzeile (Icon, Titel, rechts die Art). */
function ObjectRow({ target, label }: { target: ObjectRef; label: string }) {
  const info = useObjectInfo(target);
  const hash = "#" + routeToHash(routeOfObject(target)!);
  // ⌘/Strg-Klick öffnet wie bei jedem Link der App einen neuen Tab; die Zeile selbst kennt nur „öffnen“.
  const aside = useRef(false);
  return (
    <span ref={markRow} className="answer-row" data-testid="answer-row" data-kind={target.type} {...(info.gone ? { "data-gone": info.gone } : {})}
      onClickCapture={(e) => { aside.current = e.metaKey || e.ctrlKey; }}>
      <BasedLinkRow label={shownTitle(info, label)} meta={info.gone === "trashed" ? `${info.noun} · in Trash` : info.noun}
        icon={<IconView icon={info.icon} fallback={<Icon name={info.typeIcon} size={16} />} />}
        onClick={() => { if (aside.current) window.open(hash, "_blank", "noopener"); else window.location.hash = hash; }} />
    </span>
  );
}

/** Jeder Link einer Antwort außer Zitaten: Erwähnung, Zeile, Sprung in der App oder fremde Adresse. */
export function AnswerLink({ href, children }: { href: string; children: ReactNode }) {
  const target = objectOfHref(href);
  if (target && routeOfObject(target)) {
    const label = textOf(children);
    return href.startsWith(ROW_SCHEME) ? <ObjectRow target={target} label={label} /> : <ObjectMention target={target} label={label} />;
  }
  const plain = href.startsWith(ROW_SCHEME) ? href.slice(ROW_SCHEME.length) : href;
  if (plain.startsWith("#")) return <a className="answer-link" href={plain}>{children}</a>;
  const label = textOf(children);
  const bare = isBareAddress(label, plain);
  return (
    <a className="answer-link" href={plain} target="_blank" rel="noopener noreferrer" title={plain} data-testid="answer-link">
      {bare ? shortAddress(plain) : children}
    </a>
  );
}

// MARK: Bilder

/** Ein Bild in der Spalte; ein Klick zeigt es groß (derselbe Betrachter wie im Editor). */
function Picture({ src, alt, onError, remote, testID }: { src: string; alt: string; onError?: () => void; remote?: boolean; testID: string }) {
  const [view, setView] = useState<ImageView>();
  return <>
    <img className="answer-image" src={src} alt={alt} data-testid={testID} tabIndex={0} role="button" aria-label={alt ? `Enlarge image: ${alt}` : "Enlarge image"}
      {...(remote ? { referrerPolicy: "no-referrer" as const } : {})} {...(onError ? { onError } : {})}
      onClick={() => setView({ src, alt })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setView({ src, alt }); } }} />
    {view ? <ImageViewer view={view} onClose={() => setView(undefined)} /> : null}
  </>;
}

function AssetImage({ src, alt }: { src: string; alt: string }) {
  const [url, setURL] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const bridge = assets();
    if (!bridge) { setFailed(true); return; }
    bridge.resolveFileUrl(src).then((u) => { if (live) setURL(u); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [src]);
  if (failed) return <span className="answer-note" role="status">{alt || "Image"} can’t be shown right now.</span>;
  return url ? <Picture src={url} alt={alt} testID="answer-image" /> : <span className="answer-note" role="status">Loading image…</span>;
}

function RemoteImage({ src, host, alt }: { src: string; host: string; alt: string }) {
  const [state, setState] = useState<"ask" | "show" | "failed">("ask");
  if (state === "show") return <Picture src={src} alt={alt} remote testID="answer-image" onError={() => setState("failed")} />;
  return (
    <span className="answer-image-ask" data-testid="answer-image-ask">
      <span className="answer-image-icon" aria-hidden="true"><Icon name="image" size={16} /></span>
      <span className="answer-image-name">{alt || "Image"}</span>
      {state === "failed"
        ? <span className="answer-note" role="status">Couldn’t load this image. <a className="answer-link" href={src} target="_blank" rel="noopener noreferrer" title={src}>{shortAddress(src)}</a></span>
        : <><span className="answer-note">{host}</span><BasedButton variant="secondary" label="Load image" ariaLabel={`Load image from ${host}`} onClick={() => setState("show")} /></>}
    </span>
  );
}

/** Bilder: eingebettete und eigene Dateien gleich, fremde Adressen erst nach einem Klick. */
export function AnswerImage({ src, alt }: { src: string; alt: string }) {
  const source = imageSource(src, ASSET_URL_PREFIX);
  if (source.kind === "data") return <Picture src={source.src} alt={alt} testID="answer-image" />;
  if (source.kind === "asset") return <AssetImage src={source.src} alt={alt} />;
  // Die Zustimmung gilt für diese eine Adresse: Mit einer anderen beginnt das Bild wieder bei der Frage.
  if (source.kind === "remote") return <RemoteImage key={source.src} src={source.src} host={source.host} alt={alt} />;
  return <span className="answer-note">{alt ? `Image: ${alt}` : "Image"}</span>;
}

// MARK: Diagramme, Code und Formeln

/** Bild-Adresse (blob:) für ein SVG; wird freigegeben, sobald sie niemand mehr zeigt. */
function useSvgURL(svg: string | undefined): string | undefined {
  const [url, setURL] = useState<string>();
  useEffect(() => {
    if (svg === undefined) { setURL(undefined); return; }
    const next = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    setURL(next);
    return () => URL.revokeObjectURL(next);
  }, [svg]);
  return url;
}

function CopyAction({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return <BasedIconButton label={done ? "Copied" : `Copy ${what}`} icon={<Icon name={done ? "check" : "duplicate"} size={16} />}
    onClick={() => void copyText(text).then((ok) => setDone(ok))} />;
}

function Mermaid({ code, plain }: { code: string; plain: ReactNode }) {
  const [svg, setSvg] = useState<string>();
  const [error, setError] = useState<string>();
  const [showCode, setShowCode] = useState(false);
  const [look, setLook] = useState(0);
  const [view, setView] = useState<ImageView>();
  // Farben und Schrift stehen fest im gezeichneten Bild: bei hell/dunkel, Stil oder Dichte neu zeichnen.
  useEffect(() => watchAppearance(() => setLook((n) => n + 1)), []);
  useEffect(() => {
    let live = true;
    renderMermaid(code).then((out) => { if (live) { setSvg(out); setError(undefined); } },
      (e: unknown) => { if (live) { setSvg(undefined); setError(mermaidErrorText(e) || "Unknown error."); } });
    return () => { live = false; };
  }, [code, look]);
  const url = useSvgURL(svg);
  if (error !== undefined) {
    return <div className="answer-code" data-testid="answer-diagram" data-state="error">
      {plain}
      <p className="answer-note" role="status">Can’t draw this diagram. {error}</p>
    </div>;
  }
  // Bis das Bild da ist, steht der Code da wie zuvor – nichts erscheint halb.
  if (!url) return <div className="answer-code" data-testid="answer-diagram" data-state="loading">{plain}</div>;
  return (
    <figure className="answer-figure" data-testid="answer-diagram" data-state="ready">
      <span className="answer-figure-actions">
        <CopyAction text={code} what="diagram code" />
        <BasedIconButton label={showCode ? "Hide code" : "Show code"} pressed={showCode} icon={<Icon name="terminal" size={16} />} onClick={() => setShowCode(!showCode)} />
      </span>
      <img className="answer-figure-image" src={url} alt="Diagram" tabIndex={0} role="button" aria-label="Enlarge diagram"
        onClick={() => setView({ src: url, alt: "Diagram" })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setView({ src: url, alt: "Diagram" }); } }} />
      {showCode ? <div className="answer-code">{plain}</div> : null}
      {view ? <ImageViewer view={view} onClose={() => setView(undefined)} /> : null}
    </figure>
  );
}

// Markdown supplies only the first word of the info string. Verify the full version,
// a matching closing fence and a unique body before binding an interactive reply.
function completeAnswerBlock(source: string, code: string) {
  if (code.length > 12000) return false;
  let found = false;
  for (const piece of splitFences(source)) {
    if (!piece.code) continue;
    const lines = piece.text.trimEnd().split(/\r?\n/);
    const start = /^ {0,3}(`{3,}|~{3,})\s*based_v1\s*$/i.exec(lines[0]!);
    const end = lines.at(-1)!.trim();
    const closed = start && end.startsWith(start[1]!) && /^(?:`+|~+)$/.test(end);
    if (lines.slice(1, closed ? -1 : undefined).join("\n").trim() !== code.trim()) continue;
    if (!closed || found) return false;
    found = true;
  }
  return found;
}

/** Codeblock: rollt waagerecht statt mitten im Wort zu brechen; `mermaid` wird gezeichnet, sobald der Block fertig ist. */
export function AnswerCode({ code, language, plain }: { code: string; language: string | undefined; plain: ReactNode }) {
  const { text, streaming } = useContext(AnswerSource);
  if (language?.toLowerCase() === "based_v1" && !streaming && completeAnswerBlock(text, code)) {
    const block = parseAnswerBlock(code);
    if (block) return <AnswerBlock key={code} block={block} code={code} />;
  }
  if (language?.toLowerCase() === "mermaid" && code.trim() && (!streaming || fenceClosed(text, code))) return <Mermaid code={code} plain={plain} />;
  return <div className="answer-code">{plain}</div>;
}

export function AnswerMath({ value, display }: { value: string; display: "inline" | "block" }) {
  const block = display === "block";
  const eq = <Equation expression={value.trim()} displayMode={block} />;
  return block ? <div className="answer-math" data-testid="answer-math">{eq}</div> : eq;
}

// MARK: Grafiken (Artefakte)

/**
 * Ein Artefakt in der Antwort. SVG steht als Bild da (über blob:, es laufen keine Skripte), darunter Titel und
 * Aktionen. HTML und Markdown laufen nur auf Wunsch: ein ruhiger Rahmen mit Titel, Art und „Show“, bei HTML
 * darüber ein Standbild (ArtifactThumb): sofort, wenn kein Skript mitzeichnet, sonst nach dem ersten Öffnen.
 */
export function AnswerGraphic({ item, open }: { item: Artifact; open: (mode: "preview" | "source") => void }) {
  const label = formatLabel[item.format];
  const url = useSvgURL(item.format === "svg" ? svgForImage(item.source) : undefined);
  const [broken, setBroken] = useState(false);
  const [view, setView] = useState<ImageView>();
  const code = <BasedIconButton label="Show code" tooltip={`Show ${label} code`} icon={<Icon name="terminal" size={16} />} onClick={() => open("source")} />;
  if (item.format === "svg" && !broken) {
    return (
      <figure className="answer-figure answer-graphic" data-testid="answer-graphic" data-format="svg" aria-label={`${label} artifact`}>
        {url ? <img className="answer-figure-image" src={url} alt={item.title} tabIndex={0} role="button" aria-label={`Enlarge ${item.title}`} onError={() => setBroken(true)}
          onClick={() => setView({ src: url, alt: item.title })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setView({ src: url, alt: item.title }); } }} /> : null}
        <figcaption className="answer-graphic-line">
          <span className="answer-graphic-title" title={item.title}>{item.title}</span>
          <BasedIconButton label="Open" tooltip={`Open ${item.title}`} icon={<Icon name="expand" size={16} />} testID="artifact-open" onClick={() => open("preview")} />
          <CopyAction text={item.source} what={label} />
          {code}
        </figcaption>
        {view ? <ImageViewer view={view} onClose={() => setView(undefined)} /> : null}
      </figure>
    );
  }
  return (
    <section className="answer-frame" data-testid="answer-graphic" data-format={item.format} aria-label={`${label} artifact`}>
      {item.format !== "markdown" ? <ArtifactThumb item={item} onOpen={() => open("preview")} /> : null}
      <span className="answer-frame-icon" aria-hidden="true"><Icon name={item.format === "markdown" ? "page" : "board"} size={20} /></span>
      <span className="answer-frame-text">
        <span className="answer-graphic-title" title={item.title}>{item.title}</span>
        <span className="t-meta">{label}</span>
      </span>
      {code}
      <span className="answer-frame-show"><BasedButton variant="secondary" label="Show" ariaLabel={`Show ${item.title}`} onClick={() => open("preview")} /></span>
    </section>
  );
}

/** Die Bausteine für den Markdown-Baustein. `link` und `code` kommen aus ChatMessages (Zitate, Astryx-CodeBlock). */
export function answerComponents({ link, code }: {
  link: ComponentType<{ href: string; children: ReactNode }>;
  code: (p: { code: string; language: string | undefined }) => ReactNode;
}) {
  return {
    image: AnswerImage,
    link,
    math: AnswerMath,
    code: ({ code: source, language }: { code: string; language?: string }) => <AnswerCode code={source} language={language} plain={code({ code: source, language })} />,
  };
}
