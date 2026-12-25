// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Draws a new state and lets every named thing (`data-f`) travel from where it was to where it is now. Nothing on the
// site moves for decoration: a move always means that this thing changed its place, size or status.
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.22,.8,.24,1)";
const esc = (v) => CSS.escape(v);

export function morph(root, html, { ms = 340, fromRects } = {}) {
  const still = calm() || document.hidden;
  const old = new Map(), circles = new Map(), scroll = new Map();
  const box = root.getBoundingClientRect();
  if (!still) for (const el of root.querySelectorAll("[data-f]")) old.set(el.dataset.f, { r: el.getBoundingClientRect(), el });
  for (const el of root.querySelectorAll("[data-c]")) circles.set(el.dataset.c, el.dataset.s);
  for (const el of root.querySelectorAll("[data-scroll]")) scroll.set(el.dataset.scroll, [el.scrollTop, el.scrollLeft]);
  if (fromRects) for (const [k, r] of fromRects) old.set(k, { r });
  const act = root.contains(document.activeElement) ? document.activeElement : null;
  const key = act?.dataset.k, sel = key && "selectionStart" in act ? [act.selectionStart, act.selectionEnd] : null;

  root.innerHTML = html;

  for (const [k, [t, l]] of scroll) { const el = root.querySelector(`[data-scroll="${esc(k)}"]`); if (el) { el.scrollTop = t; el.scrollLeft = l; } }
  if (key) {
    const el = root.querySelector(`[data-k="${esc(key)}"]`);
    if (el) { el.focus({ preventScroll: true }); if (sel && "setSelectionRange" in el) el.setSelectionRange(...sel); }
    else root.focus({ preventScroll: true });
  }
  for (const el of root.querySelectorAll("[data-c]")) if (circles.has(el.dataset.c) && circles.get(el.dataset.c) !== el.dataset.s) el.classList.add("turn");
  if (still) return;

  const now = new Set();
  for (const el of root.querySelectorAll("[data-f]")) {
    const k = el.dataset.f, was = old.get(k)?.r;
    if (now.has(k)) continue;
    now.add(k);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (!was || !was.width) { el.animate([{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: EASE }); continue; }
    const dx = was.left - r.left, dy = was.top - r.top, sx = was.width / r.width, sy = was.height / r.height;
    // Rows that only get a little taller or shorter slide; only a real change of shape is scaled.
    const same = Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.4;
    if (same && Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.style.transformOrigin = "0 0"; el.style.position ||= "relative"; el.style.zIndex = "2";
    const a = el.animate([{ transform: `translate(${dx}px,${dy}px)${same ? "" : ` scale(${sx},${sy})`}` }, { transform: "none" }], { duration: ms, easing: EASE });
    if (!same) for (const c of el.children) c.animate([{ opacity: 0 }, { opacity: 0, offset: 0.18 }, { opacity: 1 }], { duration: ms, easing: "linear" });
    a.onfinish = a.oncancel = () => { el.style.zIndex = ""; };
  }
  // What is gone fades where it stood.
  for (const [k, { r, el }] of old) {
    if (now.has(k) || !el || !r.width || r.bottom < 0 || r.top > innerHeight) continue;
    const g = el.cloneNode(true); g.setAttribute("aria-hidden", "true"); g.removeAttribute("data-f"); g.inert = true;
    for (const c of g.querySelectorAll("[data-k],[data-c],[id]")) { c.removeAttribute("data-k"); c.removeAttribute("data-c"); c.removeAttribute("id"); }
    Object.assign(g.style, { position: "absolute", left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: 0, pointerEvents: "none" });
    root.append(g);
    g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: "linear", fill: "forwards" }).onfinish = () => g.remove();
  }
}
