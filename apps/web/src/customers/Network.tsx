// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: das Netz einer Person als Grafik (Linien als SVG, Personen als Links darüber).
import { useLayoutEffect, useMemo, useRef } from "react";
import { routeToHash, type Route } from "../shell/router.js";
import type { Network } from "../worker/customers.js";
import { networkLayout } from "./model.js";

/**
 * Netz einer Person: sie in der Mitte, direkt Verbundene darum, deren Bekannte außen. Jede Person ist ein Link
 * (Tab wandert in der Reihenfolge Mitte, Ring, außen; Enter öffnet), die Linien sind nur Zeichnung.
 */
export function NetworkView({ network, onNavigate }: { network: Network; onNavigate: (r: Route) => void }) {
  const points = useMemo(() => new Map(networkLayout(network.nodes).map((p) => [p.id, p])), [network]);
  const ref = useRef<HTMLDivElement>(null);
  // Prozentlagen reichen nicht in jeder Breite und Schrift (WebKit misst Pillen breiter): nach dem Zeichnen werden
  // Pillen, die sich überdecken oder hinausragen, vom Mittelpunkt weg bzw. nach innen geschoben, bis alles frei liegt.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const settle = () => {
      const nodes = [...el.querySelectorAll<HTMLElement>(".cust-node")];
      for (const n of nodes) { n.style.left = n.dataset.x + "%"; n.style.top = n.dataset.y + "%"; }
      const W = el.clientWidth, H = el.clientHeight;
      if (!W || !H) return;
      const gap = 4;
      const placed: { l: number; t: number; r: number; b: number }[] = [];
      for (const n of nodes) {
        const w = n.offsetWidth, h = n.offsetHeight;
        let cx = (Number(n.dataset.x) / 100) * W, cy = (Number(n.dataset.y) / 100) * H;
        let dx = cx - W / 2, dy = cy - H / 2;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        if (!n.dataset.x || Number(n.dataset.ring) === 0) { dx = 0; dy = 0; }
        const box = () => ({ l: cx - w / 2, t: cy - h / 2, r: cx + w / 2, b: cy + h / 2 });
        const clamp = () => { cx = Math.min(Math.max(cx, w / 2 + 1), W - w / 2 - 1); cy = Math.min(Math.max(cy, h / 2 + 1), H - h / 2 - 1); };
        clamp();
        const hits = () => { const a = box(); return placed.some((b) => a.l < b.r + gap && b.l < a.r + gap && a.t < b.b + gap && b.t < a.b + gap); };
        // erst vom Mittelpunkt weg, dann abwechselnd hoch und runter
        for (let i = 1; i <= 60 && hits(); i++) {
          if (i <= 20 && (dx || dy)) { cx += dx * 4; cy += dy * 4; }
          else { cy += (i % 2 ? 1 : -1) * (i - 20) * 3; }
          clamp();
        }
        placed.push(box());
        n.style.left = `${cx}px`; n.style.top = `${cy}px`;
      }
    };
    settle();
    const ro = new ResizeObserver(settle);
    ro.observe(el);
    return () => ro.disconnect();
  }, [network, points]);
  const name = (id: string) => network.nodes.find((n) => n.id === id)?.name ?? "";
  return (
    <div ref={ref} className="cust-net" data-testid="customer-network" role="group" aria-label="Network">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {network.links.map(([a, b]) => {
          const p = points.get(a), q = points.get(b);
          return p && q ? <line key={a + b} x1={p.x} y1={p.y} x2={q.x} y2={q.y} /> : null;
        })}
      </svg>
      {network.nodes.map((n) => {
        const p = points.get(n.id);
        if (!p) return null;
        const label = n.ring === 0 ? n.name : n.ring === 1 ? `${n.name}: ${n.label}` : `${n.name}: ${n.label} ${name(n.via ?? "")}`;
        const style = { left: `${p.x}%`, top: `${p.y}%` };
        const at = { "data-x": p.x, "data-y": p.y };
        if (n.ring === 0) return <span key={n.id} className="cust-node" data-ring="0" style={style} {...at}>{n.name}</span>;
        return (
          <a key={n.id} className="cust-node" data-ring={n.ring} style={style} {...at} href={"#" + routeToHash({ name: "customer", id: n.id })} aria-label={label} title={label}
            onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigate({ name: "customer", id: n.id }); }}>{n.name}</a>
        );
      })}
    </div>
  );
}
