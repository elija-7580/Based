// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was eine Vorschau über sich meldet: Ihr Skript ist gescheitert, sie wollte etwas aus dem Netz laden (gesperrt, siehe
// HTML_PREVIEW_CSP), oder es ist nichts zu sehen. Ohne das blieb die Fläche leer und niemand erfuhr, warum (26.12.2026).
// Die Meldungen kommen aus fremdem Code: Gezeigt wird daraus nur der Name eines Rechners, nie ein Text.

/** Was fehlt, das Schwerste zuerst: Ohne Code läuft die Seite nicht, ohne Bilder sieht sie nur anders aus. */
const MISSING = ["code", "data", "styles", "pictures"] as const;
export type Missing = (typeof MISSING)[number];
export type PreviewReport = { kind: "error" } | { kind: "blocked"; missing: Missing; host?: string } | { kind: "blank"; on: boolean };
export interface PreviewState { error?: true; blocked?: { missing: Missing; host?: string }; blank?: true }

export function parseReport(data: unknown): PreviewReport | undefined {
  const said = typeof data === "object" && data !== null ? (data as { basedPreview?: unknown }).basedPreview : undefined;
  if (typeof said !== "object" || said === null) return undefined;
  const { kind, missing, host, on } = said as Record<string, unknown>;
  if (kind === "error") return { kind };
  if (kind === "blank") return { kind, on: on === true };
  if (kind !== "blocked" || !MISSING.includes(missing as Missing)) return undefined;
  return { kind, missing: missing as Missing, ...(typeof host === "string" && /^[a-z0-9.-]{1,80}$/.test(host) ? { host } : {}) };
}

export function withReport(state: PreviewState, said: PreviewReport): PreviewState {
  if (said.kind === "error") return state.error ? state : { ...state, error: true };
  if (said.kind === "blank") {
    const { blank, ...rest } = state;
    return !!blank === said.on ? state : said.on ? { ...rest, blank: true } : rest;
  }
  if (state.blocked && MISSING.indexOf(state.blocked.missing) <= MISSING.indexOf(said.missing)) return state;
  return { ...state, blocked: { missing: said.missing, ...(said.host ? { host: said.host } : {}) } };
}

/** Der Satz dazu. `whole`: Es ist gar nichts zu sehen, er steht statt der Vorschau. `fix`: was man Based dazu auftragen kann. */
export function previewProblem({ error, blocked, blank }: PreviewState): { whole: boolean; title: string; text: string; fix: string } | undefined {
  const whole = !!blank, title = "This page can’t be shown";
  if (blocked) {
    const from = blocked.host ?? "the internet";
    const text = blocked.missing === "code" ? `It loads code from ${from}. Previews don’t connect to the internet.` : `It loads ${blocked.missing} from ${from}. Previews don’t connect to the internet.`;
    return { whole, title, text: whole ? text : `Parts of this page are missing. ${text}`,
      fix: "Make this preview work without the internet. Put all code, styles, data and pictures into the file itself and load nothing from a CDN or another server. If a library is too large to include, write the parts that are needed with plain canvas or WebGL." };
  }
  if (error) return { whole, title, text: whole ? "Its script stopped with an error." : "The preview reported a script error.", fix: "Fix the script error in this preview. Keep the existing functionality." };
  if (blank) return { whole, title: "This page is empty", text: "It runs, but draws nothing.", fix: "This preview shows nothing. Find out why and fix it." };
  return undefined;
}

// Die Meldung „ResizeObserver loop …“ ist ein Hinweis des Browsers zum Layout, kein Fehler im Skript der Datei.
// WebKit schwärzt in diesem Rahmen jede Meldung zu „Script error.“: dort zählt, ob gerade ein ResizeObserver lief.
// Wirft dessen Funktion selbst, wird das gemeldet, bevor der Hinweis verschluckt wird.
/** Läuft in der Vorschau vor dem Code der Seite. Die Farben des anderen Modus kommen nach, ohne die Seite neu zu laden (F131). */
export const REPORT_SCRIPT = '<script>{addEventListener("message",e=>{const css=e.source===parent&&e.data&&e.data.basedLook;if(typeof css!=="string")return;e.stopImmediatePropagation();' +
  'const at=document.querySelector("style[data-based-look]");if(at)at.textContent=css});' +
  'const tell=said=>parent.postMessage({basedPreview:said},"*");let sent=false,sizing=false;const send=()=>{if(sent)return;sent=true;tell({kind:"error"})};' +
  'addEventListener("error",e=>{if(/ResizeObserver loop/.test(e.message||"")||(sizing&&!e.error&&!e.lineno))return;send()});' +
  'addEventListener("unhandledrejection",send);' +
  'const RO=window.ResizeObserver;if(RO)window.ResizeObserver=class ResizeObserver extends RO{constructor(run){' +
  'super(typeof run!=="function"?run:function(...a){sizing=true;setTimeout(()=>{sizing=false},0);' +
  'try{return run.apply(this,a)}catch(error){send();throw error}})}};' +
  // Gesperrtes aus dem Netz, je Art einmal. Eine fehlende Schrift fällt nicht auf, die Seite nimmt eine andere.
  'const told=new Set();document.addEventListener("securitypolicyviolation",e=>{let host="";try{const at=new URL(e.blockedURI);if(!/^(https?|wss?):$/.test(at.protocol))return;host=at.hostname}catch{return}' +
  'const by=e.effectiveDirective||e.violatedDirective,missing=/^(script|worker)/.test(by)?"code":/^connect/.test(by)?"data":/^style/.test(by)?"styles":/^(img|media|frame|child|object)/.test(by)?"pictures":"";' +
  'if(!missing||told.has(missing))return;told.add(missing);tell({kind:"blocked",missing,host})});' +
  // Leer heißt: kein Wort und nichts mit einer Fläche. Was später noch kommt, nimmt es zurück.
  'const drawn=()=>{const b=document.body;if(!b)return false;if(b.innerText.trim())return true;let n=0;for(const el of b.querySelectorAll("*")){if(++n>800)return true;' +
  'const at=el.getBoundingClientRect();if(at.width<2||at.height<2)continue;if(/^(canvas|svg|img|video|input|button|select|textarea|progress|meter)$/i.test(el.tagName))return true;' +
  'const css=getComputedStyle(el);if(css.backgroundImage!=="none"||!/^(transparent|rgba\\(.*, 0\\))$/.test(css.backgroundColor)||parseFloat(css.borderTopWidth))return true}return false};' +
  'let blank=false,left=12;const look=()=>{const now=!drawn();if(now!==blank){blank=now;tell({kind:"blank",on:now})}if(blank&&--left)setTimeout(look,1000)};' +
  'addEventListener("load",()=>setTimeout(look,500))}</script>';
