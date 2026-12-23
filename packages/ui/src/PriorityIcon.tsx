// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/** Dringlichkeit als Zeichen (v13, 22. 12. 2026): drei Balken, die sich füllen; „Urgent“ ist ein volles Feld mit Ausrufezeichen. */
export type PriorityLevel = "urgent" | "high" | "medium" | "low";

const LEVELS: readonly PriorityLevel[] = ["low", "medium", "high", "urgent"];

/** Name einer Option → Stufe; andere Namen haben kein Zeichen. */
export const priorityOf = (name: string): PriorityLevel | undefined => LEVELS.find((l) => l === name.trim().toLowerCase());

export function PriorityIcon({ level, size = 16 }: { level: PriorityLevel; size?: number }) {
  const n = LEVELS.indexOf(level) + 1;
  return (
    <svg className="priority-icon" data-level={level} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {level === "urgent"
        ? <><rect x="1" y="1" width="14" height="14" rx="4" fill="var(--ink)" /><path d="M8 4.4v4.2" stroke="var(--bg)" strokeWidth="1.8" strokeLinecap="round" /><circle cx="8" cy="11.4" r="1.05" fill="var(--bg)" /></>
        : [1, 2, 3].map((i) => <rect key={i} x={-2.5 + i * 4.5} y={12.5 - i * 3} width="3" height={i * 3 + 1} rx="1" fill={i <= n ? "var(--ink)" : "var(--ring)"} />)}
    </svg>
  );
}
