// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { Ref } from "react";
import { Icon } from "../icons.js";
import { Figure, type FigureName, type Tone } from "./Desk.js";

interface ChoiceProps {
  title: string;
  description?: string;
  look?: [Tone, FigureName];
  disabled: boolean;
  onChoose: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}

/** Ein Weg hinein: eine Zeile mit Linie wie in den Schritten davor, der Pfeil sagt, dass sie weiterführt. Mit `look`
    eine Vorlage: ein kleiner Tisch mit Namen und Figur. */
export function Choice({ title, description, look, disabled, onChoose, buttonRef }: ChoiceProps) {
  return (
    <button ref={buttonRef} type="button" className={look ? "welcome-template" : "welcome-choice"} disabled={disabled} onClick={onChoose}
      {...(look ? { "data-tone": look[0], "data-theme": "light" } : {})}>
      {look ? <><strong>{title}</strong><Figure name={look[1]} /></> : <>
        <span className="welcome-choice-text">
          <strong>{title}</strong>
          <span className="t-desc">{description}</span>
        </span>
        <span className="welcome-choice-way" aria-hidden="true"><Icon name="chevron" size={20} /></span>
      </>}
    </button>
  );
}
