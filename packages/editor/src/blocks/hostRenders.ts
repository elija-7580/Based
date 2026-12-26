// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Zählt, wie oft die Hülle den Editor gezeichnet hat. Bausteine, die mit ihr neu zeichnen, abonnieren die Zahl. */
export class HostRenders {
  private n = 0;
  private props: unknown;
  private readonly fns = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.fns.add(fn);
    return () => { this.fns.delete(fn); };
  };
  get = () => this.n;
  /** Nach jedem Zeichnen mit den props der Hülle: neue props melden, das erste Zeichnen nicht (da ist alles frisch). */
  drawn(props: unknown) {
    const first = this.props === undefined;
    if (this.props === props) return;
    this.props = props;
    if (first) return;
    this.n += 1;
    for (const fn of this.fns) fn();
  }
}
