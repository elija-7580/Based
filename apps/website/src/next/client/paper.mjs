// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Pen and paper: marks are drawn when they come into view, the errand slip is handed over line by line, the pads take a
// signature with mouse, finger or one button. The scribble stays in this tab and is never sent anywhere.
import { calm } from "./morph.mjs";

const all = (q, r = document) => [...r.querySelectorAll(q)];
let own = null; // the visitor's scribble: { d, box }

function put(pad, s, draw) {
  const svg = pad.querySelector("svg"), path = svg.querySelector("path");
  svg.setAttribute("viewBox", s.box); path.setAttribute("d", s.d); pad.dataset.signed = draw ? "draw" : "true";
}

/** Drawing area: `done` runs once, half a second after the last stroke. */
function pad(el, done) {
  const box = el.querySelector(".pad"), svg = box.querySelector("svg"), path = svg.querySelector("path"), b = el.querySelector("[data-scribble]");
  let d = "", last = null, len = 0, timer;
  const end = (s, draw) => { own = s; put(box, s, draw); b.hidden = true; done(); };
  const at = (e) => { const r = box.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10]; };
  box.addEventListener("pointerdown", (e) => {
    if (box.dataset.signed || e.button) return;
    clearTimeout(timer); box.setPointerCapture(e.pointerId); last = at(e);
    if (!d) svg.setAttribute("viewBox", `0 0 ${box.clientWidth} ${box.clientHeight}`);
    d += `M${last[0]} ${last[1]}`; box.dataset.drawing = "true";
  });
  box.addEventListener("pointermove", (e) => {
    if (!last) return;
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = at(c), step = Math.hypot(p[0] - last[0], p[1] - last[1]); if (step < 1.5) continue; len += step; d += `Q${last[0]} ${last[1]} ${(last[0] + p[0]) / 2} ${(last[1] + p[1]) / 2}`; last = p; }
    path.setAttribute("d", d);
  });
  const up = () => { if (!last) return; last = null; timer = setTimeout(() => { if (len > 60) end({ d, box: svg.getAttribute("viewBox") }, false); }, 550); };
  box.addEventListener("pointerup", up); box.addEventListener("pointercancel", up);
  b.addEventListener("click", () => end(own ?? { d: b.dataset.scribble, box: "0 0 240 90" }, true));
  return () => { d = ""; len = 0; last = null; clearTimeout(timer); path.setAttribute("d", ""); delete box.dataset.signed; delete box.dataset.drawing; b.hidden = false; };
}

/* One email, seven errands: the pen goes down the list, then a letter waits for the signature. */
function errands() {
  for (const el of all("[data-errand]")) {
    const says = el.querySelector("[data-errand-says]"), rows = all("tbody tr", el), letter = el.querySelector(".letter"), go = el.querySelector("[data-errand-do=hand]"); let timer;
    const say = (t) => { says.textContent = t; };
    const again = (label) => { go.textContent = label; go.hidden = false; go.classList.toggle("primary", label === "Hand it over"); };
    const clear = pad(letter, () => { el.dataset.s = "sent"; letter.querySelector("[data-errand-do=deny]").hidden = true; say("Sent, because you signed it."); setTimeout(() => again("Start over"), 900); });
    const bring = () => { el.dataset.s = "letter"; letter.hidden = false; say("One letter waits for your signature."); if (el.contains(document.activeElement) || document.activeElement === document.body) letter.focus({ preventScroll: true }); if (letter.getBoundingClientRect().bottom > innerHeight) letter.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" }); };
    const reset = () => { clearInterval(timer); clear(); letter.hidden = true; letter.querySelector("[data-errand-do=deny]").hidden = false; el.dataset.s = "0"; rows.forEach((r) => r.removeAttribute("data-on")); };
    const hand = () => {
      reset(); go.hidden = true; el.dataset.s = "hand"; say("Reading, looking up, writing.");
      if (calm()) { rows.forEach((r) => r.setAttribute("data-on", "")); return bring(); }
      let i = 0; timer = setInterval(() => { if (i < rows.length) return rows[i++].setAttribute("data-on", ""); clearInterval(timer); bring(); }, 330);
    };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-errand-do]"); if (!b) return;
      if (b.dataset.errandDo === "deny") { letter.hidden = true; el.dataset.s = "denied"; say("Not sent. Nothing left your server."); again("Start over"); go.focus({ preventScroll: true }); return; }
      if (el.dataset.s === "0") hand(); else { reset(); again("Hand it over"); say("See what is left for you."); }
    });
  }
}

function contracts() {
  for (const el of all("[data-contract]")) {
    const says = el.querySelector("[data-contract-says]"), box = el.querySelector(".pad");
    pad(el, () => { says.innerHTML = `Signed. Your agents start when the beta opens for you: <a href="${document.querySelector("a[href$='beta/'], a[href='#beta']")?.getAttribute("href") ?? "/beta/"}">join the waitlist</a>.`; });
    // Whoever signed the letter finds the same scribble here.
    new IntersectionObserver((es, ob) => { if (!es[0].isIntersecting) return; if (own && !box.dataset.signed) { ob.disconnect(); el.querySelector("[data-scribble]").click(); } }, { threshold: 0.6 }).observe(box);
  }
}

/* The pictures of the other floors are loaded once the building is in view, so the lift never stops at a white room. */
function lifts() {
  for (const el of all("[data-lift]")) new IntersectionObserver((es, ob) => { if (es[0].isIntersecting) { ob.disconnect(); for (const i of all("img", el)) { i.loading = "eager"; i.decode().catch(() => {}); } } }, { rootMargin: "600px" }).observe(el);
}

/* A mark below the fold waits until it is seen. Without JavaScript it is simply there. */
function marks() {
  if (calm()) return;
  const ob = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.removeAttribute("data-wait"); ob.unobserve(e.target); } }, { rootMargin: "0px 0px -18% 0px" });
  for (const m of all("main .pk, main .hand")) if (!m.closest("[data-errand], .xo") && m.getBoundingClientRect().top > innerHeight * 0.82) { m.dataset.wait = ""; ob.observe(m); }
}

export function papers() { errands(); contracts(); lifts(); marks(); }
