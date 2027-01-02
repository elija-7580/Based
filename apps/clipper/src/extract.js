// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// HTML → Markdown im geöffneten Tab. `extractPage` wird mit `scripting.executeScript` in die Seite gereicht und muss
// deshalb ohne Importe und ohne Namen von außen auskommen.
// Die Seite ist fremd: ihr Text wird maskiert, sodass er in Based Text bleibt; Adressen nur http, https und mailto.

/**
 * `kind`: „selection“, „article“ oder „page“; fehlt es oder gibt es das hier nicht, die engste vorhandene Wahl.
 * `limit`: Obergrenze in Zeichen, `cut` sagt, ob etwas wegfiel.
 */
export function extractPage({ kind, limit = Infinity } = {}) {
  const SKIP = "script,style,noscript,template,nav,aside,button,input,select,textarea,svg,canvas,iframe,object,embed,video,audio,dialog,[hidden],[role='navigation']";
  const BLOCKS = "address,article,aside,blockquote,details,dd,div,dl,dt,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,ol,p,pre,section,summary,table,ul";
  // Bilder stehen in Based als eigener Block.
  const HOLDS = BLOCKS + ",img";
  const KEEPS_LINES = "pre,ul,ol,table,blockquote";
  const ZERO_WIDTH_SPACE = "\u200B";
  const tag = (n) => n.localName;

  // Unsichtbares gehört nicht in den Clip: niemand hat es gelesen, und Agenten läsen es in Based mit.
  // `aria-hidden` zählt nicht dazu, das ist zu sehen und wird nur nicht vorgelesen.
  // Abgelöste Kopien (eine Auswahl) sind schon gefiltert und haben keine berechneten Stile.
  // Im Zweifel bleibt Text stehen: Sichtbares zu verlieren ist schlimmer, als Verstecktes mitzunehmen. Keine Regel fragt,
  // wo etwas gerade auf dem Bildschirm steht, sonst hinge der Clip davon ab, wohin gerollt ist.
  const FAR_OFF = -4000;
  const visibleStyle = (n) => getComputedStyle(n).visibility === "visible";
  const placed = (style) => ["absolute", "fixed"].includes(style.position);
  const clippedAway = (n, style) => {
    if (["contents", "inline"].includes(style.display)) return false;
    if (/^inset\((?:[5-9]\d|100)(?:\.\d+)?%\)$|^circle\(0/.test(style.clipPath)) return true;
    const [top, right, bottom, left] = (/^rect\((.*)\)$/.exec(style.clip)?.[1] ?? "").split(/,\s*|\s+/).map(parseFloat);
    if (placed(style) && (right - left <= 1 || bottom - top <= 1)) return true;
    const flat = (style.overflowX !== "visible" && n.offsetWidth <= 1) || (style.overflowY !== "visible" && n.offsetHeight <= 1);
    // Ein Kasten schneidet nicht ab, was sich an einem Element außerhalb von ihm ausrichtet.
    return flat && !Array.from(n.querySelectorAll("*")).some((c) => placed(getComputedStyle(c)) && !n.contains(c.offsetParent));
  };
  const rightToLeft = (n) => { for (let e = n; e; e = e.parentElement) if (getComputedStyle(e).direction === "rtl") return true; return false; };
  /**
   * Mit `left: -9999px` und Ähnlichem aus der Seite geschoben, samt allem Inhalt. Eine Scroll-Sperre schiebt die Seite auch
   * weit nach oben, aber nie um mehr als ihre eigene Höhe. Von rechts nach links liegt links der Seite Erreichbares.
   */
  const pushedOff = (n, style) => placed(style) && (parseFloat(style.top) + Math.max(n.offsetHeight, n.scrollHeight) < FAR_OFF
    || (parseFloat(style.left) + Math.max(n.offsetWidth, n.scrollWidth) < FAR_OFF && !rightToLeft(n)));
  /** Mit allem darin unsichtbar. */
  const invisible = (n) => {
    if (!n.isConnected) return false;
    const fold = n.parentElement;
    if (fold?.localName === "details" && !fold.open && n !== fold.querySelector(":scope > summary")) return true;
    const style = getComputedStyle(n);
    if (style.display === "none" || style.contentVisibility === "hidden") return true;
    // Was eine Seite erst beim Rollen einblendet, hat einen Übergang oder eine Animation und gehört zum Text.
    const fades = style.animationName !== "none" || style.transitionDuration.split(",").some((d) => parseFloat(d) > 0);
    if (style.opacity === "0" && style.display !== "contents" && !fades) return true;
    // In einem unsichtbaren Element kann ein sichtbares stehen.
    if (style.visibility !== "visible" && !Array.from(n.querySelectorAll("*")).some(visibleStyle)) return true;
    return clippedAway(n, style) || pushedOff(n, style);
  };
  const skipped = (n) => n.matches(SKIP) || invisible(n);
  /** Text, der eine Fläche hat und nicht mit `text-indent` aus seinem eigenen Block geschoben ist. */
  const shown = (text) => {
    const parent = text.parentElement;
    if (!text.isConnected || !text.nodeValue.trim()) return true;
    if (!visibleStyle(parent) || (parent.localName === "details" && !parent.open)) return false;
    const range = document.createRange();
    range.selectNodeContents(text);
    const boxes = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    if (!boxes.length) return false;
    if (!(parseFloat(getComputedStyle(parent).textIndent) < FAR_OFF)) return true;
    let own = parent;
    while (own.parentElement && getComputedStyle(own).display === "inline") own = own.parentElement;
    const { left } = own.getBoundingClientRect();
    return boxes.some((r) => r.right > left);
  };

  const address = (value) => {
    if (!value) return undefined;
    try {
      const u = new URL(value, document.baseURI);
      if (!["http:", "https:", "mailto:"].includes(u.protocol)) return undefined;
      u.username = u.password = "";
      return u.href.replace(/[()\s<>]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
    } catch { return undefined; }
  };
  // „<br>“ liest der Import vor allen Maskierungen als Zeilenwechsel, deshalb steht ein Strich mitten im Wort.
  const escape = (s) => s.replace(/[*_`~[\]\\$]/g, "\\$&").replace(/<br>/g, "\\<b\\r>").replace(/<(?=[A-Za-z/!?])/g, "\\<");
  // Text, der am Zeilenanfang wie eine Überschrift, Liste, Zitat, Tabelle oder Trennlinie aussähe, bleibt Text.
  const lineStart = (s) => s.replace(/^(\p{N}+)([.)])(?=\s)/u, "$1\\$2").replace(/^(?=#{1,6}\s|>|[-+•](\s|-|$)|\||:::)/, "\\");

  const picture = (n) => {
    if (n.isConnected && !visibleStyle(n)) return undefined;
    // Zählpixel kämen sonst bei jedem Öffnen der Seite in Based wieder beim Absender an.
    if ([n.getAttribute("width"), n.getAttribute("height"), n.naturalWidth].some((v) => String(v) === "1")) return undefined;
    const src = [n.currentSrc, n.getAttribute("src"), n.getAttribute("data-src")].map(address).find((a) => a && !a.startsWith("mailto:"));
    return src && { src, alt: (n.getAttribute("alt") || "").replace(/[[\]()\\\s]+/g, " ").trim() };
  };

  const wrap = (s, mark) => {
    const inner = s.trim();
    if (!inner) return s;
    return (/^\s/.test(s) ? " " : "") + mark + inner + mark + (/\s$/.test(s) ? " " : "");
  };
  const codeSpan = (text) => {
    const code = text.replace(/\s+/g, " ");
    if (!code.trim() || code.includes("<br>")) return escape(code);
    const longest = Math.max(0, ...(code.match(/`+/g) || []).map((m) => m.length));
    const fence = "`".repeat(longest + 1), pad = code.startsWith("`") || code.endsWith("`") ? " " : "";
    return fence + pad + code + pad + fence;
  };
  /** Der sichtbare Text, wie er dasteht. */
  const plain = (n) => {
    if (n.nodeType === 3) return shown(n) ? n.nodeValue : "";
    if (n.nodeType !== 1 || skipped(n)) return "";
    return tag(n) === "br" ? "\n" : Array.from(n.childNodes, plain).join("");
  };
  const inline = (node, inLink = false) => {
    if (node.nodeType === 3) return shown(node) ? escape(node.nodeValue.replace(/\s+/g, " ")) : "";
    if (node.nodeType !== 1 || skipped(node)) return "";
    const name = tag(node);
    if (name === "br") return "<br>";
    if (name === "img") {
      const p = picture(node);
      return !p ? "" : inLink ? escape(p.alt) : `[${escape(p.alt || "Image")}](${p.src})`;
    }
    // In einem Link bliebe Code unmaskiert: „](“ darin setzte ein fremdes Linkziel ein.
    if (name === "code" || name === "kbd") return inLink ? escape(plain(node).replace(/\s+/g, " ")) : codeSpan(plain(node));
    const href = name === "a" && !inLink ? address(node.getAttribute("href")) : undefined;
    const inner = Array.from(node.childNodes, (c) => inline(c, inLink || href !== undefined)).join("");
    if (name === "strong" || name === "b") return wrap(inner, "**");
    if (name === "em" || name === "i") return wrap(inner, "*");
    if (name === "del" || name === "s") return wrap(inner, "~~");
    if (href && inner.trim()) return `[${inner.trim()}](${href})`;
    return node.matches(BLOCKS) ? ` ${inner} ` : inner;
  };
  const tidy = (s) => s.replace(/ {2,}/g, " ").replace(/^(\s|<br>)+|(\s|<br>)+$/g, "");

  const codeBlock = (node) => {
    const code = plain(node).replace(/\r\n?/g, "\n").replace(/\n$/, "");
    const named = /(?:^|\s)(?:language|lang)-([\w+#-]+)/.exec(`${node.className} ${node.querySelector("code")?.className || ""}`)?.[1]?.toLowerCase() || "";
    // HTML und Mermaid führt Based als Ergebnis aus. Fremder Code bleibt Code.
    const language = named === "html" ? "xml" : named === "mermaid" ? "text" : named;
    // Ein Zaun endet an der ersten Zeile, die mit demselben Zeichen beginnt.
    const fence = /^\s*```/m.test(code) ? "~~~" : "```";
    return `${fence}${language}\n${fence === "~~~" ? code.replace(/^(\s*)(?=~~~)/gm, `$1${ZERO_WIDTH_SPACE}`) : code}\n${fence}`;
  };

  const list = (node) => {
    let number = Number(node.getAttribute("start")) || 1;
    const lines = [];
    for (const item of node.children) {
      if (skipped(item)) continue;
      // Ungültig, aber häufig: eine Liste direkt in der Liste.
      if (item.matches("ul,ol")) { lines.push(list(item).replace(/^(?=.)/gm, "    ")); continue; }
      if (tag(item) !== "li") continue;
      let own = "";
      const nested = [];
      const collect = (parent) => {
        for (const child of parent.childNodes) {
          if (child.nodeType !== 1) own += inline(child);
          else if (skipped(child)) continue;
          else if (child.matches(KEEPS_LINES)) nested.push(...block(child));
          else if (child.querySelector(KEEPS_LINES)) { own += " "; collect(child); } else own += inline(child);
        }
      };
      collect(item);
      // Ein Punkt, dessen Text nicht zu sehen ist, hinterlässt auch keinen leeren.
      if (!tidy(own) && !nested.some(Boolean) && item.textContent.trim()) continue;
      const marker = tag(node) === "ol" ? `${number++}.` : "-";
      lines.push(`${marker} ${tidy(own)}`, ...nested.map((n) => n.replace(/^(?=.)/gm, "    ")));
    }
    return lines.join("\n");
  };

  const table = (node) => {
    const rows = Array.from(node.querySelectorAll("tr")).filter((r) => r.closest("table") === node && !skipped(r))
      .map((r) => Array.from(r.children).filter((c) => !skipped(c)).map((c) => tidy(inline(c)).replace(/\|/g, "\\|")));
    const width = Math.max(0, ...rows.map((r) => r.length));
    if (!width) return "";
    const line = (r) => `| ${Array.from({ length: width }, (_, i) => r[i] || "").join(" | ")} |`;
    return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
  };

  /** Ein Element als Blöcke, je Eintrag einer. */
  const block = (node) => {
    const name = tag(node);
    if (/^h[1-6]$/.test(name)) {
      const text = tidy(inline(node));
      return text ? ["#".repeat(Math.min(4, Number(name[1]))) + " " + text] : [];
    }
    if (name === "ul" || name === "ol") return [list(node)];
    if (name === "pre") return [codeBlock(node)];
    if (name === "table") return [table(node)];
    if (name === "hr") return ["---"];
    if (name === "img") {
      const p = picture(node);
      return p ? [`![${p.alt}](${p.src})`] : [];
    }
    if (name === "blockquote") {
      const quote = blocks(node).join("\n\n");
      return quote ? [quote.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")] : [];
    }
    return blocks(node);
  };
  const blocks = (node) => {
    const out = [];
    let run = "";
    const flush = () => {
      const text = tidy(run);
      if (text) out.push(lineStart(text));
      run = "";
    };
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) { run += inline(child); continue; }
      if (skipped(child)) continue;
      // Kopf und Fuß der ganzen Website; die eines Artikels gehören zum Text.
      if (wanted === "page" && child.matches("header,footer") && !child.closest("article,main")) continue;
      // Auch Inline-Elemente, die Blöcke enthalten (ein <a> um eine Karte), werden als Blöcke gelesen.
      if (!child.matches(HOLDS) && !child.querySelector(HOLDS)) { run += inline(child); continue; }
      flush();
      for (const b of block(child)) if (b) out.push(b);
    }
    flush();
    return out;
  };

  /** Was von `node` in der Auswahl liegt und zu sehen ist. */
  const copyVisible = (node, range) => {
    if (!range.intersectsNode(node)) return undefined;
    if (node.nodeType === 3) {
      const text = node.nodeValue.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : undefined);
      return text && shown(node) ? document.createTextNode(text) : undefined;
    }
    if (node.nodeType !== 1 || skipped(node)) return undefined;
    const copy = node.cloneNode(false);
    copy.append(...Array.from(node.childNodes, (c) => copyVisible(c, range)).filter(Boolean));
    return copy.hasChildNodes() || !node.hasChildNodes() ? copy : undefined;
  };
  /** Die Auswahl als Kopie, mit der Hülle aus Liste, Tabelle oder Code darum. */
  const copySelection = (selection) => {
    const root = document.createElement("div");
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      let around = range.commonAncestorContainer;
      let part = document.createDocumentFragment();
      part.append(...(around.nodeType === 1 ? Array.from(around.childNodes) : [around]).map((n) => copyVisible(n, range)).filter(Boolean));
      if (around.nodeType !== 1) around = around.parentElement;
      for (; around && around !== document.body; around = around.parentElement) {
        if (!around.matches("a,strong,b,em,i,code,pre,ul,ol,li,table,thead,tbody,tr,td,th,h1,h2,h3,h4,h5,h6,blockquote")) break;
        const shell = around.cloneNode(false);
        shell.append(part);
        part = shell;
      }
      root.append(part);
    }
    return root;
  };

  /** Kürzt einen zu langen Block an einer Zeile, notfalls an einem Wort. */
  const shorten = (text, room) => {
    const fence = /^(```|~~~)/.exec(text)?.[1];
    const space = room - (fence ? 4 : 0);
    if (space < 200) return "";
    const at = [text.lastIndexOf("\n", space), text.lastIndexOf(" ", space)].find((n) => n > space / 2) ?? space;
    const part = text.slice(0, at).replace(/[\uD800-\uDBFF]$/, "");
    return fence ? `${part}\n${fence}` : part.replace(/\\+$/, "");
  };

  const selection = window.getSelection();
  const onPage = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) if (invisible(n)) return false; return true; };
  const hasText = (e) => !!e && e.textContent.trim().length > 200 && onPage(e);
  const articles = document.querySelectorAll("article");
  const article = [articles.length === 1 ? articles[0] : undefined, document.querySelector("main,[role='main']")].find(hasText);
  const roots = {
    ...(selection && !selection.isCollapsed && String(selection).trim() ? { selection: () => copySelection(selection) } : {}),
    ...(article ? { article: () => article } : {}),
    page: () => document.body,
  };
  const wanted = Object.hasOwn(roots, kind ?? "") ? kind : Object.keys(roots)[0];

  const all = block(roots[wanted]());
  const kept = [];
  let room = limit, cut = false;
  for (const b of all) {
    cut = b.length + 2 > room;
    const text = cut ? shorten(b, room) : b;
    if (text) kept.push(text);
    if (cut) break;
    room -= b.length + 2;
  }
  const meta = document.querySelector("meta[property='og:title'],meta[name='og:title']")?.getAttribute("content");
  const page = new URL(location.href);
  page.username = page.password = "";
  return {
    title: (meta || document.title || location.hostname).replace(/\s+/g, " ").trim(),
    url: page.href, markdown: kept.join("\n\n"), cut, kind: wanted, kinds: Object.keys(roots),
  };
}
