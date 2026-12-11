// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers: das Netz einer Person als Grafik (Linien als SVG, Personen als Links darüber).
import { useMemo } from "react";
import { routeToHash, type Route } from "../shell/router.js";
import type { Network } from "../worker/customers.js";
import { networkLayout } from "./model.js";

/**
 * Netz einer Person: sie in der Mitte, direkt Verbundene darum, deren Bekannte außen. Jede Person ist ein Link
 * (Tab wandert in der Reihenfolge Mitte, Ring, außen; Enter öffnet), die Linien sind nur Zeichnung.
 */
export function NetworkView({ network, onNavigate }: { network: Network; onNavigate: (r: Route) => void }) {
  const points = useMemo(() => new Map(networkLayout(network.nodes).map((p) => [p.id, p])), [network]);
  const name = (id: string) => network.nodes.find((n) => n.id === id)?.name ?? "";
  return (
    <div className="cust-net" data-testid="customer-network" role="group" aria-label="Network">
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
        if (n.ring === 0) return <span key={n.id} className="cust-node" data-ring="0" style={style}>{n.name}</span>;
        return (
          <a key={n.id} className="cust-node" data-ring={n.ring} style={style} href={"#" + routeToHash({ name: "customer", id: n.id })} aria-label={label} title={label}
            onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigate({ name: "customer", id: n.id }); }}>{n.name}</a>
        );
      })}
    </div>
  );
}
